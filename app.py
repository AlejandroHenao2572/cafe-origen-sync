"""Servicio de sincronización y conciliación de operaciones offline · Café Origen.

David Alejandro Patacón Henao · Variación B (Operación).
Ejecutar: uvicorn app:app --reload   ·   Documentación: http://127.0.0.1:8000/docs
"""
import hashlib
import json
import logging
import os
import secrets
import sqlite3
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

import demo
from policies import load_policies
from rules import check_policy, gaps

DB_PATH = os.environ.get("CAFE_DB", "cafe_origen.db")
POLICIES, OFFLINE_CLAUSE = load_policies()
API_KEY = os.environ.get("CAFE_API_KEY", "demo-key")  # ponytail: una clave compartida para la demo; en nube, clave por tienda en un gestor de secretos
STORES = {f"T{n:02d}" for n in range(1, 66)}  # 65 tiendas registradas (E01)
DEMO = os.environ.get("CAFE_DEMO") == "1"  # habilita /v1/demo/* (escenarios sintéticos y reinicio de la base)
FRONTEND_DIST = Path(__file__).with_name("frontend") / "dist"

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("cafe_origen")
logging.getLogger("httpx").setLevel(logging.WARNING)  # silencia el cliente de pruebas


def log_event(**fields):
    # Logs JSON de una línea; solo identificadores técnicos, nunca datos de clientes.
    log.info(json.dumps({"ts": datetime.now(timezone.utc).isoformat(), **fields}, ensure_ascii=False))

SCHEMA = """
CREATE TABLE IF NOT EXISTS operations (
    op_id        TEXT PRIMARY KEY,           -- clave de idempotencia
    store_id     TEXT NOT NULL,
    seq          INTEGER NOT NULL,
    ts_local     TEXT NOT NULL,
    payload      TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status       TEXT NOT NULL,
    rule         TEXT NOT NULL,
    reason       TEXT NOT NULL,
    source       TEXT NOT NULL,
    request_id   TEXT NOT NULL,
    received_at  TEXT NOT NULL,
    UNIQUE (store_id, seq)                   -- un consecutivo por tienda: detecta pérdidas y reutilización
);
CREATE TABLE IF NOT EXISTS batches (
    request_id  TEXT PRIMARY KEY,
    batch_id    TEXT NOT NULL,
    store_id    TEXT NOT NULL,
    received_at TEXT NOT NULL,
    summary     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_queue (     -- incluye operaciones R2 que no pueden entrar a operations
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id       TEXT NOT NULL,
    store_id    TEXT NOT NULL,
    seq         INTEGER NOT NULL,
    rule        TEXT NOT NULL,
    reason      TEXT NOT NULL,
    payload     TEXT NOT NULL,
    request_id  TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pendiente',
    created_at  TEXT NOT NULL,
    decision    TEXT,                         -- decisión humana (A6): compensar, no_compensar, escalar
    note        TEXT,
    resolved_by TEXT,
    resolved_at TEXT
);
"""


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, isolation_level=None)  # transacciones explícitas con BEGIN
    conn.row_factory = sqlite3.Row
    return conn


@asynccontextmanager
async def lifespan(_: FastAPI):
    with connect() as conn:
        conn.executescript(SCHEMA)
        for col in ("decision", "note", "resolved_by", "resolved_at"):  # bases creadas antes de A6
            try:
                conn.execute(f"ALTER TABLE review_queue ADD COLUMN {col} TEXT")
            except sqlite3.OperationalError:
                pass
    yield


app = FastAPI(
    title="Café Origen · Sincronización offline",
    version="1.1.0",
    description="Recibe lotes de operaciones registradas por las tiendas durante cortes de conexión y "
    "devuelve, por operación, un resultado explicable (estado, regla, motivo y fuente). "
    "Autor: David Alejandro Patacón Henao · Variación B (Operación).",
    lifespan=lifespan,
)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    request.state.request_id = request.headers.get("X-Request-Id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-Id"] = request.state.request_id
    log_event(event="http", request_id=request.state.request_id, method=request.method, path=request.url.path,
              status=response.status_code, ms=round((time.perf_counter() - start) * 1000, 1))
    return response


