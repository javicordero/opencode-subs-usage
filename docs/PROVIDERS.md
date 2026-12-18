# Proveedores adicionales: Claude, Gemini y GitHub Copilot

Subs Usage detecta automáticamente las conexiones activas de OpenCode para OpenAI, OpenCode Go,
Claude/Anthropic, Gemini/Google y GitHub Copilot. La cabecera muestra **solo los proveedores
conectados o con estado relevante**: los que el servidor devuelve como `not-connected` se ocultan.
Si no hay ninguno conectado, se dibuja un anillo neutro discreto con `aria.noProviders`.

## Resumen

| ID | Label | Conexiones activas candidatas (`active()`) | Flag opt-in de red | Ventanas |
| --- | --- | --- | --- | --- |
| `openai` | OpenAI | `openai`, `codex`, `chatgpt` | (existente; `OPENCODE_SUBS_USAGE_CODEX_CLI=1` para fallback CLI) | 5h / Weekly; Monthly real de 30 d o Monthly · Credit limit (spend_control) |
| `opencode-go` | OpenCode Go | `opencode`, `opencode-go` | (siempre que esté conectado) | 5h / Weekly / Monthly (reales) |
| `anthropic` | Claude | `anthropic`, `claude`, `claude-agent` | `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` | 5h / Weekly / Weekly · modelo (Fable, Opus, Sonnet…) / Monthly · Usage credits |
| `gemini` | Gemini | `google-ai-plan`, `google-gemini-cli`, `google`, `gemini` | `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` | Daily · Pro / Flash / Flash Lite (o modelId); AI Ultra: sin uso público |
| `github-copilot` | GitHub Copilot | `github-copilot`, `copilot` | `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` | Monthly (AI credits/premium) / Monthly · Chat (Free) |

Inspección de la build local **OpenCode Dev `0.0.0-dev-1481`**: en las cadenas del binario
`opencode-cli` aparecen las integraciones nativas `openai`, `opencode`, `google-ai-plan`
(«Sign in with Google (AI Ultra)», scope `generative-language.peruserquota`) y `github-copilot`,
además del proveedor `claude-agent`/harness de Claude Code. Los candidatos `anthropic`/`claude`,
`google-gemini-cli`/`google`/`gemini` y `copilot` se aceptan para builds/plugins que registren esos
IDs (por ejemplo el plugin `opencode-gemini-auth`). No se consultó el perfil real ni se listaron
credenciales reales; los tests cubren las listas de candidatos con integraciones simuladas.

## Detección offline (por defecto)

La detección ocurre **solo en el servidor** y usa únicamente
`ctx.integration.connection.active(id)`:

- Se prueban los IDs candidatos en orden y se acepta la primera conexión `type: "credential"` (las
  conexiones `env` y las entradas sin tipo válido se filtran).
- Con el opt-in apagado **no se llama a `resolve()` ni a red**. Si hay una conexión OAuth activa,
  el proveedor devuelve `status: "unavailable"` con motivo
  `anthropic-usage-opt-in-off` / `gemini-usage-opt-in-off` / `copilot-usage-opt-in-off`; la GUI
  mantiene el anillo neutro visible y el popover explica qué flag activar. Excepción: una conexión
  activa `google-ai-plan` (Google AI Ultra) devuelve siempre `gemini-ai-plan-usage-unavailable`,
  incluso con el flag apagado y antes de clasificar `method`, sin `resolve()` ni red.
- Las conexiones `env` o sin `type: "credential"` válido se filtran en `resolveActiveConnection()`
  y el resultado es `not-connected` (la GUI oculta el proveedor). Si una conexión válida expone
  `method: "key"`/`"api"`, se devuelve `<prefix>-api-key-unsupported` sin `resolve()` ni red.
- Si no hay conexión activa, se devuelve `not-connected` y la GUI oculta el proveedor.
- Con el opt-in activo, si `active()` no expone `method` (caso habitual de OAuth), se llama a
  `resolve()` para obtener la credencial y después se rechazan `key`/`api`/`external`/tipos no
  válidos sin red. Ese `resolve()` es el único punto en el que el host puede refrescar el OAuth
  (política de OpenCode), por eso el resultado remoto se cachea por proveedor al menos **5 minutos**
  y el refresco ciego de 60 s no repite la petición. En cada refresco se revalida la identidad de la
  conexión activa con `active()` (barato, sin `resolve()`): si cambia, se limpian la caché bruta,
  `lastGood` y el backoff del proveedor para no mostrar datos de la cuenta anterior.

