"""Pruebas reproducibles · David Alejandro Patacón Henao · Variación B (Operación).

Ejecutar: pytest -v
Cada prueba usa una base SQLite nueva y temporal.
"""
import copy
import json
import os
import sqlite3
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

os.environ["CAFE_DEMO"] = "1"  # habilita /v1/demo/* antes de importar la app
import app  # noqa: E402

DATA = Path(__file__).with_name("data")
KEY = {"X-API-Key": app.API_KEY}


def load(name):
    return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(app, "DB_PATH", str(tmp_path / "test.db"))
    with TestClient(app.app, raise_server_exceptions=False) as c:
        yield c


def count(table):
    return sqlite3.connect(app.DB_PATH).execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


# 1 · Caso válido -----------------------------------------------------------------------------------------------
def test_valido_lote_offline_aceptado_y_explicado(client):
    r = client.post("/v1/sync", json=load("lote_valido"), headers={**KEY, "X-Request-Id": "test-valido"})
    body = r.json()
    assert r.status_code == 200
    assert body["request_id"] == r.headers["X-Request-Id"] == "test-valido"
    assert body["summary"] == {"aceptada": 4, "duplicada": 0, "conflicto": 0, "faltante": []}
    assert [x["source"] for x in body["results"]] == ["E07 POL-01 v1", "E07 POL-01 v1", "Venta sin promoción", "E07 POL-02 v2"]
    # La operación queda consultable con la solicitud que la registró (trazabilidad).
    op = client.get(f"/v1/operations/{body['results'][1]['op_id']}", headers=KEY).json()
    assert op["status"] == "aceptada" and op["sync_request_id"] == "test-valido"


# 2 · Entrada inválida -------------------------------------------------------------------------------------------
def test_invalido_422_con_request_id_y_nada_guardado(client):
    r = client.post("/v1/sync", json=load("lote_invalido"), headers=KEY)
    body = r.json()
    assert r.status_code == 422 and body["error"] == "entrada_invalida" and body["request_id"]
    campos = {d["campo"] for d in body["detail"]}
    assert {"body.store_id", "body.operations.0.op_id", "body.operations.0.amount", "body.operations.0.connectivity"} <= campos
    assert "quizá" not in r.text  # no refleja los valores recibidos
    assert count("operations") == 0


# 3 · Conflictos del caso ----------------------------------------------------------------------------------------
def test_conflicto_reglas_de_politica_y_faltante(client):
    body = client.post("/v1/sync", json=load("lote_conflicto"), headers=KEY).json()
    reglas = {x["seq"]: x["rule"] for x in body["results"]}
    assert reglas == {1: "OK", 2: "R4+R5", 4: "R5", 5: "R6"}  # R4: POL-02 el 12-mar (cf. T001); R5: CO-01; R6: INC-01
    assert body["summary"]["faltante"] == [[3, 3]]  # R3: posible operación perdida
    cola = client.get("/v1/review-queue", headers=KEY).json()["items"]
    assert sorted(i["seq"] for i in cola) == [2, 4, 5]  # va a revisión humana, no se compensa automáticamente


def test_conflicto_reenvio_inc03_no_duplica(client):
    lote = load("lote_conflicto")
    client.post("/v1/sync", json=lote, headers=KEY)
    body = client.post("/v1/sync", json=lote, headers=KEY).json()
    assert body["summary"]["duplicada"] == 4 and body["summary"]["aceptada"] == 0
    assert {x["original_status"] for x in body["results"]} == {"aceptada", "conflicto"}
    assert count("operations") == 4 and count("review_queue") == 3


def test_conflicto_clave_o_consecutivo_reutilizado_no_sobrescribe(client):
    lote = load("lote_valido")
    client.post("/v1/sync", json=lote, headers=KEY)
    original = lote["operations"][0]
    mismo_id = {**original, "amount": 99999}
    mismo_seq = {**original, "op_id": str(uuid.uuid4())}
    body = client.post("/v1/sync", json={**lote, "operations": [mismo_id, mismo_seq]}, headers=KEY).json()
    assert [x["rule"] for x in body["results"]] == ["R2", "R2"]
    assert client.get(f"/v1/operations/{original['op_id']}", headers=KEY).json()["payload"]["amount"] == 14000


def test_conflicto_faltante_se_cierra_cuando_llega_tarde(client):
    lote = load("lote_conflicto")
    client.post("/v1/sync", json=lote, headers=KEY)
    tarde = {**copy.deepcopy(lote["operations"][0]), "op_id": str(uuid.uuid4()), "seq": 3}
    body = client.post("/v1/sync", json={**lote, "batch_id": "T01-tarde", "operations": [tarde]}, headers=KEY).json()
    assert body["summary"]["faltante"] == []


