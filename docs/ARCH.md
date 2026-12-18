# Arquitectura

## Visión general

`opencode-subs-usage` es un **único paquete** con dos mitades que corren en procesos distintos:

```
opencode-cli (Bun)                         Rune / OpenCode Desktop (Psychoscript 1.21)
┌──────────────────────────────────┐       ┌─────────────────────────────────────────────┐
│ src/server.js  (plugin servidor) │       │ gui/plugin.toml + gui/init.js + gui/src/*   │
│  ├─ integración (ctx.integration)│       │  ├─ AddSlot session.header, order 9         │
│  ├─ providers/go, openai,        │       │  ├─ AddPopover × 5 (proveedores conocidos)  │
│  │   anthropic, gemini, copilot  │       │  ├─ state loop: RpcAsync + backoff + focus  │
│  ├─ service (TTL/single-flight)  │       │  ├─ header.js: anillos activos + alerta     │
│  ├─ dto (lista blanca + saneado) │       │  ├─ iconos centralizados en constants.js    │
│  └─ RPC "subs-usage".get        │◄──────┤  └─ popover.js: filas, barras, resets       │
└──────────────────────────────────┘  RPC  └─────────────────────────────────────────────┘
         │ HTTPS (solo servidor; nuevos proveedores solo opt-in)
         ▼
  opencode.ai/zen/go/v1/usage · chatgpt.com/backend-api/wham/usage
  api.anthropic.com/api/oauth/usage · cloudcode-pa.googleapis.com (Gemini)
  api.github.com/copilot_internal/user (Copilot)
```

`package.json`:

- `name: "opencode-subs-usage"`, `type: "module"`.
- `exports["."] = "./src/server.js"`: el resolver de OpenCode (server) lo toma como entry del
  plugin de servidor.
- `exports["./gui-experimental"] = "./gui/plugin.toml"`: el servidor publica el manifiesto GUI en
  `GET /api/plugin/gui?id=opencode-subs-usage` y Rune lo carga como plugin Package. El `id` del
  paquete, del plugin de servidor (`src/constants.js`) y de `gui/plugin.toml` coinciden.

`gui/package.json` con `{"type":"commonjs"}` solo existe para que Node trate `gui/*.js` como
CommonJS en los tests; Psychoscript ya usa su propio runtime CommonJS para `gui/init.js`.

## Mitad servidor (`src/`)

