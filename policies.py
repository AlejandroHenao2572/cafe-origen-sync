"""Registro de políticas: carga policies.json y calcula la huella (hash) de cada versión."""
import hashlib
import json
from pathlib import Path

POLICIES_FILE = Path(__file__).with_name("policies.json")


def policy_hash(policy: dict) -> str:
    # Huella estable: si cambia cualquier campo de la política, cambia el hash (detecta versiones desincronizadas, INC-01).
    return hashlib.sha256(json.dumps(policy, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:12]


def load_policies(path: Path = POLICIES_FILE) -> tuple[dict, dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    policies = {p["id"]: {**p, "hash": policy_hash(p)} for p in data["policies"]}
    return policies, data["clausula_offline"]
