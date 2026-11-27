"""Escenarios de demo con datos sintéticos, compartidos por simulate_store.py y la API (CAFE_DEMO=1)."""
import json
import random
import uuid
from datetime import datetime, timedelta
from pathlib import Path

from policies import load_policies

POLICIES, _ = load_policies()
NS = uuid.UUID("2026b000-0000-0000-0000-000000000000")
DATA = Path(__file__).with_name("data")
FILES = {"valido": "lote_valido.json", "conflicto": "lote_conflicto.json", "invalido": "lote_invalido.json"}


def build_ops(store: str, n: int) -> list[dict]:
    """n ventas offline entre 08:00 y 12:00 del 20-mar. Incluye errores realistas de caja para mostrar conflictos."""
    start, ops = datetime(2026, 3, 20, 8, 0), []
    for seq in range(1, n + 1):
        policy, phash = "POL-01", POLICIES["POL-01"]["hash"]  # cláusula CO-01: POL-01 sin verificación
        if seq % 4 == 0:
            policy, phash = None, None  # venta sin promoción
        if seq % 100 == 50:
            policy, phash = "POL-02", POLICIES["POL-02"]["hash"]  # error de caja: POL-02 sin verificar -> R5
        if seq == 333:
            phash = "a1b2c3d4e5f6"  # caja con paquete de políticas viejo -> R6 (INC-01)
        ops.append({"op_id": str(uuid.uuid5(NS, f"{store}-{seq}")), "seq": seq,
                    "ts_local": (start + timedelta(seconds=seq * 14400 // n)).isoformat(),
                    "channel": "POS", "amount": random.Random(seq).randrange(6000, 30000, 500),
                    "policy_applied": policy, "policy_hash": phash,
                    "connectivity": "offline", "customer_verified": False})
    return ops


def corte(store: str = "T07", n: int = 500) -> tuple[dict, dict]:
    """Lote de un corte de 4 h con una venta retenida en la caja (seq n/2-1), y el lote tardío que la trae."""
    ops = build_ops(store, n)
    lost = ops.pop(n // 2 - 2)
    return ({"store_id": store, "batch_id": f"{store}-2026-03-20-01", "operations": ops},
            {"store_id": store, "batch_id": f"{store}-2026-03-20-02", "operations": [lost]})


def fixture(name: str, store: str = "T07", n: int = 500) -> dict | None:
    if name in FILES:
        return json.loads((DATA / FILES[name]).read_text(encoding="utf-8"))
    if name == "corte":
        return corte(store, n)[0]
    if name == "corte-tardia":
        return corte(store, n)[1]
    return None