| Fichero | Responsabilidad |
| --- | --- |
| `src/server.js` | Entry ESM del plugin de servidor: `export default { id, async setup(ctx) }`. Crea `createQuotaService({ integration: ctx.integration })`, define el RPC con `createQuotaRpc(Rpc)` (importando `Rpc` de `@opencode/plugin/rpc`) y lo registra con `ctx.rpc.register`. Devuelve cleanup que llama `handle.dispose()`. No imprime nada en consola. |
| `src/rpc.js` | RPC `subs-usage`, método `get`, input `{ refresh?: boolean }`, output DTO; `events: {}` obligatorio en dev-1481 (sin `events` `Rpc.define` falla al cargar). Schemas Standard Schema (`~standard`) con lista de claves permitidas en output. |
| `src/handlers.js` | Handlers del RPC separados del host para testear con mocks. Envuelve errores inesperados en un snapshot de error saneado (`reason: "unknown"`) para no filtrar detalles internos. |
| `src/constants.js` | Ids, versión, TTL/timeout, códigos de motivo, umbrales de severidad. |
| `src/dto.js` | Constructores de ventana/proveedor, cálculo de severidad, normalización de tiempos ISO, y **frontera única de saneado** (`sanitizeProvider`, `sanitizeSnapshot`). |
| `src/http.js` | GET/POST JSON con `AbortController`+timeout, `redirect: "error"`, tope de 256 KB aplicado **durante** la lectura (rechazo temprano por `Content-Length` y lector de stream que acumula por bytes y cancela+aborta al superar el tope; fallback acotado para dobles sin stream), y clasificación de errores (`network`/`timeout`/`http`/`invalid-json`/`too-large`, con `retryable`). En respuestas HTTP de error extrae un `errorType` corto y permitido (`error.type`/`error.code`/`error.status`/`type`/`code`, p. ej. `EntitlementError` o `UNSUPPORTED_CLIENT`) y `retryAfterMs` acotado del header `Retry-After` (segundos o fecha HTTP). No devuelve ni registra cuerpos de error. |
| `src/credentials.js` | Resolución de credencial activa separando `resolveActiveConnection` (`active()`, sin refrescar; solo acepta conexiones `type: "credential"` y filtra `env`/sin tipo válido) y `resolveCredentialValue` (`resolve()`, que puede refrescar OAuth en el host; rechaza credenciales sin `type` válido), clasificación OpenAI (`token-sharing`, `api-key`, `legacy-oauth`, `missing-account`), extracción de `accountID` desde metadata/claims JWT (sin verificar firma), extracción de token/orgID de Go, y lector **opt-in** y solo lectura de `~/.codex/auth.json` / `$CODEX_HOME/auth.json` (`OPENCODE_SUBS_USAGE_CODEX_CLI=1`; alias deprecado `OPENCODE_SUBS_QUOTA_CODEX_CLI`; usa `tokens.account_id`, `tokens.id_token` o claims y calcula `expiresAt` para comprobar caducidad antes de red). |
| `src/providers/opencode-go.js` | Busca conexión activa con `active()`, resuelve el token (necesario para la petición y puede refrescar OAuth) y consulta `GET https://opencode.ai/zen/go/v1/usage` con `Authorization: Bearer <access|key>` y `x-opencode-org-id` cuando existe `metadata.orgID`. Parsea `usage.rolling|weekly|monthly` (`percent` es **usado**; se convierte a restante), `status: "rate-limited"` → 0 % restante y `limited: true`, `resetsAt` ISO. 403 `EntitlementError` → `unavailable/go-not-subscribed`; 4xx no reintentables → `go-request-rejected`, 5xx/408/425 → `go-http-error`. |
| `src/providers/anthropic.js` | Detección offline con `active()` sobre candidatos `anthropic`/`claude`/`claude-agent` (sin `resolve()` ni red). Con `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` y OAuth activo llama a `GET https://api.anthropic.com/api/oauth/usage` con Bearer, `anthropic-beta: oauth-2025-04-20` y `User-Agent: claude-code/2.1.0`. Parsea primero `limits[]` (`session`→`fiveHour`, `weekly_all`→`weekly`, `weekly_scoped`→`weekly` con `scope` del modelo; ignora `is_active`), con fallback a `five_hour`/`seven_day` y `seven_day_sonnet`/`seven_day_opus`; `utilization`/`percent` es usado → restante, `resets_at` ISO. `extra_usage` habilitado con `utilization` 0–100 o `used_credits/monthly_limit` válido → `monthly` con scope `usage_credits`. Acepta Ultra sin 5h y Enterprise sin semanal. API key en conexión válida no resuelven ni llaman; `env`/sin tipo válido se filtra como `not-connected`; 429 actualiza el backoff compartido. |
| `src/providers/gemini.js` | Detección offline con `active()` sobre `google-ai-plan`/`google-gemini-cli`/`google`/`gemini`. Con `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1`: si la conexión activa es `google-ai-plan` (AI Ultra) devuelve `unavailable/gemini-ai-plan-usage-unavailable` sin `resolve()` ni red (piloto mensual compartido sin endpoint público de uso). Para Code Assist hace POST a `cloudcode-pa.googleapis.com/v1internal:loadCodeAssist` y `:retrieveUserQuota`; agrupa buckets por tier (Pro/Flash/Flash Lite, fallback al `modelId` saneado) tomando el peor bucket de cada tier y expone una fila `daily` por tier con `scope` y reset propios; ignora buckets sin `modelId`. Detecta `ineligibleTiers[].reasonCode=UNSUPPORTED_CLIENT` en 200 y mapea 403 `SUBSCRIPTION_REQUIRED`/`UNSUPPORTED_CLIENT`/404 → `gemini-not-eligible`. API key en conexión válida no resuelven ni llaman; `env`/sin tipo válido se filtra como `not-connected`. |
| `src/providers/copilot.js` | Detección offline con `active()` sobre `github-copilot`/`copilot`. Con `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` y OAuth activo llama a la API interna `GET https://api.github.com/copilot_internal/user` con `Authorization: token …` y cabeceras de cliente Copilot. Prefiere `quota_snapshots.premium_models` y luego `premium_interactions` como ventana `monthly`; `chat` solo fallback con scope `chat`. Deriva % restante de `percent_remaining` o `remaining/entitlement`, acepta overage clampado y reset de fila o raíz (`quota_reset_date_utc`/`quota_reset_date`). `unlimited: true` con `credits_used` numérico → `unavailable/copilot-unlimited-credits`; token billing sin cifras → `unavailable/copilot-plan-only`; sin datos reales → `copilot-no-data`. |
| `src/providers/rate-limit.js` | Estado por proveedor `{ nextAllowedAt }` para backoff de 429 acotado al rango 5–60 min (toma `Retry-After` si cae dentro del rango y lo capea a 60 min); mientras tanto el proveedor devuelve `*-rate-limited` sin red. |
| `src/providers/openai.js` | Clasifica la credencial activa. `active().method === "key"` → API key **sin resolver ni red**; `type: "env"`/sin credencial válida se filtra antes → `not-connected` sin resolver ni red; para OAuth, un primer `resolve()` clasifica entre `chatgpt-token-sharing` (sin red) y OAuth legacy (`chatgpt-browser`/`chatgpt-headless`); las clasificaciones sin red se cachean 5 min por identidad de conexión. OAuth legacy con `accountID` (o fallback Codex CLI **opt-in**) → `GET https://chatgpt.com/backend-api/wham/usage` con `Authorization` y `ChatGPT-Account-Id`; el fallback Codex con `expiresAt <= now` devuelve `error/codex-cli-token-expired` sin red. Parser puro de `rate_limit.primary_window/secondary_window` clasificados **solo** por `limit_window_seconds` conocido (18000→`fiveHour`, 604800→`weekly`, 2592000/2628000→`monthly`; sin fallback posicional), `spend_control.individual_limit` como `monthly` con scope `credit_limit` (ignora `limit: "unlimited"`, respeta `spend_control.reached`, no inventa ratio), `rate_limit_reset_credits` (`available_count` + expiraciones) y respuestas con solo resets. `limited` es por ventana (`limit_reached` propio/restante 0), no por `rate_limit.limit_reached` raíz; no llama al endpoint extra de expiraciones. |
| `src/service.js` | Orquesta los cinco proveedores en paralelo con `promisify` seguro, cachea el snapshot durante 60 s, comparte peticiones concurrentes (single-flight), fuerza refresco con `{refresh:true}`, mantiene la caché de clasificación OpenAI y conserva el último dato bueno por proveedor con `stale: true` y `reason` **solo** si el fallo es transitorio (red/timeout/5xx/429). Los proveedores opt-in (Anthropic/Gemini/Copilot) tienen además caché propia de **5 min** por proveedor para que el refresco ciego de 60 s no llame a sus endpoints, y estado de backoff por proveedor. Errores de autenticación/permiso (401/403), peticiones rechazadas, `unavailable` o datos inválidos limpian el último bueno y se muestran como error/estado honesto. El fallback Codex CLI solo se pasa a OpenAI si hay opt-in explícito (`OPENCODE_SUBS_USAGE_CODEX_CLI=1` o `codexCliOptIn: true`); los nuevos flags opt-in se leen de `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE`, `OPENCODE_SUBS_USAGE_GEMINI_USAGE` y `OPENCODE_SUBS_USAGE_COPILOT_USAGE`. |

