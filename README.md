# Café Origen · Sincronización offline con conciliación explicable

**Autor:** David Alejandro Patacón Henao · **Variación B (Operación)**
Transformación Digital y Sistemas Empresariales · Proyecto final · Noviembre 2026

Prototipo funcional de la capacidad propuesta en el informe. Cuando una tienda pierde conexión sigue vendiendo
y registra cada venta en un diario local. Al reconectar envía el lote a `POST /v1/sync` y el servicio devuelve,
operación por operación, un resultado explicable: estado, regla, motivo y fuente del expediente. No se pierde
ni se duplica ninguna operación, y los conflictos de política pasan a revisión humana.

> Todos los datos son ficticios y derivan del expediente y de `Datos_Cafe_Origen.xlsx`.

## 0. Arranque rápido (un comando)

Requisitos: Python 3.11+ y Node 20+. El script crea el entorno virtual e instala las dependencias si faltan.

```bash
./run.sh          # compila la interfaz y sirve todo en http://localhost:8000 (API, interfaz y /docs)
./run.sh dev      # desarrollo: API con recarga en :8000 + interfaz Vite con recarga en http://localhost:5173
./run.sh test     # 14 pruebas de la API + verificación de tipos de la interfaz
```

- Funciona igual desde **fish** o **bash** (es un script de bash con su propio intérprete).
- Arranca la API en **modo demo** (`CAFE_DEMO=1`), que habilita los escenarios de la interfaz.
- Si el puerto 8000 está ocupado (por ejemplo, otro `uvicorn` abierto), el script avisa y no arranca. Puertos
  configurables: `PORT=8010 UI_PORT=5180 ./run.sh dev`.
- En la interfaz, **Dashboard → Cargar demo completa** deja todas las vistas con datos en un clic.

## 1. Problema que resuelve (evidencia)

| Evidencia | Qué muestra | Cómo responde el prototipo |
|---|---|---|
| Variación B | 18 de 65 tiendas tuvieron cortes de hasta 4 h; deben seguir vendiendo y sincronizar después | Diario local + `POST /v1/sync` por lotes |
| INC-03 | Archivo de ventas reenviado sin confirmación; no se sabe si duplicó | **R1** idempotencia por `op_id` |
| E07 / hoja Reglas | POL-01 y POL-02 circulan a la vez, sin precedencia | **R4** vigencia por fecha; la precedencia es un supuesto explícito |
| E06 / E09 | "La regla más reciente no dice qué hacer sin conexión"; no hay autorización para decisiones automáticas | **R5** cláusula offline CO-01 + cola de revisión humana |
| INC-01 / E04 | 12 tiendas con archivo de promociones desactualizado | **R6** huella (hash) de la versión de la política |
| Hoja Transacciones muestra | T001, T002 (12-mar) y T003 (13-mar) muestran POL-02 antes de su publicación (15-mar); en T003 el POS también la aplicó | El lote de conflicto reproduce el caso y lo marca como R4 |

## 2. Estructura

```
cafe-origen-sync/
├── run.sh                 Arranque en un comando (./run.sh, ./run.sh dev, ./run.sh test)
├── app.py                 API FastAPI: endpoints, base SQLite, errores, logs, modelos de respuesta
├── rules.py               Reglas de conciliación R3–R6 (funciones puras)
├── demo.py                Escenarios sintéticos compartidos por el simulador y /v1/demo
├── policies.py            Carga policies.json y calcula la huella de cada política
├── policies.json          POL-01, POL-02, cláusula offline CO-01 y supuestos
├── simulate_store.py      Simulador de tienda: corte, lote, reenvío, reintentos (solo stdlib)
├── test_sync.py           14 pruebas reproducibles (pytest)
├── requirements.txt       Dependencias con versiones fijas
├── frontend/              Interfaz web (ver sección 12)
└── data/
    ├── generar_datos.py   Regenera los lotes (determinista)
    ├── lote_valido.json   Caso válido (T04)
    ├── lote_conflicto.json Caso de conflicto (T01, 12–16 mar)
    ├── lote_invalido.json Entrada inválida
    └── transacciones_muestra.csv  Copia de la hoja del Excel (fuente)
```

