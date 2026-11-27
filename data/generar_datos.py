"""Genera los lotes ficticios de demo y pruebas (determinista: mismos op_id en cada ejecución).

Uso: python data/generar_datos.py
"""
import json
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from policies import load_policies  # noqa: E402

POLICIES, _ = load_policies()
NS = uuid.UUID("2026b000-0000-0000-0000-000000000000")


def op(store, seq, ts, policy, connectivity, verified=False, amount=14000, policy_hash=None):
    return {
        "op_id": str(uuid.uuid5(NS, f"{store}-{seq}")),
        "seq": seq,
        "ts_local": ts,
        "channel": "POS",
        "amount": amount,
        "policy_applied": policy,
        "policy_hash": policy_hash or (POLICIES[policy]["hash"] if policy else None),
        "connectivity": connectivity,
        "customer_verified": verified,
    }


# Caso válido: tienda T04 opera sin conexión el 20-mar y respeta la cláusula offline.
valido = {
    "store_id": "T04",
    "batch_id": "T04-2026-03-20-01",
    "operations": [
        op("T04", 1, "2026-03-20T08:05:00", "POL-01", "online", verified=True),
        op("T04", 2, "2026-03-20T09:40:00", "POL-01", "offline"),  # cliente no verificable -> aplica POL-01 (CO-01)
        op("T04", 3, "2026-03-20T10:15:00", None, "offline", amount=8500),  # venta sin promoción
        op("T04", 4, "2026-03-20T12:30:00", "POL-02", "online", verified=True),
    ],
}

# Caso conflicto: tienda T01 durante el 12-mar (INC-01) y días siguientes. Cada operación activa una regla.
conflicto = {
    "store_id": "T01",
    "batch_id": "T01-2026-03-16-01",
    "operations": [
        op("T01", 1, "2026-03-12T08:10:00", "POL-01", "offline"),  # aceptada
        op("T01", 2, "2026-03-12T08:30:00", "POL-02", "offline"),  # R4: POL-02 aún no publicada (cf. T001)
        # seq 3 no llega -> R3 faltante
        op("T01", 4, "2026-03-16T11:00:00", "POL-02", "offline"),  # R5: POL-02 sin verificar cliente offline
        op("T01", 5, "2026-03-16T11:20:00", "POL-01", "online", policy_hash="000000000000"),  # R6: versión desincronizada
    ],
}

# Caso inválido: errores de esquema (debe responder 422 y no guardar nada).
invalido = {
    "batch_id": "SIN-TIENDA",
    "operations": [
        {"op_id": "no-es-uuid", "seq": 0, "ts_local": "ayer", "channel": "POS", "amount": -5,
         "policy_applied": "POL-99", "connectivity": "a veces", "customer_verified": "quizá"},
    ],
}

for name, payload in [("lote_valido", valido), ("lote_conflicto", conflicto), ("lote_invalido", invalido)]:
    (ROOT / "data" / f"{name}.json").write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"data/{name}.json")