### Flujo de datos y DTO

El DTO que sale por RPC (y el único que el renderer puede ver) tiene esta forma fija:

```json
{
  "schema": 1,
  "fetchedAt": "2026-12-17T15:55:09.746Z",
  "stale": false,
  "providers": [
    {
      "id": "openai",
      "label": "OpenAI",
      "status": "unavailable",
      "available": false,
      "severity": "neutral",
      "reason": "token-sharing-unsupported",
      "stale": false,
      "fetchedAt": "2026-12-17T15:55:09.746Z",
      "windows": [],
      "resets": null
    },
    {
      "id": "opencode-go",
      "label": "OpenCode Go",
      "status": "ok",
      "available": true,
      "severity": "healthy",
      "reason": null,
      "stale": false,
      "fetchedAt": "2026-12-17T15:55:09.746Z",
      "windows": [
        {
          "key": "fiveHour",
          "label": "5h",
          "remainingPercent": 84,
          "usedPercent": 16,
          "resetsAt": "2026-12-17T17:34:30.000Z",
          "limited": false,
          "severity": "healthy"
        }
      ],
      "resets": null
    }
  ]
}
```

- `status`: `ok` | `unavailable` (estado honesto sin datos: sin sesión, token-sharing, API key,
  opt-in apagado, no suscrito/plan sin uso) | `error` (fallo de red/HTTP/datos).
- `reason`: código estable (lista en `src/constants.js`); la GUI lo traduce con `reason.<code>`.
- `providers`: puede contener los cinco IDs (`openai`, `opencode-go`, `anthropic`, `gemini`,
  `github-copilot`); los no conectados se devuelven con `status: "unavailable"` y
  `reason: "not-connected"` y la GUI los oculta (`isProviderVisible`). Es la única ocultación
  automática: un proveedor conectado sin datos (opt-in apagado, API key, token-sharing o error)
  sigue visible como anillo neutro y su motivo se explica en el popover. La lista es fija; no hay
  ajuste ni variable de entorno para elegir qué proveedores se muestran. Si no hay ninguno
  visible, la cabecera pinta un anillo neutro discreto (`subs-usage-idle-anchor`,
  `aria.noProviders`).
- `windows`: ordenadas por `fiveHour`, `daily`, `weekly`, `monthly` y, dentro de la misma
  clave, por `scope`; `label` es una etiqueta canónica (`5h`, `Daily`, `Weekly`, `Monthly`) que la
  GUI localiza por `key`. `scope` es opcional (string saneado, máx. 40, lista blanca) y permite
  varias filas del mismo periodo: `credit_limit` (OpenAI spend_control), `usage_credits`
  (Anthropic extra_usage), `chat` (Copilot Free) o un modelo/tier (`Fable`, `Opus`, `Pro`,
  `Flash`, `Flash Lite`, `modelId` saneado). `sanitizeProvider` deduplica por `key+scope`.
  Gemini expone filas `daily` por tier; Claude `fiveHour`/`weekly` más `weekly` scoped por modelo
  y `monthly/usage_credits`; Copilot usa `monthly` (y `monthly/chat` en fallback).
- `resets`: `{ availableCount, expiresAt: ISO[] }` o `null` (créditos de reinicio de OpenAI).
- **Saneado**: `sanitizeSnapshot` reconstruye cada objeto campo a campo con una lista blanca; no
  existe ningún `...raw`. Un test pasa un objeto sucio con `token`, `email`, `access` anidados y
  comprueba que desaparecen. El esquema RPC rechaza además cualquier campo extra en la salida.