## 3. Instalación

Requisitos: **Python 3.11 o superior** (probado en 3.14). No requiere Docker ni conexión a servicios externos.

```bash
cd cafe-origen-sync
python3 -m venv .venv
source .venv/bin/activate.fish        # bash/zsh: source .venv/bin/activate · Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Dependencias: `fastapi==0.165.0` (API y documentación OpenAPI), `uvicorn==0.54.0` (servidor),
`httpx2==2.16.2` (cliente de pruebas de Starlette), `pytest==9.2.0` (pruebas). La base de datos es SQLite,
que viene con Python.

## 4. Ejecución

```bash
uvicorn app:app --reload             # http://127.0.0.1:8000
env CAFE_DEMO=1 uvicorn app:app --reload   # igual, con los endpoints /v1/demo que usa la interfaz
```

- Documentación interactiva (Swagger): **http://127.0.0.1:8000/docs**
- Clave de la demo: `demo-key`. Se cambia con la variable de entorno `CAFE_API_KEY`.
- Base de datos: `cafe_origen.db`. Se cambia con `CAFE_DB`.


## 5. Contrato de la API

| Método y ruta | Descripción | Autenticación |
|---|---|---|
| `POST /v1/sync` | Recibe un lote de operaciones de una tienda y devuelve el resultado de cada una | `X-API-Key` |
| `GET /v1/operations` | Lista con filtros `store_id`, `status`, `rule` (R5 incluye R4+R5) y `limit` | `X-API-Key` |
| `GET /v1/operations/{op_id}` | Estado conciliado de una operación y solicitud que la registró (`sync_request_id`) | `X-API-Key` |
| `GET /v1/batches` | Historial de lotes recibidos, con su resumen y `request_id` | `X-API-Key` |
| `GET /v1/stats` | KPIs: conteos por estado, conflictos por regla, faltantes por tienda e indicadores I1–I3 | `X-API-Key` |
| `GET /v1/policies` | Registro de políticas (POL-01, POL-02 con hash) y cláusula CO-01 | `X-API-Key` |
| `GET /v1/review-queue?estado=` | Conflictos para revisión humana (`pendiente`, `resuelto` o `todos`) | `X-API-Key` |
| `PATCH /v1/review-queue/{id}` | Registra la decisión humana (`compensar`, `no_compensar`, `escalar`), nota y responsable; 409 si ya estaba resuelto | `X-API-Key` |
| `GET /v1/demo/fixtures/{nombre}` | Lote sintético (`valido`, `conflicto`, `invalido`, `corte`, `corte-tardia`). **Solo con `CAFE_DEMO=1`** | `X-API-Key` |
| `POST /v1/demo/reset` | Vacía la base para repetir la demo. **Solo con `CAFE_DEMO=1`** | `X-API-Key` |
| `GET /health` | Estado del servicio y si el modo demo está activo | — |

Todas las respuestas tienen modelo declarado en el OpenAPI (`/openapi.json`), del que la interfaz genera sus tipos.
La revisión humana **registra** la decisión; el sistema no ejecuta compensaciones (E09).

Cabecera opcional `X-Request-Id`: si no se envía, el servidor la genera. Siempre se devuelve en el cuerpo y en la
cabecera de la respuesta.

**Petición** (`POST /v1/sync`):

```json
{
  "store_id": "T01",
  "batch_id": "T01-2026-03-16-01",
  "operations": [{
    "op_id": "140dec22-df01-59f9-84df-3324aa154e4c",
    "seq": 2,
    "ts_local": "2026-03-12T08:30:00",
    "channel": "POS",
    "amount": 14000,
    "policy_applied": "POL-02",
    "policy_hash": "0cc6a60e8adb",
    "connectivity": "offline",
    "customer_verified": false
  }]
}
```

**Respuesta 200** (extracto real de `data/lote_conflicto.json`):

```json
{
  "request_id": "demo-conflicto",
  "summary": {"aceptada": 1, "duplicada": 0, "conflicto": 3, "faltante": [[3, 3]]},
  "results": [{
    "seq": 2,
    "status": "conflicto",
    "rule": "R4+R5",
    "reason": "POL-02 no estaba vigente el 2026-03-12 (vigencia 2026-03-15 a 2026-03-31). | POL-02 exige cliente activo y se aplicó sin conexión sin verificarlo; CO-01 indica aplicar POL-01 y dejar el beneficio pendiente.",
    "source": "E07 POL-02 v2 | CO-01 v1 · E06 (testimonio del agente) y E09 (sin autorización de decisiones automáticas)"
  }]
}
```

**Errores**: todos con el formato `{"request_id", "error", "detail"}`.

| Código | `error` | Cuándo |
|---|---|---|
| 401 | `no_autorizado` | Falta `X-API-Key` o no es válida |
| 403 | `prohibido` | La tienda no está registrada (solo T01–T65) |
| 404 | `no_encontrado` | Operación o ruta inexistente |
| 409 | `estado_invalido` | El caso de revisión ya fue resuelto; la decisión no se sobrescribe |
| 422 | `entrada_invalida` | Esquema inválido; lista `campo` y `mensaje`, sin repetir el valor recibido |
| 500 | `error_interno` | Falla inesperada; el lote completo se deshace (rollback) y es seguro reintentar |

### Ejemplos con curl

```bash
# Caso válido
curl -X POST localhost:8000/v1/sync -H 'Content-Type: application/json' -H 'X-API-Key: demo-key' \
     --data @data/lote_valido.json