## Flags opt-in

Deben definirse en el entorno del **proceso servidor/sidecar** (no en `opencode.json`, no en la
GUI) antes de arrancarlo; el valor debe ser exactamente `1`. Están apagados por defecto:

```bash
export OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1
export OPENCODE_SUBS_USAGE_GEMINI_USAGE=1
export OPENCODE_SUBS_USAGE_COPILOT_USAGE=1
```

Para el fallback Codex CLI de OpenAI, `OPENCODE_SUBS_USAGE_CODEX_CLI=1` es la variable primaria
y `OPENCODE_SUBS_QUOTA_CODEX_CLI` el alias deprecado (si ambos están definidos gana la nueva).
Los flags de Anthropic, Gemini y Copilot no tienen alias antiguos.

La GUI sigue declarando solo `server-write` en `gui/plugin.toml`: toda la red y las credenciales
viven en el servidor.

## Caché, backoff y errores

- El snapshot general mantiene su TTL de 60 s y single-flight, pero los proveedores opt-in tienen
  además una caché propia de **5 minutos** (`OPT_IN_USAGE_MIN_INTERVAL_MS`). `refresh: true` salta
  la caché normal, aunque un backoff activo por 429 sigue bloqueando la llamada.
- **429**: se registra `Retry-After` si viene en la respuesta (segundos o fecha HTTP, acotado a 24 h
  en `http.js`), y el proveedor espera un backoff acotado al rango **5–60 min**
  (`RATE_LIMIT_MIN_BACKOFF_MS` / `RATE_LIMIT_MAX_BACKOFF_MS`): si `Retry-After` cae dentro del
  rango se usa, y si pide más de 60 min se capea a 60 min; si pide menos de 5 min se eleva a 5.
  Mientras tanto devuelve `*-rate-limited` sin red; si había último dato bueno, el servicio lo
  conserva con `stale: true`.
- **Red/timeout/5xx/408/425**: transitorios (`TRANSIENT_REASONS`); conservan el último bueno como
  `stale`.
- **401/403, petición rechazada, respuesta inválida o sin datos**: limpian el último bueno y se
  muestran como error/estado honesto.
- `http.js` admite ahora `POST` JSON además de `GET`, mantiene el tope de 256 KB durante la lectura
  y no devuelve ni registra cuerpos de error (solo `errorType` corto, incluido `error.status` de
  Google para detectar `UNSUPPORTED_CLIENT`). `Service` nunca registra tokens, emails, IDs ni
  cabeceras.

## Claude / Anthropic (`anthropic`)

- **Endpoint** (solo con `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` y credencial OAuth activa):
  `GET https://api.anthropic.com/api/oauth/usage` con `Authorization: Bearer <access>`,
  `anthropic-beta: oauth-2025-04-20` y `User-Agent: claude-code/2.1.0`. Es un endpoint OAuth no
  documentado de Anthropic; puede devolver **429 agresivos** según el `User-Agent` y la frecuencia,
  por eso el backoff y la caché de 5 min son obligatorios.
- **Formato**: el endpoint devuelve `five_hour`, `seven_day`, legacy `seven_day_sonnet`/
  `seven_day_opus` (pueden ser `null`), `extra_usage` (usage credits con límite de gasto mensual:
  `is_enabled`, `utilization`, `monthly_limit`, `used_credits`) y `limits[]` moderno con
  `kind: "session" | "weekly_all" | "weekly_scoped"`, `percent`, `resets_at`,
  `scope.model.display_name`, `is_active`, `severity`. `percent`/`utilization` son **% usado**
  0..100; se convierte a restante (`100 - used`) clampeado y `resets_at` se normaliza a ISO UTC.
  El parser lee primero `limits[]` (`session`→`fiveHour`, `weekly_all`→`weekly`,
  `weekly_scoped`→`weekly` con `scope` del modelo; **no** filtra por `is_active`), y usa
  `five_hour`/`seven_day` y `seven_day_sonnet`/`seven_day_opus` como fallback, deduplicando
  `weekly` scoped por modelo y prefiriendo `limits[]`. Acepta payloads solo con `limits[]`,
  Ultra sin `five_hour` y Enterprise sin `seven_day`. `extra_usage` solo se expone si
  `is_enabled === true` y hay `utilization` 0–100 o `used_credits/monthly_limit` válido, como
  `monthly` con scope `usage_credits`; si `monthly_limit` es `null`/no hay ratio se omite.
  `limited` se marca por ventana cuando lo usado es `>= 100`.