### Resolución de credenciales

- `resolveActiveConnection()` llama a `active()` (barato, sin refrescar) y acepta listas de IDs
  candidatos por proveedor: OpenAI (`openai`/`codex`/`chatgpt`), Go (`opencode`/`opencode-go`),
  Anthropic (`anthropic`/`claude`/`claude-agent`), Gemini (`google-ai-plan`/`google-gemini-cli`/
  `google`/`gemini`) y Copilot (`github-copilot`/`copilot`). Solo acepta conexiones
  `type: "credential"`; las conexiones `env`/sin tipo válido se filtran y se tratan como
  `not-connected` (no como OAuth). Para Anthropic/Gemini/Copilot la detección offline no llama jamás
  a `resolve()`; si una conexión válida expone `method: "key"`/`"api"` se devuelve el motivo
  `*-api-key-unsupported` sin `resolve()` ni red.
- Para OAuth, `active()` no expone `methodID`, así que hace falta un primer `resolve()` para
  distinguir `chatgpt-token-sharing` de OAuth legacy. Las clasificaciones sin red (token-sharing,
  API key, missing-account, unsupported) se cachean 5 min por identidad de la conexión activa; así
  los refrescos TTL de 60 s no repiten `resolve()` (si cambia la conexión activa o pasan 5 min se
  vuelve a resolver).
- `connection.resolve()` **puede refrescar y persistir un OAuth caducado** según la política del
  host OpenCode. El plugin no rota tokens por su cuenta ni los escribe, pero no puede prometer que
  `resolve` no provoque un refresco: por eso se limita a una resolución por ciclo de refresco
  (TTL 60 s) y, en los proveedores opt-in, a una resolución por caché de 5 min como máximo. Varias
  ventanas/procesos del servidor no comparten esta coordinación.

### Caché, single-flight y stale

- `service.get({})`: si hay snapshot cacheado y `now - cacheAt < 60000` lo devuelve sin red.
- `service.get({refresh:true})` salta el TTL; si ya hay una petición en curso, comparte la misma
  promesa (`inflight`) para no duplicar llamadas.
- Cada refresco llama a los cinco proveedores en paralelo con un wrapper seguro equivalente a
  `Promise.allSettled`. Los proveedores opt-in reutilizan su resultado bruto cacheado durante 5 min
  (`OPT_IN_USAGE_MIN_INTERVAL_MS`) salvo `refresh:true`; un 429 activa `nextAllowedAt` con un
  backoff acotado al rango 5–60 min (`RATE_LIMIT_MIN_BACKOFF_MS`/`RATE_LIMIT_MAX_BACKOFF_MS`;
  `Retry-After` se tiene en cuenta si cae dentro del rango y se capea a 60 min) y evita nuevas
  llamadas de red mientras dure el backoff. En cada refresco de los proveedores opt-in se revalida
  barato `active()` (sin `resolve()` ni red) para obtener la identidad de la conexión: si cambia,
  se limpian la caché bruta de 5 min, `lastGood` y el backoff de ese proveedor.
- Si un proveedor devuelve un error **transitorio** (`TRANSIENT_REASONS`: `*-network`, `*-timeout`,
  `*-http-error` para 5xx/408/425, `*-rate-limited` para 429) y existía un último `ok`, se sirve el
  último bueno con `stale: true`, `reason` del error y el `fetchedAt` original; el snapshot queda
  `stale: true`. Al recuperarse se limpia `stale`.
- Un error de autenticación/permiso (`*-unauthorized`), una petición rechazada no reintentable
  (`*-request-rejected`), `gemini-not-eligible` o datos inválidos (`*-invalid-response`,
  `*-no-data`) **no** reutilizan el último bueno: se limpia y se devuelve `status: "error"` con el
  motivo (anillo neutro y error visible en el popover).
- Si un proveedor pasa a `unavailable` explícito (p. ej. token-sharing, API key, no suscrito), se
  descarta el último bueno para no mostrar datos de otra credencial.
- Todos los fallos de red/HTTP tienen timeout de 10 s por defecto y tope de respuesta de 256 KB
  aplicado durante la lectura (Content-Length y stream; nunca se bufferiza una respuesta mayor).

## Mitad GUI (`gui/`)

### Manifest y capacidades

`gui/plugin.toml`: `id = "opencode-subs-usage"`, nombre visible «Subs Usage», versión `1.0.0`,
`contract = "1.21"`, `entry = "init.js"`,
`capabilities = ["server-write", "network", "process"]`, `license = "MIT"`.
`server-write` es obligatoria para `Server.RpcAsync` (comprobado en el spike: sin ella el host
devuelve `does not declare required capability "server-write"`). `network` y `process` se declaran
solo para el actualizador in-app opcional y manual (ver «Ajustes y actualizador in-app»): la
comprobación de versión y la descarga fija de la release, y los comandos locales de hash,
extracción, copia e instalación en Linux. Nunca se llama a red ni a procesos al arrancar, y no se
declara `secrets`: toda la red y las credenciales de cuota de los proveedores (incluidos los opt-in)
siguen en el servidor. Cualquier cambio en `gui/*` (iconos, mapeo, popovers, catálogos, ajustes o
actualizador) cambia el hash de confianza y Rune volverá a pedir Enable.

