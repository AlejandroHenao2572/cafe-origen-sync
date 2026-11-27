"""Simulador de tienda: corte de 4 h, venta offline, reconexión, confirmación perdida y reenvío.

David Alejandro Patacón Henao · Variación B (Operación). Solo librería estándar.
Uso (con el servidor corriendo):  python simulate_store.py [--store T07] [--n 500]
Los op_id son deterministas: ejecutarlo dos veces sobre la misma base muestra todo como duplicado (borre cafe_origen.db).
"""
import argparse
import json
import os
import random
import time
import urllib.error
import urllib.request

from demo import corte


def send(url: str, key: str, batch: dict, attempts: int = 4) -> tuple[dict, float]:
    """POST con reintentos y espera exponencial + jitter. Seguro de repetir: el servidor es idempotente."""
    data = json.dumps(batch).encode()
    for i in range(attempts):
        req = urllib.request.Request(f"{url}/v1/sync", data=data, method="POST",
                                     headers={"Content-Type": "application/json", "X-API-Key": key})
        t0 = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.load(r), time.perf_counter() - t0
        except urllib.error.HTTPError as e:
            if e.code < 500:  # 4xx: reintentar no lo arregla
                raise SystemExit(f"Error {e.code}: {e.read().decode()}")
            reason = f"HTTP {e.code}"
        except urllib.error.URLError as e:
            reason = str(e.reason)
        if i == attempts - 1:
            print(f"   intento {i + 1} falló ({reason})")
            break
        wait = min(2 ** i, 8) + random.random()
        print(f"   intento {i + 1} falló ({reason}); reintento en {wait:.1f} s con el mismo batch_id")
        time.sleep(wait)
    raise SystemExit("Sin conexión con el servidor: las operaciones siguen guardadas en la caja para el próximo intento.")


def show(title: str, body: dict, secs: float):
    s = body["summary"]
    print(f"\n{title}\n   request_id={body['request_id']}  tiempo={secs * 1000:.0f} ms")
    print(f"   aceptadas={s['aceptada']}  duplicadas={s['duplicada']}  conflictos={s['conflicto']}  faltantes={s['faltante']}")
    for r in [r for r in body["results"] if r["status"] == "conflicto"][:3]:
        print(f"   · seq {r['seq']} {r['rule']}: {r['reason']}\n     fuente: {r['source']}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--key", default=os.environ.get("CAFE_API_KEY", "demo-key"))
    ap.add_argument("--store", default="T07")
    ap.add_argument("--n", type=int, default=500)
    a = ap.parse_args()

    batch, late = corte(a.store, a.n)  # una venta (seq n/2-1) queda atrapada en la caja y viaja en un lote posterior
    lost = late["operations"][0]
    ops = batch["operations"]
    print(f"1) {a.store} pierde conexión 08:00–12:00 y registra {a.n} ventas offline en su diario local.")

    body, secs = send(a.url, a.key, batch)
    show("2) Reconexión: se envía el lote.", body, secs)
    print(f"   Q1 desempeño: {len(ops)} operaciones en {secs:.2f} s -> {'CUMPLE' if secs < 2 else 'NO CUMPLE'} (< 2 s)")

    print("\n3) La confirmación se pierde (INC-03) y la caja reenvía el mismo lote.")
    body, secs = send(a.url, a.key, batch)
    show("   Respuesta al reenvío:", body, secs)

    body, secs = send(a.url, a.key, late)
    show(f"4) La venta seq {lost['seq']} que faltaba llega en un lote posterior.", body, secs)

    req = urllib.request.Request(f"{a.url}/v1/review-queue", headers={"X-API-Key": a.key})
    pending = [i for i in json.load(urllib.request.urlopen(req))["items"] if i["store_id"] == a.store]
    print(f"\n5) Cola de revisión humana de {a.store}: {len(pending)} casos. Ninguna compensación se ejecuta automáticamente (E09).")


if __name__ == "__main__":
    main()
