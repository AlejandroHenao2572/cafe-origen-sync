#!/usr/bin/env bash
# Arranque local de Café Origen · Sync offline (David Alejandro Patacón Henao · Variación B).
#   ./run.sh        compila el frontend y sirve todo desde FastAPI en http://localhost:8000 (un proceso)
#   ./run.sh dev    API con recarga en :8000 + frontend Vite con recarga en http://localhost:5173
#   ./run.sh test   pruebas de la API (pytest) + verificación de tipos del frontend
# Variables opcionales: PORT (8000), UI_PORT (5173), CAFE_DEMO (1 por defecto), CAFE_DB, CAFE_API_KEY.
set -euo pipefail
cd "$(dirname "$0")"

# Dependencias: solo se instalan si faltan.
[ -d .venv ] || python3 -m venv .venv
.venv/bin/python -c "import fastapi, uvicorn" 2>/dev/null || .venv/bin/pip install -q -r requirements.txt
[ -d frontend/node_modules ] || (cd frontend && npm install)

export CAFE_DEMO="${CAFE_DEMO:-1}"
PORT="${PORT:-8000}"
UI_PORT="${UI_PORT:-5173}"
export API_URL="http://127.0.0.1:$PORT"  # destino del proxy de Vite

port_free() {
  .venv/bin/python -c "import socket; s = socket.socket(); s.bind(('127.0.0.1', $1))" 2>/dev/null \
    || { echo "El puerto $1 está ocupado (¿otro uvicorn corriendo?). Deténgalo y vuelva a intentar." >&2; exit 1; }
}

case "${1:-}" in
  test)
    .venv/bin/pytest -q
    (cd frontend && npm run typecheck)
    ;;
  dev)
    port_free "$PORT"
    port_free "$UI_PORT"
    .venv/bin/uvicorn app:app --reload --port "$PORT" &
    trap 'kill $!' EXIT
    echo "Abra http://localhost:$UI_PORT  (API y documentación en http://localhost:$PORT/docs)"
    (cd frontend && npm run dev -- --port "$UI_PORT" --strictPort)
    ;;
  "")
    port_free "$PORT"
    (cd frontend && npm run build)
    echo "Abra http://localhost:$PORT  (documentación de la API en http://localhost:$PORT/docs)"
    exec .venv/bin/uvicorn app:app --port "$PORT"
    ;;
  *)
    echo "Uso: ./run.sh [dev|test]" >&2
    exit 2
    ;;
esac