### Slot `session.header`

- `ctx.AddSlot({ id: "header", at: "session.header", order: 9, render })`.
- En dev-1481 el host coloca el indicador de contexto nativo en `order: 10`; con 9 los anillos
  quedan inmediatamente a su izquierda (verificado en árbol y captura). Orden visual dentro del
  slot: `PROVIDERS` (`openai`, `opencode-go`, `anthropic`, `gemini`, `github-copilot`), mostrando
  solo los que están conectados o tienen estado relevante (los `not-connected`/ausentes se ocultan;
  antes del primer snapshot se mantienen los dos placeholders neutros actuales y si el snapshot no
  tiene ningún proveedor visible se pinta `subs-usage-idle-anchor` con un anillo neutro y
  `aria.noProviders`).
- Cada anillo es un `ui.frame` de 24×24 con `key` propia
  (`subs-usage-openai-anchor`, `subs-usage-go-anchor`, `subs-usage-anthropic-anchor`,
  `subs-usage-gemini-anchor`, `subs-usage-copilot-anchor`) — **la key debe ir en un hijo**, porque
  el host sobrescribe la key del nodo raíz del render y el anclaje del popover fallaría. Dentro:
  - `ui.progressCircle({ appearance: "indicator", size: 18, strokeWidth: 2, track: "surface-4",
    overlay: "surface-press", progress: color, percentage: restante })`.
  - `ui.icon(provider.icon, { size: 10, pin: {...} })` superpuesto en el centro; el mapeo único
    proveedor→icono está en `gui/src/constants.js` (`PROVIDERS` + `iconFor`), usado también por el
    título del popover (se eliminó el ternario duplicado de `popover.js`).
  - Si el proveedor está crítico/limitado, `ui.box` de 6×6 `fill: "status-danger"` con borde
    `bg-base` anclado arriba a la derecha.
  - Si el proveedor está `stale` (último dato bueno tras fallo transitorio), el anillo baja a
    `opacity: 0.65`, se añade un punto de 5×5 `fill: "status-warning"` abajo a la derecha y el
    `aria-label` incluye «(last known data)»/«(últimos datos conocidos)».
- Umbrales (restante): `> 30 %` sano (`status-success`), `≤ 30 %` aviso (`status-warning`),
  `≤ 10 %` o `limited` crítico (`status-danger`). `unavailable`/error/cargando usan `icon-weaker` y
  arco 0 (neutro).
- El porcentaje del anillo de cada proveedor es el **mínimo restante entre sus ventanas**
  (la más restrictiva). El popover muestra todas las ventanas.
- Iconos en `gui/icons/`: `quota-openai.svg` (Blossom oficial monocromo, recortado al símbolo),
  `quota-go.svg` (logo oficial OpenCode 4:5 centrado en 24×24 con dos tonos `fill-opacity`),
  `quota-anthropic.svg`, `quota-gemini.svg` y `quota-copilot.svg` (paths públicos adaptados a
  `currentColor`); todos SVG estáticos sin scripts/href/foreignObject. Nota de marcas y fuentes en
  [PROVIDERS.md](PROVIDERS.md).

### Popovers y hover

- Cinco popovers registrados con `ctx.AddPopover` (uno por `PROVIDERS`: `subs-usage-openai`,
  `subs-usage-go`, `subs-usage-anthropic`, `subs-usage-gemini`, `subs-usage-copilot`), ancho 300,
  render propio por proveedor (el título visible con `iconFor` se dibuja dentro del contenido). Un
  proveedor opcional ausente en el snapshot se muestra como `not-connected` en vez de respuesta
  inválida; en los proveedores base (`openai`/`opencode-go`) la ausencia sigue siendo error de
  respuesta inesperada.
- Al entrar con el puntero en un anillo (`onHover`, `entered: true`) se cancela cualquier cierre
  pendiente y se llama `Popover.Open({ id, anchorKey, triggerKey, side: "bottom", align: "end",
  gap: 6, data: { provider } })`. Al abrir el popover (hover o clic/Enter) también se pide
  `refresh(false, "open")`: el TTL de 60 s y el single-flight del servidor evitan red extra si los
  datos siguen frescos, y los proveedores opt-in conservan su intervalo de 5 min.