def error(request: Request, status: int, code: str, detail) -> JSONResponse:
    rid = getattr(request.state, "request_id", None) or str(uuid.uuid4())
    return JSONResponse({"request_id": rid, "error": code, "detail": detail}, status, headers={"X-Request-Id": rid})


@app.exception_handler(StarletteHTTPException)  # también cubre rutas inexistentes
async def http_error(request: Request, exc: StarletteHTTPException):
    codes = {401: "no_autorizado", 403: "prohibido", 404: "no_encontrado", 409: "estado_invalido"}
    return error(request, exc.status_code, codes.get(exc.status_code, "error"), exc.detail)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Solo ubicación y mensaje: no se devuelve el valor recibido (evita reflejar datos en la respuesta).
    detail = [{"campo": ".".join(str(x) for x in e["loc"]), "mensaje": e["msg"]} for e in exc.errors()]
    return error(request, 422, "entrada_invalida", detail)


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception):
    log_event(event="error", request_id=getattr(request.state, "request_id", None), tipo=type(exc).__name__)
    return error(request, 500, "error_interno", "Error inesperado; el lote no se registró (rollback). "
                 "Reintente con el mismo batch_id y op_id: es seguro por idempotencia.")


api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def require_api_key(key: str | None = Depends(api_key_header)):
    if not key or not secrets.compare_digest(key, API_KEY):
        raise HTTPException(401, "Falta X-API-Key o no es válida.")


# ------------------------------------------------------------------ Modelos de entrada


class Operation(BaseModel):
    op_id: uuid.UUID = Field(description="Clave de idempotencia generada por la caja")
    seq: int = Field(ge=1, description="Consecutivo local de la tienda, sin saltos")
    ts_local: datetime = Field(description="Hora local de la caja al registrar la venta")
    channel: Literal["POS", "APP", "WEB"]
    amount: int = Field(ge=0, description="Valor en COP")
    policy_applied: str | None = Field(default=None, pattern=r"^POL-\d{2}$")
    policy_hash: str | None = Field(default=None, description="Huella de la política que tenía la caja")
    connectivity: Literal["online", "offline"]
    customer_verified: bool = Field(description="¿Se verificó en línea que el cliente es activo del programa?")


class SyncBatch(BaseModel):
    store_id: str = Field(pattern=r"^T\d{2}$", examples=["T04"])
    batch_id: str = Field(min_length=1, max_length=64)
    operations: list[Operation] = Field(min_length=1, max_length=5000)


class ReviewDecision(BaseModel):
    decision: Literal["compensar", "no_compensar", "escalar"] = Field(description="Lo decide una persona, no el sistema (E09)")
    note: str = Field(min_length=3, max_length=500)
    resolved_by: str = Field(min_length=2, max_length=80, description="Responsable que toma la decisión")


# ------------------------------------------------------------------ Modelos de respuesta (contrato para el frontend)


class ErrorResponse(BaseModel):
    request_id: str
    error: str
    detail: str | list[dict]


ERRORS = {s: {"model": ErrorResponse} for s in (401, 403, 404, 409, 422, 500)}
Status = Literal["aceptada", "duplicada", "conflicto"]


class OpResult(BaseModel):
    op_id: str
    seq: int
    status: Status
    rule: str = Field(description="OK, R1, R2 o combinación de R4/R5/R6, p. ej. R4+R5")
    reason: str
    source: str
    original_status: str | None = Field(default=None, description="Solo en duplicadas: estado de la primera recepción")


class SyncSummary(BaseModel):
    aceptada: int
    duplicada: int
    conflicto: int
    faltante: list[list[int]] = Field(description="R3: rangos [desde, hasta] de consecutivos faltantes de la tienda")