- **Credenciales**: solo la conexión activa de OpenCode (`anthropic`/`claude`/`claude-agent`). Con
  API key o `env` no se llama a red. **No** se leen `~/.claude/.credentials.json` ni el Keychain de
  macOS en esta versión; no se escribe ni refresca ningún fichero de Claude Code.
- Motivos: `anthropic-usage-opt-in-off`, `anthropic-api-key-unsupported`,
  `anthropic-usage-unavailable`, `anthropic-unauthorized`, `anthropic-rate-limited`,
  `anthropic-timeout`, `anthropic-network`, `anthropic-http-error`, `anthropic-invalid-response`,
  `anthropic-no-data`, `anthropic-request-rejected`.

## Gemini / Google (`gemini`)

- **Endpoint** (solo con `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` y OAuth activo):
  1. `POST https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist` con
     `{ metadata: { ideType: "GEMINI_CLI", pluginType: "GEMINI" } }`.
  2. `POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota` con
     `{ project }` si `loadCodeAssist` devolvió `cloudaicompanionProject`, o `{}` si no.
  Ambos con `Authorization: Bearer <access>`, `Content-Type: application/json` y
  `User-Agent: opencode-subs-usage/1.0.0`.
- **Formato y ventana**: `retrieveUserQuota` devuelve `buckets` con `modelId`,
  `tokenType`, `remainingFraction` (0..1), `resetTime` y `remainingAmount` opcional. Se ignoran los
  buckets sin `modelId` o con fracción inválida. Como Gemini CLI, se agrupan por tier de calidad
  (`Pro`, `Flash`, `Flash Lite`, o el `modelId` saneado si no se reconoce) tomando el **peor bucket
  de cada tier** (menor `remainingFraction`) y se expone una fila `daily` por tier con su `scope`
  y `resetTime` propios (label combinado `Daily · Pro`, `Diario · Flash Lite`, etc.); no se
  promedian modelos. Si no hay filas válidas se devuelve `gemini-no-data`; un JSON inválido
  devuelve `gemini-invalid-response`.
- **Elegibilidad**: el flujo Code Assist es para cuentas **Gemini Code Assist Standard/Enterprise**.
  Google retiró las cuentas consumer de Gemini CLI/Code Assist (individual, AI Pro y AI Ultra) el
  2026-06-18; la forma en vivo puede ser `loadCodeAssist` 200 sin `currentTier` con
  `ineligibleTiers[].reasonCode = "UNSUPPORTED_CLIENT"` y luego `retrieveUserQuota` 403
  `SUBSCRIPTION_REQUIRED`: el parser detecta esa señal y responde `gemini-not-eligible`. También
  acepta `cloudaicompanionProject` como string o `{ id }`. La integración nativa `google-ai-plan`
  (Google AI Ultra, piloto de agentes de terceros iniciado en dic-2026) es **otro producto**: usa
  una asignación mensual compartida y no tiene endpoint público de uso; el plugin la detecta sin
  `resolve()` ni red y devuelve `unavailable/gemini-ai-plan-usage-unavailable` (no llama a Code
  Assist). La forma real de las respuestas Code Assist no se ha verificado en vivo en esta ronda
  (solo fixtures sintéticos).
- **Credenciales**: solo conexión activa (`google-ai-plan`, `google-gemini-cli`, `google`, `gemini`).
  API keys/`env` no llaman a red; no se lee `~/.gemini/oauth_creds.json` ni se refresca el token en
  disco (el `resolve()` del host es la única vía y solo con opt-in).
- Motivos: `gemini-usage-opt-in-off`, `gemini-api-key-unsupported`, `gemini-usage-unavailable`,
  `gemini-ai-plan-usage-unavailable`, `gemini-not-eligible`, `gemini-unauthorized`,
  `gemini-rate-limited`, `gemini-timeout`, `gemini-network`, `gemini-http-error`,
  `gemini-invalid-response`, `gemini-no-data`, `gemini-request-rejected`.

## GitHub Copilot (`github-copilot`)