- Al salir del anillo se programa `Popover.Close()` con `task.delay(0.25, ...)` (segundos en la API
  `task.delay`). Con el popover abierto, el host monta un scrim `plugin-popover-scrim` de toda la
  ventana por encima de la cabecera: el anillo recibe un `hover/entered: false` espurio en cuanto el
  puntero se mueve aunque siga sobre él. El controlador ignora ese leave del anillo mientras su
  popover está abierto; el cierre lo gobierna el `onHover` de la raíz del popover. Esta raíz incluye
  un puente transparente (`subs-usage-hover-bridge`, 24×30 pt, anclado arriba a la derecha) que
  cubre el anillo y el hueco de 6 pt: al ser descendiente de la raíz, el `onHover` de la raíz sigue
  considerando el puntero dentro sobre el anillo, al cruzar al contenido y al salir; al salir de
  verdad programa el cierre y entrar en el contenido o el puente lo cancela. Sin el puente, el
  bucle scrim → leave → cierre → reapertura hacía parpadear el popover.
- Clic/pulsación (`onPress`) alterna el popover; el ancla es `focusable`, `role: "button"`, con
  `label` accesible descriptivo, `keys: ["Enter", "Escape"]` y `onKey` (Enter alterna, Escape
  cierra). El host también cierra con Escape/scrim.
- Posicionamiento: `side: "bottom"`, `align: "end"`, `gap: 6`; comprobado que queda bajo el anillo
  correspondiente sin tapar el resto de la cabecera. Las constantes de geometría compartidas
  (`ANCHOR_SIZE`, `POPOVER_WIDTH`, `POPOVER_GAP`) viven en `gui/src/constants.js`.
- Fondo: el host dibuja el popover de plugin en un wrapper transparente sin fondo propio. La raíz
  que devuelve `renderPopover` es un `ui.col` de 300 pt con `fill: "surface-1"` (token semántico
  opaco, no hex/CSS), `border: "border-weak"`, `radius: 8` y `shadow: "floating"`; así el texto del
  chat detrás no se transparenta.
- Aparición/ocultación: el contrato 1.21 ofrece `enter`/`exit` (presencia: `fade`, `scale`,
  `blur`, `slide-*`, `spring:<s>`) y `Popover.Open({ transition })`, pero en dev-1481 el host
  abre/cierra el overlay con `tx.instant()` y Rune asienta sin animar los commits no causados por
  input (`tx.unprompted` en ventanas reales); añadir `enter`/`exit` a la raíz no reproduce la
  transición (comprobado en traza: opacidad 1 al montar y desmontaje instantáneo). El controlador
  interpola `popoverProgress` (0..1) en pasos de 16 ms con `smoothstep`: 10 pasos (~160 ms) al
  abrir y 9 (~140 ms) al cerrar, pintando `opacity` y un `offset` vertical de 4 pt en la raíz
  (`POPOVER_ENTER_STEPS`/`POPOVER_EXIT_STEPS`/`POPOVER_SLIDE_OFFSET`). Con
  `view.reducedMotion` el desplazamiento es 0 y queda solo el fade. El cierre controlado por el
  plugin (hover-out, clic/Enter, Escape del ancla) mantiene el overlay abierto hasta terminar los
  pasos de salida y solo entonces llama `Popover.Close()`; un cierre iniciado por el host
  (scrim/Escape del overlay) desmonta de inmediato y el estado/timers se limpian en
  `syncOpenState()`/`dispose()`.
- Contenido:
  - Cabecera con icono centralizado (`iconFor`) + nombre del proveedor.
  - Si `status === "unavailable"`: explicación localizada del motivo; para OpenAI, enlace
    `https://chatgpt.com/settings/usage` con `ui.rich` (`href` + `onLink` → `System.OpenExternal`
    solo si coincide exactamente con esa URL).
  - Si `status === "error"`: motivo localizado en color de peligro.
  - Si `status === "ok"`: una fila por ventana con etiqueta localizada combinada con `scope` si
    existe (`5h`/`Diario`/`Semanal`/`Mensual` o `5h`/`Daily`/`Weekly`/`Monthly`, y
    `Weekly · Fable` o `Monthly · Credit limit`/`Límite de crédito`), `{{percent}}% remaining`/`restante`, barra de 6 pt de pista
    `surface-3` y relleno con el color de severidad, y `Resets in …`/`Se reinicia en …` (o
    `Resets now`). Si `resets.availableCount > 0`, fila `Resets`/`Reinicios` con
    `N available`/`disponibles` y hasta 4 segmentos `Expires in …` (más `+N`).
  - Pie: aviso de `stale` si aplica y `Updated <hora>` formateado con `I18n.Date`/locale.
  - Si el RPC falla pero hay snapshot anterior, se muestra el error en el popover y se conservan los
    anillos (sin romper la cabecera).

### Estado, refresco y reintentos (`gui/src/controller.js`)

- La lógica de estado/timers/popover está extraída en `createController({ Server, Popover, task,
  changed, popoverChanged })`, testeable con mocks y un scheduler falso; `gui/init.js` solo cablea
  servicios, renderers y señales.
- Estado en memoria de la ventana (`snapshot`, `phase`, `errorCode`, `failures`, `focused`,
  `inFlight`, timers, `openProviderId`). `ctx.CreateSignal()` + `view.Memo`: las señales solo
  disparan el redibujado del host; la versión del memo se deriva del estado dibujado
  (`stateMemoKey`/`popoverMemoKey`/`headerMemoKey` en `model.js`), locale, `compact`, `sessionId`
  y minuto actual del popover. Un tick o refresco sin cambio de estado no reconstruye los nodos.