class SyncResponse(BaseModel):
    request_id: str
    store_id: str
    batch_id: str
    summary: SyncSummary
    results: list[OpResult]


class OperationRecord(BaseModel):
    op_id: str
    store_id: str
    seq: int
    ts_local: str
    payload: dict
    status: Status
    rule: str
    reason: str
    source: str
    sync_request_id: str = Field(description="Solicitud que registró la operación")
    received_at: str


class OperationDetail(OperationRecord):
    request_id: str


class OperationsList(BaseModel):
    request_id: str
    total: int
    items: list[OperationRecord]


class ReviewItem(BaseModel):
    id: int
    op_id: str
    store_id: str
    seq: int
    rule: str
    reason: str
    payload: dict
    request_id: str
    status: Literal["pendiente", "resuelto"]
    created_at: str
    decision: str | None = None
    note: str | None = None
    resolved_by: str | None = None
    resolved_at: str | None = None


class ReviewQueue(BaseModel):
    request_id: str
    items: list[ReviewItem]


class ReviewResolved(BaseModel):
    request_id: str
    item: ReviewItem


class Batch(BaseModel):
    request_id: str
    batch_id: str
    store_id: str
    received_at: str
    summary: SyncSummary


class BatchesList(BaseModel):
    request_id: str
    items: list[Batch]


class StoreStats(BaseModel):
    store_id: str
    aceptada: int
    conflicto: int
    faltantes: list[list[int]]


class Kpis(BaseModel):
    i1_conciliadas_sin_intervencion: float = Field(description="aceptadas ÷ operaciones registradas (meta ≥ 0,97)")
    i2_duplicados_persistidos_por_mil: float = Field(description="op_id repetidos en la base × 1.000 ÷ operaciones (meta 0)")
    i3_faltantes_abiertos: int = Field(description="Consecutivos faltantes sin llegar, todas las tiendas (meta 0)")


class Stats(BaseModel):
    request_id: str
    operaciones: int
    por_estado: dict[str, int]
    conflictos_por_regla: dict[str, int]
    duplicados_interceptados: int
    lotes: int
    revision_pendiente: int
    revision_resuelta: int
    ultima_sync: str | None
    kpis: Kpis
    tiendas: list[StoreStats]


class Policy(BaseModel):
    id: str
    promocion: str
    version: int
    vigente_desde: str
    vigente_hasta: str
    alcance: str
    requiere_cliente_activo: bool
    fuente: str
    hash: str


class OfflineClause(BaseModel):
    id: str
    version: int
    estado: str
    regla: str
    fuente: str


class PoliciesResponse(BaseModel):
    request_id: str
    policies: list[Policy]
    clausula_offline: OfflineClause


# ------------------------------------------------------------------ Conciliación


def payload_hash(op: Operation) -> str:
    return hashlib.sha256(json.dumps(op.model_dump(mode="json"), sort_keys=True).encode()).hexdigest()


