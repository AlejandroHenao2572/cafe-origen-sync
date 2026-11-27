"""Reglas de conciliación deterministas. Cada hallazgo es (regla, motivo, fuente) para que el resultado sea explicable.

R1 duplicado y R2 clave reutilizada dependen de la base de datos y se evalúan en app.py.
"""
from datetime import date


def check_policy(op: dict, policies: dict, offline_clause: dict) -> list[tuple[str, str, str]]:
    """R4 vigencia, R5 verificación de cliente (cláusula offline), R6 versión desincronizada."""
    pid = op["policy_applied"]
    if pid is None:
        return []  # venta sin promoción: no hay regla comercial que verificar
    policy = policies.get(pid)
    if policy is None:
        return [("R4", f"{pid} no existe en el registro de políticas.", "Registro de políticas (E04, E07)")]

    findings = []
    day = date.fromisoformat(op["ts_local"][:10])  # ponytail: vigencia por día local; tolerancia horaria si el reloj de la caja deriva
    if not (date.fromisoformat(policy["vigente_desde"]) <= day <= date.fromisoformat(policy["vigente_hasta"])):
        findings.append(("R4", f"{pid} no estaba vigente el {day} (vigencia {policy['vigente_desde']} a "
                               f"{policy['vigente_hasta']}).", policy["fuente"]))
    if policy["requiere_cliente_activo"] and not op["customer_verified"]:
        context = "sin conexión" if op["connectivity"] == "offline" else "en línea"
        findings.append(("R5", f"{pid} exige cliente activo y se aplicó {context} sin verificarlo; "
                               f"{offline_clause['id']} indica aplicar POL-01 y dejar el beneficio pendiente.",
                         f"{offline_clause['id']} v{offline_clause['version']} · {offline_clause['fuente']}"))
    if op["policy_hash"] != policy["hash"]:
        findings.append(("R6", f"La caja aplicó una versión de {pid} distinta a la registrada "
                               f"(hash {op['policy_hash']} ≠ {policy['hash']}).", "Registro de políticas (INC-01)"))
    return findings


def gaps(seqs: list[int]) -> list[list[int]]:
    """R3: rangos [desde, hasta] de consecutivos faltantes entre 1 y el máximo recibido (posibles operaciones perdidas)."""
    have, missing, start = set(seqs), [], None
    for s in range(1, max(seqs, default=0) + 1):
        if s not in have and start is None:
            start = s
        elif s in have and start is not None:
            missing.append([start, s - 1])
            start = None
    return missing