- Al arrancar se llama `Server.RpcAsync("subs-usage", "get", { refresh: false })` en `task.spawn`.
  Si el servidor aún está activando el plugin (`rpc.unavailable`), se reintenta con backoff
  `1, 2, 4, 8, 15, 30 s` (acotado) y se muestra `error.rpcUnavailable` en el popover.
- En éxito se programa el siguiente `get` a los 60 s. El servidor aplica su propio TTL de 60 s, así
  que no se martillea el endpoint. Abrir un popover (hover o clic/Enter) lanza además un
  `get({ refresh: false })` no forzado si no hay otro en curso, para refrescar antes de mostrar si
  el TTL ya caducó.
- Se escucha `ctx.FocusChanged`: al perder foco se cancelan los timers; al recuperarlo se refresca y
  se reanuda el ciclo. También se escucha `Server.Connected` e `I18n.Changed`.
- **Popover y limpieza**: un tick de 30 s (con señal propia `popoverChanged` para no reconstruir el
  memo de cabecera) comprueba `Popover.IsOpen`; si el host cerró el popover por Escape/scrim, limpia
  `openProviderId`, la animación pendiente (`clearHostClosedState`) y detiene el tick sin emitir
  redibujados huérfanos. Al abrir otro proveedor solo se llama `Popover.Close()` si el popover
  abierto conocido sigue siendo el nuestro (no se cierra uno ajeno). `ctx.Disposing` marca
  `disposed`, cancela todos los timers/ticks/animación y cierra solo nuestro popover si sigue
  abierto. `getState()` sincroniza también el estado del host de forma perezosa.
- El título de `AddPopover` se registra con `I18n` (`popover.title`), el popover dibuja su propio
  encabezado con el nombre del proveedor y su icono centralizado; si falta un proveedor opcional en
  un snapshot muestra «sin conexión» y si falta un proveedor base muestra error de respuesta
  inválida.
- `Server.RpcAsync` solo se llama con la GUI conectada a un servidor live (en fixture devuelve «no
  server» y se muestra el error saneado). La GUI no usa `Secrets` ni `/api/credential`; `Http` y
  `Process` solo aparecen en los módulos del actualizador in-app (`gui/src/updates.js`,
  `gui/src/update-flow.js` y `gui/src/update-io.js`), nunca en el controlador de cuota.

### Ajustes y actualizador in-app

- `gui/init.js` obtiene `App`, `Http`, `Process` y `Layout` de forma opcional (si faltan, los anillos
  siguen funcionando). Con `App` y `AddSettingsPage` registra la página `subs-usage-settings`
  («Subs Usage»), con la entrada `subs-usage-settings-updates` («Buscar actualizaciones» /
  «Check for updates»), y con `Layout` registra el comando `settings` («Ajustes de Subs Usage» /
  «Subs Usage Settings») en la paleta que llama a `Layout.OpenSettings("subs-usage-settings")`.
  El render usa
  `view.Memo("subs-usage-settings-page", settingsRev + locale + tema, …)`; `refreshSettings()`
  incrementa `settingsRev` y dispara la señal `changed`.
- `gui/src/updates.js` (sin estado): constante `LOCAL_VERSION = "1.0.0"` (los tests la cruzan con
  `gui/plugin.toml` y `package.json`), URLs fijas de GitHub
  (`raw.githubusercontent.com/javicordero/opencode-subs-usage/main/package.json`,
  `releases/latest/download/opencode-subs-usage.zip`, `.../SHA256SUMS`, página de releases/tag),
  comparación semver de tres partes (una pre-release no cuenta como más nueva) y `checkLatest`, que
  hace un único GET de texto con timeout de 5 s y tope de 4096 bytes. Cualquier fallo se convierte
  en un código neutro (`update.failed`), nunca en un cuerpo de error.
- `gui/src/update-flow.js`: máquina de estados `idle → checking → (uptodate | available) →
  downloading → verifying → ready → installing → done`, con `failed(reason)` en cualquier paso. Las
  fases ocupadas rechazan una segunda acción (`update.busy`). `download()` exige `platform ===
  "linux"`, comprueba las herramientas del sistema (si falta alguna falla con `deps` antes de
  descargar), prepara una carpeta temporal por ejecución, descarga zip y sums (zip ≤ 64 MiB, sums ≤
  4 KiB), verifica SHA-256 contra `SHA256SUMS`, rechaza entradas duplicadas, traversal, rutas
  absolutas, backslashes, symlinks o árbol descomprimido > 256 MiB, extrae a `payload/`, valida que
  `gui/plugin.toml` tenga `id = "opencode-subs-usage"` y la versión detectada, y exige
  `package.json`, `gui/init.js`, `scripts/install.sh`, `src/server.js` y los directorios `src`,
  `gui/src`, `gui/icons`, `gui/locales`. También exige que el plugin esté instalado en la raíz de
  configuración (`<config>/plugins/opencode-subs-usage`, vía opción A) y calcula una ruta de backup
  libre. `install()` vuelve a leer el manifiesto extraído, hace la copia de seguridad con `cp -a`,
  ejecuta el `install.sh` extraído con `--source <stage> --data <configRoot> --force --apply` y, si
  falla, restaura la copia (o informa `restore` conservando la ruta del backup). `cancel()` solo
  está disponible en `ready` y vuelve a `available`.