- **Endpoint** (solo con `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` y OAuth activo):
  `GET https://api.github.com/copilot_internal/user` con `Authorization: token <access>` y
  cabeceras de cliente Copilot (`Editor-Version: vscode/1.96.2`,
  `Editor-Plugin-Version: copilot-chat/0.26.7`, `User-Agent: GitHubCopilotChat/0.26.7`,
  `X-Github-Api-Version: 2025-04-01`). Es una **API interna no documentada** de GitHub; puede
  cambiar sin aviso. No se soportan hosts GitHub Enterprise (`*.ghe.com`) en esta versión.
- **Formato**: `quota_snapshots`/`quotaSnapshots` con `premium_models`/`premiumModels`
  preferido y `premium_interactions`/`premiumInteractions` como siguiente; `chat` solo se usa como
  fallback si no hay premium válido y se etiqueta con `scope: "chat"`; `completions` no se muestra
  por separado. Cada snapshot trae `entitlement`, `remaining`/`quota_remaining`,
  `percent_remaining`/`percentRemaining` (0..100 restante), `unlimited`, `credits_used`,
  `has_quota`, `overage_permitted`… El periodo real es **mensual** (AI credits/premium requests,
  reset el 1.er día del mes UTC): se expone como `monthly` (`Monthly`/`Mensual`). El porcentaje se
  toma de `percent_remaining` o se deriva de `remaining/entitlement`; overage `remaining < 0` se
  clampa. Reset: primero `reset_date`/`reset_at`/`resets_at`/`resetAt` de la fila y luego raíz
  `quota_reset_date_utc`/`quota_reset_date`/`quotaResetDate`.
  - `unlimited: true` con `credits_used` numérico (Business/Enterprise) → `unavailable` con motivo
    `copilot-unlimited-credits` (créditos compartidos sin porcentaje por usuario; no se inventa %).
  - `token_based_billing` sin cifras usables → `unavailable/copilot-plan-only`.
  - `copilot-no-data` solo si de verdad no hay nada (JSON vacío/sin snapshots); JSON inválido →
    `copilot-invalid-response`.
- **Credenciales**: solo conexión activa (`github-copilot`, `copilot`); API keys/`env` no llaman a
  red; no se lee `~/.config/github-copilot` ni se escribe nada.
- Motivos: `copilot-usage-opt-in-off`, `copilot-api-key-unsupported`, `copilot-usage-unavailable`,
  `copilot-unlimited-credits`, `copilot-plan-only`, `copilot-unauthorized`,
  `copilot-rate-limited`, `copilot-timeout`, `copilot-network`, `copilot-http-error`,
  `copilot-invalid-response`, `copilot-no-data`, `copilot-request-rejected`.

## Marcas e iconos

Los iconos de la cabecera y del título del popover se centralizan en `gui/src/constants.js`
(`PROVIDERS` + `iconFor`). Todos son SVG estáticos monocromos con `currentColor`, sin scripts,
`href`, `foreignObject` ni colores hardcodeados:

- **OpenAI**: símbolo oficial **Blossom** (versión 2025) adaptado a `currentColor` en un
  `viewBox="0 0 24 24"`. Se recortó el espacio de respeto del artwork para que el símbolo ocupe el
  icono y siga siendo legible a 10 px dentro del anillo; fuente: símbolo público de OpenAI Blossom
  2025 (Wikimedia Commons / OpenAI brand kit). OpenAI, ChatGPT y el Blossom son marcas de OpenAI;
  se usan solo para identificar el servicio.
- **OpenCode**: logo oficial de OpenCode en proporción 4:5 (240×300) centrado en 24×24
  (`translate(2.4 0) scale(0.08)`), en dos tonos con `fill-opacity="0.28"` para el cuadrado
  interior; fuente: assets oficiales de OpenCode. OpenCode es marca de su titular; se usa solo para
  identificar el servicio.
- **Anthropic/Claude, Gemini y GitHub Copilot**: paths públicos de Simple Icons adaptados a
  `currentColor`; las marcas pertenecen a sus titulares y se usan solo para identificar el
  servicio.

## Trust y verificación

Cualquier cambio en `gui/*` (incluidos los iconos, el mapeo centralizado, los nuevos popovers y los
catálogos i18n) cambia el SHA-256 que Rune usa para el consentimiento: **Rune volverá a pedir
«Enable plugin "Subs Usage"?»** tras actualizar. No se pide ninguna capability adicional
(`server-write` sigue siendo la única). Los tests automáticos cubren detección offline, opt-in,
caché de 5 min, 429/Retry-After/stale, saneado del DTO y render; la verificación E2E completa de los
endpoints nuevos frente a los proveedores reales queda pendiente de una cuenta autorizada.