# Escenarios de calidad -------------------------------------------------------------------------------------------
@pytest.mark.parametrize("headers, lote_tienda, status", [
    ({}, "T04", 401),
    ({"X-API-Key": "incorrecta"}, "T04", 401),
    (KEY, "T77", 403),
])
def test_q2_seguridad_rechaza_y_no_guarda(client, headers, lote_tienda, status):
    r = client.post("/v1/sync", json={**load("lote_valido"), "store_id": lote_tienda}, headers=headers)
    assert r.status_code == status and r.json()["request_id"]
    assert count("operations") == 0


def test_q3_recuperacion_tres_reenvios_sin_duplicados(client):
    lote = load("lote_valido")
    for _ in range(3):
        assert client.post("/v1/sync", json=lote, headers=KEY).status_code == 200
    assert count("operations") == 4 and count("batches") == 3


def test_q3_falla_a_mitad_hace_rollback_y_el_reintento_funciona(client, monkeypatch):
    calls = {"n": 0}
    real = app.check_policy

    def falla_en_la_segunda(*args):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("caída simulada")
        return real(*args)

    monkeypatch.setattr(app, "check_policy", falla_en_la_segunda)
    r = client.post("/v1/sync", json=load("lote_valido"), headers=KEY)
    assert r.status_code == 500 and r.json()["error"] == "error_interno"
    assert count("operations") == 0  # la primera operación también se deshizo: no hay lotes a medias
    monkeypatch.setattr(app, "check_policy", real)
    assert client.post("/v1/sync", json=load("lote_valido"), headers=KEY).json()["summary"]["aceptada"] == 4


# Endpoints de consulta, revisión humana y demo (usados por el frontend) ---------------------------------------
def test_listados_stats_y_politicas(client):
    client.post("/v1/sync", json=load("lote_conflicto"), headers=KEY)
    ops = client.get("/v1/operations", params={"store_id": "T01", "rule": "R5"}, headers=KEY).json()
    assert ops["total"] == 2 and {o["seq"] for o in ops["items"]} == {2, 4}  # R5 incluye la combinación R4+R5
    assert client.get("/v1/batches", headers=KEY).json()["items"][0]["summary"]["faltante"] == [[3, 3]]
    st = client.get("/v1/stats", headers=KEY).json()
    assert st["operaciones"] == 4 and st["conflictos_por_regla"] == {"R4": 1, "R5": 2, "R6": 1}
    assert st["kpis"] == {"i1_conciliadas_sin_intervencion": 0.25, "i2_duplicados_persistidos_por_mil": 0,
                          "i3_faltantes_abiertos": 1}
    pol = client.get("/v1/policies", headers=KEY).json()
    assert [p["id"] for p in pol["policies"]] == ["POL-01", "POL-02"] and pol["clausula_offline"]["id"] == "CO-01"


def test_revision_humana_registra_decision_una_sola_vez(client):
    client.post("/v1/sync", json=load("lote_conflicto"), headers=KEY)
    item = client.get("/v1/review-queue", headers=KEY).json()["items"][0]
    body = {"decision": "no_compensar", "note": "Se aplicó POL-01 según CO-01", "resolved_by": "Analista Ops"}
    r = client.patch(f"/v1/review-queue/{item['id']}", json=body, headers=KEY)
    assert r.status_code == 200 and r.json()["item"]["status"] == "resuelto"
    assert client.patch(f"/v1/review-queue/{item['id']}", json=body, headers=KEY).status_code == 409
    assert client.patch(f"/v1/review-queue/{item['id']}", json={**body, "decision": "borrar"}, headers=KEY).status_code == 422
    assert len(client.get("/v1/review-queue", headers=KEY).json()["items"]) == 2
    assert client.get("/v1/stats", headers=KEY).json()["revision_resuelta"] == 1


def test_demo_fixture_corte_y_reset(client):
    lote = client.get("/v1/demo/fixtures/corte", params={"n": 100}, headers=KEY).json()
    body = client.post("/v1/sync", json=lote, headers=KEY).json()
    assert body["summary"]["faltante"] == [[49, 49]] and body["summary"]["conflicto"] == 1  # seq 50 -> R5
    assert client.post("/v1/demo/reset", headers=KEY).json()["reset"] is True
    assert count("operations") == 0
    assert client.get("/v1/demo/fixtures/no-existe", headers=KEY).status_code == 422