- `gui/src/update-io.js`: toda la E/S pasa por `Process.RunAsync` con argv/`$1` (nunca interpola
  rutas en el shell). La raíz de configuración se resuelve con `bash` imitando `scripts/install.sh`
  (`${XDG_CONFIG_HOME:-$HOME/.config}/opencode`, solo rutas absolutas); `pluginDir()` añade
  `/plugins/opencode-subs-usage`; los backups van a `<App.PluginDataDir()>/backups/<versión>-<ISO>`
  con sufijos `-2`, `-3`… si ya existen. `restore()` hace `chmod -R u+rwX` antes de `rm -rf` para
  recuperar una carpeta 555/444; la instalación usa el `install.sh` del payload con `--apply`.
- `gui/src/settings.js`: renderiza la fila con `ui.settingsRow`/`ui.settingsList` y botones
  `Check`, `Download`, `Install`, `Cancel`, `Release notes` según la fase (textos en ambos locales,
  motivo de fallo traducido o `unknown`). En fases ocupadas muestra un botón deshabilitado con
  `loading`; en `ready`/`done`/`failed` usa `role: "alert"`. Cada acción se lanza con `task.spawn`
  (el estado se actualiza y `refreshSettings()` redibuja); nada se ejecuta al renderizar. En
  plataformas distintas de Linux no se ofrece descarga: se muestra el texto de plataforma y el
  botón de notas. `openUpdateUrl` solo llama a `System.OpenExternal` para URLs que empiezan por
  `https://github.com/javicordero/opencode-subs-usage/releases/`.

### Internacionalización

- Catálogos `gui/locales/en.json` y `gui/locales/es.json`: mismas claves en el mismo orden,
  placeholders idénticos, sin valores vacíos (lo comprueba `test/i18n.test.js`).
- La detección de idioma la hace el host con `I18n.Locale()`/`I18n.T`; si falta la traducción cae a
  `locales/en.json` y finalmente a la clave. `En`/`Es` son paritarios; el formato de números,
  fechas y plurales (`popover.resetsAvailable.one/other`) usa `I18n.Number`, `I18n.Date` y
  plurales del host, con fallback a `Intl` en los tests.

## Scripts y empaquetado

- `scripts/install.sh`: copia el payload de runtime a
  `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/opencode-subs-usage` o a
  `<--data DIR>/plugins/<id>`. **Dry-run por defecto**; `--apply` para escribir; `--force` actualiza
  in-place y limpia ficheros obsoletos solo dentro de la carpeta del plugin. El actualizador in-app
  reutiliza este script desde el payload extraído con `--source <stage> --data <configRoot> --force
  --apply`.
- `scripts/pack.py`: zip determinista con el set de runtime, `--fixed-name` escribe también
  `opencode-subs-usage.zip` y `SHA256SUMS`; esos dos assets fijos son los que descarga y verifica el
  actualizador in-app.
- `scripts/validate.sh`: smoke headless aislado con `--plugin-dir` sobre sesión fixture.

## Decisiones y alternativas descartadas

- **Paquete único con `./gui-experimental`** en vez de dos plugins separados: probado de extremo a
  extremo en dev-1481; el servidor resuelve credenciales y el GUI se sirve automáticamente como
  Package. Un plugin nativo puro en `~/.local/share/rune-opencode/plugins` no tendría RPC servidor.
- **RPC propio en vez de `/api/experimental/usage/limits`**: el endpoint experimental solo cubre
  Go/Console y no OpenAI; con el plugin de servidor podemos usar `ctx.integration` directamente,
  cachear, controlar timeouts y sanear el DTO. El endpoint de Go se llamó en real y devolvió 200.
- **No leer SQLite ni `/api/credential` desde el plugin**: evita secretos en el renderer y
  bloqueos/escrituras; `ctx.integration.connection.resolve` es la vía oficial del host (puede
  refrescar OAuth según su política, por eso se cachea 60 s y no se llama en bucle).
- **Proveedores nuevos opt-in**: la detección de conexiones activas es offline (`active()` sin
  `resolve()` ni red); las consultas de uso a Anthropic/Gemini/Copilot requieren flags explícitos
  en el entorno del servidor, caché de 5 min por proveedor (invalidada al cambiar la conexión) y
  backoff de 429/Retry-After acotado a 5–60 min. La GUI no usa `secrets`, oculta los proveedores no
  conectados y limita `network`/`process` al actualizador in-app manual.
- **Sin JSX/React ni build**: Psychoscript usa `require("@opencode/ui")` y nodos declarativos; no
  hay `dist/gui-experimental.cjs` ni Vite. `dist/` está ignorado salvo que se ejecute `pack.py`.