# Caso de conflicto (R3, R4, R5, R6)
curl -X POST localhost:8000/v1/sync -H 'Content-Type: application/json' -H 'X-API-Key: demo-key' \
     -H 'X-Request-Id: demo-conflicto' --data @data/lote_conflicto.json
# Entrada inválida -> 422
curl -X POST localhost:8000/v1/sync -H 'Content-Type: application/json' -H 'X-API-Key: demo-key' \
     --data @data/lote_invalido.json
# Sin clave -> 401
curl -X POST localhost:8000/v1/sync -H 'Content-Type: application/json' --data @data/lote_valido.json
# Cola de revisión humana
curl localhost:8000/v1/review-queue -H 'X-API-Key: demo-key'
```

## 6. Reglas de conciliación

Las reglas son deterministas. Cada resultado indica la regla, el motivo y la fuente.

| Regla | Condición | Resultado | Fuente |
|---|---|---|---|
| R1 | `op_id` ya recibido con contenido idéntico | `duplicada`: no se registra de nuevo y se informa el estado original | INC-03 |
| R2 | `op_id` ya existe con otro contenido, o el consecutivo ya pertenece a otra operación | `conflicto`: la operación original no se sobrescribe | Integridad |
| R3 | Huecos en el consecutivo de la tienda | `faltante` (posible pérdida); el hueco se cierra si la operación llega después | Variación B |
| R4 | La política no existe o no estaba vigente en la fecha de la venta | `conflicto` | E07 |
| R5 | Política que exige cliente activo aplicada sin verificarlo | `conflicto` (cláusula CO-01) | E06, E09 |
| R6 | La huella de la política en la caja no coincide con el registro | `conflicto` | INC-01 |

Garantías en la base de datos: `op_id` es clave primaria y hay `UNIQUE(store_id, seq)`. Cada lote se procesa en
una sola transacción (`BEGIN IMMEDIATE` … `COMMIT`/`ROLLBACK`): o se registra completo o no se registra nada.
Los conflictos van a `review_queue`; **el sistema recomienda, una persona decide la compensación**.

## 7. Pruebas

```bash
pytest -v
```

Resultado obtenido: **14 passed in 0.36 s**.

| Requisito | Prueba | Qué verifica |
|---|---|---|
| Caso válido | `test_valido_lote_offline_aceptado_y_explicado` | 200, `request_id` en cuerpo y cabecera, fuente por operación, trazabilidad |
| Entrada inválida | `test_invalido_422_con_request_id_y_nada_guardado` | 422 con campos, sin reflejar valores, 0 filas guardadas |
| Conflicto del caso | `test_conflicto_reglas_de_politica_y_faltante` | R4+R5, R5, R6, faltante R3, cola de revisión |
| Conflicto (INC-03) | `test_conflicto_reenvio_inc03_no_duplica` | Reenvío: 4 duplicadas, sin filas nuevas |
| Conflicto (R2) | `test_conflicto_clave_o_consecutivo_reutilizado_no_sobrescribe` | El original queda intacto |
| Conflicto (R3) | `test_conflicto_faltante_se_cierra_cuando_llega_tarde` | El hueco se cierra |
| Q2 Seguridad | `test_q2_seguridad_rechaza_y_no_guarda` (3 casos) | 401/403 sin guardar nada |
| Q3 Recuperación | `test_q3_recuperacion_tres_reenvios_sin_duplicados` | 3 reenvíos, 0 duplicados |
| Q3 Recuperación | `test_q3_falla_a_mitad_hace_rollback_y_el_reintento_funciona` | Caída a mitad de lote: rollback total y reintento exitoso |
| Consultas | `test_listados_stats_y_politicas` | Filtros de operaciones, lotes, KPIs I1–I3 y políticas |
| Revisión humana | `test_revision_humana_registra_decision_una_sola_vez` | Decisión registrada; 409 al repetir; 422 con decisión inválida |
| Modo demo | `test_demo_fixture_corte_y_reset` | Escenario de corte (R5 y faltante) y reinicio de la base |

Para comprobar que las pruebas detectan errores reales, se desactivó la regla R5 a propósito: fallaron 2 pruebas.
Al restaurar el código, volvieron a pasar todas.

## 8. Escenarios de calidad

| # | Escenario | Meta | Resultado | Cómo verificar |
|---|---|---|---|---|
| Q1 Desempeño | Tienda reconecta tras 4 h y envía 500 operaciones (estimación de ~120 ventas/h, pendiente de datos reales) | < 2 s | 0,02 s en local | `python simulate_store.py` |
| Q2 Seguridad | Petición sin clave, con clave inválida o de tienda no registrada | 401/403 y nada guardado; logs sin datos personales | Cumple | `pytest -k q2` |
| Q3 Recuperación | Confirmación perdida y lote reenviado 3 veces; caída del servidor a mitad del lote | 0 duplicados, 0 pérdidas | Cumple | `pytest -k q3` |

## 9. Observabilidad

Los logs son JSON de una línea en la salida estándar. Solo incluyen identificadores técnicos; nunca datos de
clientes (el cliente no viaja en la operación, solo el indicador `customer_verified`).

```json
{"event": "http", "request_id": "demo-conflicto", "method": "POST", "path": "/v1/sync", "status": 200, "ms": 2.1}
{"event": "sync", "request_id": "demo-ok", "store_id": "T04", "batch_id": "T04-2026-03-20-01", "aceptada": 4, "duplicada": 0, "conflicto": 0, "faltante": []}
{"event": "error", "request_id": "3f6f2aed-…", "tipo": "ZeroDivisionError"}
```

## 10. Supuestos y límites

- **Precedencia POL-01 / POL-02:** E07 no permite deducirla. Ambas se consideran vigentes desde su
  publicación; la decisión corresponde al Comité de Políticas (Comercial + Operaciones, E09).
- **Vencimiento de POL-02:** se asume el 31-mar, heredado de POL-01, porque no consta otro.
- **Cláusula offline CO-01:** es una propuesta de este proyecto, pendiente de aprobación (E09).
- **Consecutivos:** el consecutivo de cada tienda empieza en 1 y no se reinicia. La vigencia se evalúa por día
  local; si el reloj de la caja tiene deriva, se agrega una tolerancia (marcado en `rules.py`).
- **Seguridad:** una sola API key compartida para la demo. En producción habría una clave por tienda en un
  gestor de secretos, con TLS.
- **Fuera de alcance:** integración real con POS, app, CRM y ERP; base de clientes en tienda (E09);
  compensaciones automáticas; despliegue en nube (solo diseñado).

## 11. Diseño de despliegue en nube (no implementado)

| Componente local | Equivalente en AWS (opcional) | Motivo |
|---|---|---|
| uvicorn + FastAPI | ECS Fargate detrás de un Application Load Balancer (TLS) | Contenedor sin administrar servidores |
| SQLite | RDS PostgreSQL con las mismas restricciones `UNIQUE` | Idempotencia garantizada por la base, sin cambiar las reglas |
| `review_queue` | Tabla en RDS + evento a SQS hacia el CRM | Desacopla el aviso al CRM de la sincronización |
| `policies.json` | Bucket S3 versionado con paquetes firmados | Una sola fuente de verdad para POS y app |
| `CAFE_API_KEY` | AWS Secrets Manager (una clave por tienda) | Rotación y revocación por tienda |
| Logs stdout | CloudWatch Logs + métricas por estado | Alarmas sobre conflictos y faltantes |
| Diario local | SQLite en el equipo del POS | Permite vender sin conexión |

## 12. Interfaz web (`frontend/`)

Interfaz para probar y visualizar la solución. **No reimplementa reglas de negocio**: todo lo que muestra lo
calcula la API (estados, reglas, faltantes, KPIs).

| Vista | Qué muestra |
|---|---|
| Dashboard | Anomalías y alertas, indicadores I1–I3 frente a su meta, KPIs, gráficos por tienda y por regla, registro de políticas. Con base vacía: primeros pasos y **Cargar demo completa** |
| Flujo | Diagrama interactivo de la solución (caja → API → conciliación → R1–R6 → base o revisión humana → CRM/ERP). Los pasos se iluminan con el último lote o el acumulado; clic en un paso para ver qué hace, su evidencia y ejemplos |
| Consola | 8 escenarios (válido, conflictos, inválido, reenvío INC-03, corte de 4 h, venta retenida, sin clave, tienda no registrada) con la respuesta real de `POST /v1/sync`: `request_id`, tiempo y resultado por operación |
| Operaciones | Lista con filtros y detalle con motivo, fuente, hash y los `request_id` de registro y consulta |
| Lotes | Historial de lotes, incluidos los reenvíos |
| Revisión | Conflictos pendientes y registro de la decisión humana |

Avisos integrados: API desconectada (con el comando para iniciarla), modo demo desactivado y estados vacíos con guía.

| Pieza | Elección y motivo |
|---|---|
| Base | Vite 8 + React 19 + TypeScript 5.9 |
| Cliente de API | `openapi-fetch` con tipos generados del contrato de FastAPI (`npm run gen:api`): si la API cambia, TypeScript avisa |
| Diagrama | `@xyflow/react` (React Flow 13) |
| Gráficos | `recharts` 3 |
| Estado | Hooks de React y un módulo pequeño compartido (`src/scenarios.ts`); sin librerías de estado |
| Integración | En desarrollo, Vite reenvía `/v1`, `/health` y `/docs` a la API (`API_URL`, por defecto `:8000`). En `./run.sh`, FastAPI sirve el build en `/`: mismo origen, sin CORS |

Comandos dentro de `frontend/`: `npm run dev`, `npm run build`, `npm run typecheck`, `npm run gen:api`.