def reconcile(conn: sqlite3.Connection, store_id: str, op: Operation, phash: str) -> dict:
    """Clasifica una operación aplicando R1, R2, R4, R5 y R6 (R3 se calcula por tienda al final del lote)."""
    prev = conn.execute("SELECT status, payload_hash FROM operations WHERE op_id = ?", (str(op.op_id),)).fetchone()
    if prev and prev["payload_hash"] == phash:
        return {"status": "duplicada", "rule": "R1", "original_status": prev["status"], "stored": False,
                "reason": "Operación ya recibida con contenido idéntico; no se registra de nuevo.",
                "source": "Idempotencia por op_id (INC-03)"}
    if prev:
        return {"status": "conflicto", "rule": "R2", "stored": False,
                "reason": "El op_id ya existe con contenido distinto; no se sobrescribe la operación original.",
                "source": "Integridad de la clave de idempotencia"}
    seq_owner = conn.execute("SELECT op_id FROM operations WHERE store_id = ? AND seq = ?",
                             (store_id, op.seq)).fetchone()
    if seq_owner:
        return {"status": "conflicto", "rule": "R2", "stored": False,
                "reason": f"El consecutivo {op.seq} de {store_id} ya pertenece a la operación {seq_owner['op_id']}.",
                "source": "Consecutivo único por tienda"}

    findings = check_policy(op.model_dump(mode="json"), POLICIES, OFFLINE_CLAUSE)
    if findings:
        return {"status": "conflicto", "rule": "+".join(f[0] for f in findings), "stored": True,
                "reason": " | ".join(f[1] for f in findings), "source": " | ".join(f[2] for f in findings)}
    source = POLICIES[op.policy_applied]["fuente"] if op.policy_applied else "Venta sin promoción"
    return {"status": "aceptada", "rule": "OK", "stored": True,
            "reason": "Operación registrada; cumple vigencia, versión y verificación de la política aplicada.",
            "source": source}


@app.post("/v1/sync", summary="Sincronizar un lote de operaciones offline", dependencies=[Depends(require_api_key)],
          response_model=SyncResponse, response_model_exclude_none=True, responses=ERRORS)
def sync(batch: SyncBatch, request: Request):
    rid, now = request.state.request_id, datetime.now(timezone.utc).isoformat()
    if batch.store_id not in STORES:
        raise HTTPException(403, f"La tienda {batch.store_id} no está registrada.")
    results, summary = [], {"aceptada": 0, "duplicada": 0, "conflicto": 0}
    conn = connect()
    try:
        conn.execute("BEGIN IMMEDIATE")  # lote atómico: todo o nada
        for op in sorted(batch.operations, key=lambda o: o.seq):
            phash = payload_hash(op)
            res = reconcile(conn, batch.store_id, op, phash)
            if res.pop("stored"):
                conn.execute(
                    "INSERT INTO operations VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (str(op.op_id), batch.store_id, op.seq, op.ts_local.isoformat(), op.model_dump_json(), phash,
                     res["status"], res["rule"], res["reason"], res["source"], rid, now),
                )
            if res["status"] == "conflicto":
                conn.execute(
                    "INSERT INTO review_queue (op_id, store_id, seq, rule, reason, payload, request_id, created_at) "
                    "VALUES (?,?,?,?,?,?,?,?)",
                    (str(op.op_id), batch.store_id, op.seq, res["rule"], res["reason"], op.model_dump_json(), rid, now),
                )
            summary[res["status"]] += 1
            results.append({"op_id": str(op.op_id), "seq": op.seq, **res})
        seqs = [r[0] for r in conn.execute("SELECT seq FROM operations WHERE store_id = ?", (batch.store_id,))]
        summary["faltante"] = gaps(seqs)  # R3: huecos acumulados de la tienda; se cierran si el consecutivo llega después
        conn.execute("INSERT INTO batches VALUES (?,?,?,?,?)",
                     (rid, batch.batch_id, batch.store_id, now, json.dumps(summary)))
        conn.execute("COMMIT")
        log_event(event="sync", request_id=rid, store_id=batch.store_id, batch_id=batch.batch_id, **summary)
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()
    return {"request_id": rid, "store_id": batch.store_id, "batch_id": batch.batch_id,
            "summary": summary, "results": results}


# ------------------------------------------------------------------ Consultas (A1–A4)


def operation_record(row: sqlite3.Row) -> dict:
    data = dict(row)
    data["payload"] = json.loads(data["payload"])
    data["sync_request_id"] = data.pop("request_id")  # trazabilidad: solicitud que registró la operación
    data.pop("payload_hash")
    return data


def review_item(row: sqlite3.Row) -> dict:
    return {**dict(row), "payload": json.loads(row["payload"])}


@app.get("/v1/operations", summary="Listar operaciones conciliadas con filtros", response_model=OperationsList,
         dependencies=[Depends(require_api_key)], responses=ERRORS)
def list_operations(request: Request, store_id: str | None = Query(None, pattern=r"^T\d{2}$"),
                    status: Status | None = None, rule: str | None = Query(None, pattern=r"^(OK|R[1-6])$"),
                    limit: int = Query(200, ge=1, le=1000)):
    where, args = [], []
    if store_id:
        where.append("store_id = ?"); args.append(store_id)
    if status:
        where.append("status = ?"); args.append(status)
    if rule:
        where.append("('+' || rule || '+') LIKE ?"); args.append(f"%+{rule}+%")  # R5 encuentra también R4+R5
    cond = f"WHERE {' AND '.join(where)}" if where else ""
    with connect() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM operations {cond}", args).fetchone()[0]
        rows = conn.execute(f"SELECT * FROM operations {cond} ORDER BY received_at DESC, store_id, seq LIMIT ?",
                            [*args, limit]).fetchall()
    return {"request_id": request.state.request_id, "total": total, "items": [operation_record(r) for r in rows]}


@app.get("/v1/operations/{op_id}", summary="Consultar el estado conciliado de una operación",
         response_model=OperationDetail, dependencies=[Depends(require_api_key)], responses=ERRORS)
def get_operation(op_id: str, request: Request):
    with connect() as conn:
        row = conn.execute("SELECT * FROM operations WHERE op_id = ?", (op_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Operación no encontrada")
    return {"request_id": request.state.request_id, **operation_record(row)}


@app.get("/v1/batches", summary="Historial de lotes recibidos", response_model=BatchesList,
         dependencies=[Depends(require_api_key)], responses=ERRORS)
def list_batches(request: Request, limit: int = Query(100, ge=1, le=1000)):
    with connect() as conn:
        rows = conn.execute("SELECT * FROM batches ORDER BY received_at DESC LIMIT ?", (limit,)).fetchall()
    return {"request_id": request.state.request_id,
            "items": [{**dict(r), "summary": json.loads(r["summary"])} for r in rows]}


@app.get("/v1/stats", summary="KPIs de operación e indicadores I1–I3", response_model=Stats,
         dependencies=[Depends(require_api_key)], responses=ERRORS)
def stats(request: Request):
    with connect() as conn:
        total, distinct = conn.execute("SELECT COUNT(*), COUNT(DISTINCT op_id) FROM operations").fetchone()
        by_status = dict(conn.execute("SELECT status, COUNT(*) FROM operations GROUP BY status").fetchall())
        by_rule: dict[str, int] = {}
        for (rule,) in conn.execute("SELECT rule FROM review_queue"):
            for part in rule.split("+"):
                by_rule[part] = by_rule.get(part, 0) + 1
        dup = sum(json.loads(s)["duplicada"] for (s,) in conn.execute("SELECT summary FROM batches"))
        n_batches, last = conn.execute("SELECT COUNT(*), MAX(received_at) FROM batches").fetchone()
        review = dict(conn.execute("SELECT status, COUNT(*) FROM review_queue GROUP BY status").fetchall())
        stores = []
        for store_id, ok, conf in conn.execute(
                "SELECT store_id, SUM(status = 'aceptada'), SUM(status = 'conflicto') FROM operations "
                "GROUP BY store_id ORDER BY store_id").fetchall():
            seqs = [s for (s,) in conn.execute("SELECT seq FROM operations WHERE store_id = ?", (store_id,))]
            stores.append({"store_id": store_id, "aceptada": ok, "conflicto": conf, "faltantes": gaps(seqs)})
    missing = sum(b - a + 1 for s in stores for a, b in s["faltantes"])
    return {
        "request_id": request.state.request_id, "operaciones": total, "por_estado": by_status,
        "conflictos_por_regla": dict(sorted(by_rule.items())), "duplicados_interceptados": dup, "lotes": n_batches,
        "revision_pendiente": review.get("pendiente", 0), "revision_resuelta": review.get("resuelto", 0),
        "ultima_sync": last,
        "kpis": {"i1_conciliadas_sin_intervencion": round(by_status.get("aceptada", 0) / total, 4) if total else 0,
                 "i2_duplicados_persistidos_por_mil": round((total - distinct) * 1000 / total, 2) if total else 0,
                 "i3_faltantes_abiertos": missing},
        "tiendas": stores,
    }


@app.get("/v1/policies", summary="Registro de políticas vigente y cláusula offline", response_model=PoliciesResponse,
         dependencies=[Depends(require_api_key)], responses=ERRORS)
def policies(request: Request):
    return {"request_id": request.state.request_id, "policies": list(POLICIES.values()),
            "clausula_offline": OFFLINE_CLAUSE}


# ------------------------------------------------------------------ Revisión humana (A6)


@app.get("/v1/review-queue", summary="Operaciones en conflicto para revisión humana", response_model=ReviewQueue,
         dependencies=[Depends(require_api_key)], responses=ERRORS)
def review_queue(request: Request, estado: Literal["pendiente", "resuelto", "todos"] = "pendiente"):
    cond, args = ("", []) if estado == "todos" else ("WHERE status = ?", [estado])
    with connect() as conn:
        rows = conn.execute(f"SELECT * FROM review_queue {cond} ORDER BY created_at, id", args).fetchall()
    return {"request_id": request.state.request_id, "items": [review_item(r) for r in rows]}


@app.patch("/v1/review-queue/{item_id}", summary="Registrar la decisión humana sobre un conflicto",
           response_model=ReviewResolved, dependencies=[Depends(require_api_key)], responses=ERRORS)
def resolve_review(item_id: int, decision: ReviewDecision, request: Request):
    """Registra quién decidió y qué. El sistema no ejecuta la compensación: la acción la hace una persona (E09)."""
    rid, now = request.state.request_id, datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        row = conn.execute("SELECT status FROM review_queue WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Caso de revisión no encontrado")
        if row["status"] == "resuelto":
            raise HTTPException(409, "El caso ya fue resuelto; la decisión no se sobrescribe.")
        conn.execute("UPDATE review_queue SET status = 'resuelto', decision = ?, note = ?, resolved_by = ?, "
                     "resolved_at = ? WHERE id = ?", (decision.decision, decision.note, decision.resolved_by, now, item_id))
        item = review_item(conn.execute("SELECT * FROM review_queue WHERE id = ?", (item_id,)).fetchone())
    log_event(event="review", request_id=rid, review_id=item_id, decision=decision.decision)
    return {"request_id": rid, "item": item}


@app.get("/health")
def health():
    return {"status": "ok", "demo": DEMO}


# ------------------------------------------------------------------ Modo demo (A5): solo con CAFE_DEMO=1

demo_router = APIRouter(prefix="/v1/demo", tags=["demo"], dependencies=[Depends(require_api_key)], responses=ERRORS)


@demo_router.get("/fixtures/{name}", summary="Lote sintético de un escenario (el cliente lo envía a /v1/sync)")
def get_fixture(name: Literal["valido", "conflicto", "invalido", "corte", "corte-tardia"],
                store: str = Query("T07", pattern=r"^T\d{2}$"), n: int = Query(500, ge=10, le=5000)) -> dict:
    return demo.fixture(name, store, n)


@demo_router.post("/reset", summary="Vaciar la base para repetir la demo")
def reset(request: Request) -> dict:
    with connect() as conn:
        conn.executescript("DELETE FROM operations; DELETE FROM batches; DELETE FROM review_queue;")
    log_event(event="reset", request_id=request.state.request_id)
    return {"request_id": request.state.request_id, "reset": True}


if DEMO:
    app.include_router(demo_router)

# A7: build del frontend servido en / (mismo origen que la API, sin CORS). Se monta al final para no tapar /v1 ni /docs.
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
