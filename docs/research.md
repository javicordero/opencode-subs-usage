# Análisis de plugins de referencia y hallazgos del host

Fecha del análisis: 2026-12-17. Se revisaron los repositorios públicos de plugins de cuota/uso para
OpenCode (todos con licencia **MIT**) para decidir arquitectura, fuentes de credenciales, endpoints,
RPC, UI y compatibilidad. La implementación de `opencode-subs-usage` es propia: no se copió código
propietario ni se reutilizaron sus dependencias.

Repos y commits inspeccionados:

| Repo | Commit | Versión analizada | Licencia |
| --- | --- | --- | --- |
| `slkiser/opencode-quota` | `7bf6d07ed6a885ebd24568ea4cc9672f7d409656` | 6.4.1 | MIT |
| `PVLPM/opencode-quota-gui` | `74e8fcfd7e478aa0ff705896d3ccc78d1e133494` | 1.4.0 | MIT |
| `wyattdave/opencode-subscription-credits-panel` | `35e4d90dc3750d235bf8d6911f893e0ee11a9d52` | 0.3.0 | MIT |
| `pfoundation/oc2Usage` | `ac2d65d4b655e1f22cbdc792889d6973fbc5fe68` | 26.9.1 (npm 26.12.0) | MIT |
| `sthsmall/opencode-usage-desktop` | `44fef1dd60cbcc328004460c14d27cc507570c4f` | 0.1.2 | MIT |
| `Jerit3787/opencode-go-usage` | `99e7829686f844ae7d0c885393491a967b153aa7` | 0.1.4 | MIT |
| `anak1n-twelf/opencode-go-force` | `b49149cba2e1ee05d875fdfc3adf6165fd317472` | 0.3.0 | MIT |

## Resumen comparativo

| Repo | Arquitectura / GUI | Credenciales | OpenAI | OpenCode Go | RPC / caché | Aportación principal |
| --- | --- | --- | --- | --- | --- | --- |
| `opencode-quota-gui` | Servidor + GUI Electron `gui-experimental.cjs` con Solid/Vite; no Psychoscript | `ctx.integration` (`active`/`resolve`) | `wham/usage` para OAuth legacy; token-sharing y API key no consultan | Console `/api/go/status` + fallback `/zen/go/v1/usage` | `DashboardRpc` + `watch`/eventos; caché 60 s, single-flight, stale | **Referencia de anillos + popover en `session.header`** (`order: 9`) |
| `@slkiser/opencode-quota` | Servidor + GUI Electron; TUI/Web/CLI además | `ctx.integration`; SQLite solo lectura en CLI | `wham/usage` + Codex CLI opcional solo lectura | Console + fallback API key | `QuotaRpc` + evento `changed`; store con locks/backoff/persistencia | Madurez, seguridad/redacción, resets/credits, Codex CLI |
| `oc2Usage` | Servidor + GUI Electron (ComposerPill con `rows` + diálogo `/limits`) + TUI | `ctx.integration` | `wham/usage`; API key = PAYG sin petición | `/zen/go/v1/usage` (sin Console) | RPC `ocUsage.get` + evento `updated`; gate global 3 min | Simplicidad, RPC+evento, fallback sidecar |
| `subscription-credits-panel` | Servidor + GUI Electron (`Panel`, sin header rings) | SQLite directo + `~/.codex/auth.json` (lee y **escribe**/refresca) | `wham/usage` o Codex CLI | `/zen/go/v1/usage` | RPC `Credits` sin eventos; poll 90 s | Lección negativa: no escribir credenciales ajenas |
| `opencode-usage-desktop` | Servidor + GUI Electron (panel/Settings, sin header rings); puerto Rune nativo `rune/plugin.toml` `contract = "1.5"` (id `usage-sidebar`, 0.3.2) | Servidor: `ctx.integration` (`active`/`resolve`) para Go; la GUI no lee credenciales | No | `/api/experimental/usage/limits` (experimental) y `readUsage` propio contra `/zen/go/v1/usage` | RPC propio `UsageRpc` (`opencode-usage-desktop.usage.get`) con poll 60 s; Rune reintenta ese RPC (`rpc.unavailable` 1→30 s) | Único con Rune, RPC propio y reintentos; snapshot mínimo |
| `opencode-go-usage` | Manifest Psychoscript `gui/plugin.toml` (contract 1.15) + `gui/init.js` | **Renderer** lee `/api/credential` (incluye secretos) y hace `Http.FetchAsync` | No | `/api/experimental/usage/limits` o `/zen/go/v1/usage` | Sin RPC; caché 45/60 s y stale | Ejemplo de manifest Psychoscript y panel; **descartado** por exponer secretos al renderer |
| `opencode-go-force` | GUI Electron (`Slot session.header` con SVG/HTML y `popover="auto"`) | No accede a credenciales de integración: delega en `/api/experimental/usage/limits`; API key opcional de Console cifrada con `safeStorage` solo para export CSV | No | `/api/experimental/usage/limits` (experimental) | Sin RPC propio; store compartido bajo demanda: 120 s header/sidebar y 30 s panel | Anillos compactos y alerta en header |

## 1. `PVLPM/opencode-quota-gui`

- **Estructura**: `src/plugin.ts` (servidor `Plugin.define` con `@opencode/plugin`), `src/gui/`
  (lógica compartida), `src/native/` (GUI Electron con SOLID + `@opencode/plugin/gui/vite`,
  `dist/gui-experimental.cjs`), `src/contracts/`, `src/providers/`. Muy grande (~1.481 ficheros);
  incluye panel dashboard, analytics, historial SQLite, precios y un servidor loopback HTTP/SSE
  deprecado.
- **Credenciales**: `bindCredentialSource(createIntegrationCredentialSource(ctx.integration))` en
  servidor; `connection.active` + `connection.resolve` (comentario explícito: OpenCode puede
  refrescar el token). Lector SQLite solo para el CLI, no en el plugin servidor. Eventos
  `credential.updated`/`switched`/`session.model.selected` invalidan caché.
- **OpenAI**: integraciones `openai`/`codex`/`chatgpt`; decodifica JWT sin verificar para
  `chatgpt_account_id`; `chatgpt-token-sharing` y API key se marcan no consultables; OAuth legacy
  llama a `GET https://chatgpt.com/backend-api/wham/usage` con `Authorization` +
  `ChatGPT-Account-Id`; parsea `primary_window`/`secondary_window` (18000/604800/2592000/2628000),
  `used_percent`/`remaining_percent`, `reset_at`/`reset_after_seconds`,
  `spend_control.individual_limit`, `credits`, `rate_limit_reset_credits.available_count`; detalle
  opcional `wham/rate-limit-reset-credits`; descarta ventanas conflictivas; Resets bancarios con
  `availableCount` como autoridad y expiraciones como complemento.
- **OpenCode Go**: OAuth de Console `opencode` primero (`GET <consoleBase>/api/go/status` con
  `x-org-id`, metros `fiveHour`/`week`/`month` en micro-céntimos) y fallback a key
  `opencode-go`/`opencode` o `OPENCODE_API_KEY` contra
  `GET https://opencode.ai/zen/go/v1/usage`; `rate-limited` → 100 % usado; 403 `EntitlementError`
  → no suscrito; dedupe de alias y caché de `notSubscribed`.
- **RPC/UI**: `DashboardRpc` con métodos `quota`, `watch`, `invalidated`, etc.; `SnapshotService`
  cachea 60 s, single-flight, viewers por scope; DTO `QuotaSnapshot` con `ProviderCard`,
  `QuotaCardRow`, `percentRemaining`, `bankedResets`, `primaryQuotaWindows`; validado por guards.
  El Slot nativo `session.header` usa `order: 9` (comentario: el contexto del host ocupa 10), SVG
  de 28×28 con hasta 3 anillos concéntricos por tarjeta, logo dentro y chip `+N`; popover combinado
  con hover/focus, cierre 120 ms, Escape, Portal fijo `placePopover` bottom-start, barra de dos
  segmentos y fila `Resets` con `resetSegments`.
- **Compatibilidad**: peer `@opencode/plugin >=2.0.16 <2.5.0`; guardas de versión para GUI nativa
  (2.2.1+) y cabecera de menú (2.4.0). Depende del bundle `.cjs` que **Rune dev-1481 ya no ejecuta**.
- **Ventajas**: la mejor referencia visual y de modelo de datos; manejo de cuentas múltiples, stale,
  errores de credenciales, resets y teclado/foco/viewport.
- **Inconvenientes**: enorme complejidad; rango de versión estrecho; shim propio de `@opencode/ui`
  duplicado; dashboard web/SSE innecesario aquí.
- **Tomado**: `order: 9` frente al contexto 10; anillos con icono y colores de severidad; cierre
  diferido del hover cancelado al entrar el popover; filas etiqueta/porcentaje/barra/`Resets in`;
  `Resets`/`N available` con segmentos; DTO sin secretos; caché/single-flight/stale.
- **Descartado**: Solid/Vite/`.cjs`, 3 anillos concéntricos (aquí un anillo por proveedor con la
  ventana más restrictiva), dashboard/analytics/SQLite/SSE, cuentas múltiples, ~3k líneas de UI.

## 2. `slkiser/opencode-quota`

- **Estructura**: servidor `Plugin.define` + RPC `slkiser.opencode-quota` (`snapshot`, `refresh`,
  `notices`, `settings`…), GUI Electron con panel/status strip/píldoras, TUI y CLI; store propio
  con locks multiproceso, backoff 1→15 min, persistencia y dedupe de proveedores.
- **Credenciales**: `ctx.integration` en servidor; SQLite solo lectura en CLI. OpenAI con Codex CLI
  opcional (`$CODEX_HOME/auth.json`/`~/.codex/auth.json`) solo lectura y **solo si coincide la
  cuenta**; nunca refresca el fichero de Codex. Go igual que `opencode-quota-gui` (Console +
  fallback API key). HTTP con timeout, límite de bytes, redirecciones seguras y redacción de
  secretos (`secrets: [token, accountId]`).
- **UI/RPC**: no tiene anillos en `session.header`; usa `Panel`, `Slot window.bottom`,
  `TitlebarItem`, `ComposerPill`, `SettingsPage`, `Command` y ventana de diálogo. Publica reportes
  como mensajes de usuario marcados y filtrados por hooks (patrón invasivo).
- **Compatibilidad**: `@opencode/plugin >=2.0.28`, Desktop 2.2.0+, TUI/Web/CLI; `addSafely` para
  registros opcionales; no es Rune Psychoscript.
- **Ventajas**: madurez, redacción/errores, Codex CLI, resets/credits, settings exportables,
  store robusto.
- **Inconvenientes**: GUI pesada y sin rings en cabecera; contamina el flujo del modelo si se usan
  sus comandos; mucho código.
- **Tomado**: idea de Codex CLI solo lectura, pero **opt-in y apagado por defecto**
  (`OPENCODE_SUBS_USAGE_CODEX_CLI=1`); si se activa con token-sharing/API key puede mezclar la
  cuenta del `auth.json` de Codex CLI con la sesión activa (riesgo documentado en
  `docs/SECURITY.md`), motivos/errores
  saneados, timeout/tope de respuesta, `resets` con `available_count` autoridad, redirección no
  seguida.
- **Descartado**: TUI/Web/CLI, hooks de mensajes, `Panel`, store en disco, locks, precios.

## 3. `pfoundation/oc2Usage`

- **Estructura**: servidor + GUI Electron (ComposerPill con `rows` nativo y diálogo `/limits`);
  RPC `ocUsage.get({refresh?})` con evento `updated`; `gate` global con `MIN_FETCH_INTERVAL_MS =
  180_000`, single-flight y `mergeProvider` para conservar último bueno; TUI con slot footer.
- **Credenciales**: solo `ctx.integration`; no SQLite ni auth.json. OpenAI `wham/usage` con parser
  más laxo (`rate_limit`, `used_percent`/`utilization`/`percent`, duración estándar o fallback por
  posición; sin credits/resets/spend). Detecta JWT/API keys especiales; API key = PAYG sin
  petición. Go `opencode-go` con fallback `opencode`, `/zen/go/v1/usage` sin Console ni orgID.
- **UI/RPC**: sin anillos; usa `ComposerPill` con `label/tone/rows`, `Command` + diálogo nativo;
  refresco por evento de fin de turno, sin polling continuo; fallback al sidecar si la sesión está
  en servidor remoto.
- **Compatibilidad**: `@opencode/plugin ^2.5.1`, Desktop 2.5+; sin guardas; snapshot más laxo.
- **Ventajas**: compacto, legible, RPC + evento + gate simples, buen fallback de servidor.
- **Inconvenientes**: sin header rings ni resets/credits; `percent` ambiguo (usado); caché 3 min
  demasiado lenta para cabecera viva; parser OpenAI menos estricto.
- **Tomado**: `Rpc.define` + handler puro, `get({refresh?})`, retención de último bueno, gate
  temporal (aquí TTL 60 s por servicio), idea de que la GUI no hable con providers.
- **Descartado**: `ComposerPill`/diálogo/TUI, fallback sidecar (la GUI usa el servidor activo),
  caché 3 min, parser por posición sin validar duración (se usa fallback solo si falta duración).

## 4. `wyattdave/opencode-subscription-credits-panel`

- **Estructura**: `index.mjs` + `rpc.mjs` + `providers.mjs` + `.cjs` Solid. Sin ring de cabecera.
- **Credenciales**: lee SQLite directamente y `~/.codex/auth.json`, y **escribe/refresca** el
  `auth.json` de Codex CLI; expone `Snapshot` con providers/windows sin tokens (pero gestiona
  secretos fuera del host).
- **Endpoints**: `wham/usage` y `/zen/go/v1/usage`; sin credits/resets.
- **Compatibilidad**: fija `@opencode/plugin 2.2.1`; build Vite/Solid.
- **Ventajas**: RPC mínimo claro; soporte Codex CLI.
- **Inconvenientes**: saltarse `ctx.integration` y escribir un fichero de otra herramienta es
  arriesgado y no portable; no usable en Rune dev-1481.
- **Tomado**: ninguno de código; confirma la decisión de **no** escribir/refrescar `auth.json` y de
  usar `ctx.integration`.

## 5. `sthsmall/opencode-usage-desktop` (v0.1.2)

- **Estructura**: `package.json` 0.1.2, `type: "module"`, exports `"."` → `dist/index.js` y
  `"./gui-experimental"` → `dist/gui-experimental.cjs` (no exporta `./rpc`). Servidor `src/index.ts`
  compilado con `tsc` a `dist/index.js` + `dist/rpc.js`; GUI Electron con Solid/Vite (panel lateral,
  Settings, diálogo de stats, sin anillos de cabecera). Puerto **Rune nativo** separado
  (`rune/plugin.toml`, id `usage-sidebar`, version 0.3.2, `contract = "1.5"`, `rune/init.js`).
- **Credenciales**: la **GUI no lee credenciales**; el **servidor** `readUsage(ctx, id)` recorre
  `["opencode-go", "opencode"]`, usa `connection.active(id)` + `connection.resolve(connection)`
  para leer la credencial Go y llamar a `GET https://opencode.ai/zen/go/v1/usage` con
  `Authorization: Bearer` + `x-opencode-org-id` si existe `metadata.orgID` (timeout 15 s).
  Normaliza `UsageMeter` y no expone token en el snapshot. La GUI obtiene budgets de Console vía
  `location.usage.limits(...)` / `/api/experimental/usage/limits` (endpoint experimental, no
  “estable”).
- **RPC/arquitectura**: el servidor `Plugin.define` registra **`UsageRpc` propio**
  (`id` `opencode-usage-desktop.usage`, método `get`) con `ctx.rpc.register`; devuelve
  `{available, source, workspace, rolling, weekly, monthly, fetchedAt}`. No hay eventos: la GUI
  hace polling 60 s y prueba el RPC de la sesión con fallback al `ctx.client` sidecar. El puerto
  Rune llama a `/api/rpc/opencode-usage-desktop.usage/get` con reintentos propios
  `rpc.unavailable` de 1 s→30 s.
- **UI**: panel `usage` + Settings + diálogo de stats; **no** hay `Slot session.header` ni
  anillos. Rune registra `AddCommand`, `AddPanel` y `AddDialog`.
- **Compatibilidad**: `@opencode/plugin ^2.2.5`, Desktop 2.2.x; Rune `contract = "1.5"` (el
  `0.3.2` es la versión del manifest Rune, distinta de la 0.1.2 de `package.json`). No soporta
  OpenAI.
- **Ventajas**: única referencia con Rune, RPC propio y reintentos; snapshot mínimo sin secretos;
  `readUsage` con `ctx.integration` es un buen patrón de servidor.
- **Inconvenientes**: sin anillos de cabecera ni OpenAI; duplica lógica Rune/Electron; polling 60 s
  sin eventos; depende de `experimental.usage.limits` para budgets.
- **Tomado**: idea de reintentos `rpc.unavailable` con backoff; snapshot `UsageMeter`; servidor
  como único lector de credenciales. **Descartado**: panel/stats, duplicar implementaciones,
  depender del endpoint experimental para cuota, contract Rune 1.5.

## 6. `Jerit3787/opencode-go-usage`

- **Estructura**: manifest Psychoscript `gui/plugin.toml` (contract 1.15) + `gui/init.js` +
  `gui/backend.js`; sin build.
- **Credenciales**: el **renderer** llama `/api/credential` (que devuelve el valor secreto según la
  propia API del host) y hace `Http.FetchAsync` a `/zen/go/v1/usage` o al endpoint experimental.
- **UI**: pill/panel con icono SVG de anillo y barra; sin `AddSlot session.header`.
- **Ventajas**: demuestra el manifest Psychoscript sin build y la carga en Rune; caché 45/60 s y
  stale.
- **Inconvenientes**: expone secretos al renderer y requiere capability de red en GUI; no lo
  aceptamos como diseño.
- **Tomado**: estructura de manifest `plugin.toml` + `init.js` CJS y detección de estados
  cargando/error/stale. **Descartado**: `/api/credential`/red en renderer.

## 7. `anak1n-twelf/opencode-go-force` (v0.3.0)

- **Estructura**: solo GUI Electron/Solid (`dist/gui-experimental.cjs`, sin plugin servidor ni RPC
  propio); `src/gui.tsx`, `src/chip.tsx`, `src/store.ts`, `main` con `safeStorage`/`Ipc`.
  Registra dos `Slot session.header` (orders -20 y -10), panel `usage`, Settings, TitlebarItem y
  Command/MenuItem.
- **Credenciales**: **no** accede a credenciales de integración (`ctx.integration` no se usa).
  Delega en `/api/experimental/usage/limits?location[directory]=...` del servidor OpenCode para
  Go/budgets. Opcionalmente guarda una Console API key cifrada con `safeStorage` en `main` para
  exportar CSV de Console (`/api/v2/usage/export`), sin cruzar al renderer. No consulta
  `/zen/go/v1/usage` ni `wham/usage` directamente y no cubre OpenAI.
- **Store/arquitectura**: store compartido por `server.id + location.directory` con
  `hold(entry, interval)`: 120 s para header/sidebar y 30 s para panel/report, compartiendo un solo
  poll al intervalo más corto; **no hay polling si nadie lo pide**. No hay RPC definido por el
  plugin ni eventos.
- **UI**: anillo SVG de 16 px (`stroke-dasharray`/`stroke-dashoffset`) con pie interior mensual
  opcional, colores por `data-level` (warning/danger), texto oculto con `input.compact`,
  `ctx.ui.Tooltip` + `div popover="auto"` nativo. Estilos CSS inyectados.
- **Compatibilidad**: OpenCode Desktop 2.4.1 / `@opencode/plugin 2.4.1`; `main`/`safeStorage`
  es específico de Electron (no Rune).
- **Ventajas**: buena referencia de anillo compacto en `session.header`, `popover="auto"` y store
  con polling compartido bajo demanda; secretos opcionales en `main`.
- **Inconvenientes**: sin RPC propio, depende de `experimental.usage.limits` y de
  `experimental.session.stats`; sin OpenAI; `.cjs` Electron no carga en Rune dev-1481; hack DOM
  para el bloque lateral.
- **Tomado**: severidad/colores y chip compacto como inspiración secundaria; idea de polling bajo
  demanda (aquí 60 s solo con foco). **Descartado**: depender de `experimental.usage.limits`,
  CSS/JSX Electron, clave de Console.

## Hallazgos del host: OpenCode dev-1481 / Rune vs Electron

- El AppImage probado es **`0.0.0-dev-1481`** (`opencode-cli` Bun + `opencode-dev` Rune). El
  contrato Psychoscript embebido es **1.21**. `types/` de este repo es copia congelada de ese
  contrato.
- **No existe `@opencode/plugin/gui`** ni un runtime Electron/Solid en esta build. Los plugins de
  referencia con `dist/gui-experimental.cjs` son de la etapa Electron/OpenCode Desktop anterior; en
  Rune dev-1481 el resolver acepta `./gui-experimental` hacia un `plugin.toml` Psychoscript y
  avisa de que un `.cjs` legacy ya no se ejecuta.
- `./gui-experimental` es un target del `package.json` del plugin, no un módulo del host; apunta a
  `gui/plugin.toml` (Psychoscript). El servidor publica `GET /api/plugin/gui?id=<id>` con
  `directory`, `manifest`, `revision` y `options`.
- El plugin de servidor usa otro `@opencode/plugin` distinto (Bun/Effect): exporta
  `default { id, setup(ctx) }` o `effect`, y registra RPC con `Rpc.define` (importado de
  `@opencode/plugin/rpc`) y `ctx.rpc.register`. `Rpc.define` **exige `events: {}`** en dev-1481
  (sin ello falla con `Object.entries requires...`). Las respuestas RPC son JSON por
  `POST /api/rpc/<rpcId>/<method>` con `{ input }` → `{ output }`.
- La activación del plugin/RPC es asíncrona (~1–2 s tras la primera petición a `/api/plugin`);
  justo después puede responder `rpc.unavailable`. Por eso la GUI reintenta con backoff y el
  servicio tolera arranque tardío.
- **Slot `session.header`**: existe en el contrato 1.21; props `sessionId`, `directory`, `active`,
  `compact`, `shown`. El host pinta el slot antes de los números de uso/contexto; `order: 9` quedó
  inmediatamente a la izquierda de `session-header-context` (contexto nativo order 10).
- **Anclaje de popover**: la key del nodo raíz que devuelve el render del slot es sustituida por
  `js:<plugin>:slot:...`; si se usa como `anchorKey`, el host suprime el popover
  (`could not resolve anchor`). La key debe ir en un **hijo** (`ui.box`/`ui.frame`), como se hace
  aquí. `AddPopover` + `Popover.Open({ id, anchorKey, triggerKey, side, align, gap, data })`
  funciona; `onHover` + cierre diferido con `task.delay(0.25, ...)` (segundos) funciona y el
  `onHover` del contenido cancela el cierre. El host cierra con Escape/scrim.
- **Capabilities**: `session.header` y `ui.*` no requieren capability; **`Server.RpcAsync` exige
  `server-write`** en el `plugin.toml` de la GUI (si falta, error explícito). `Secrets` de Rune es
  solo el keyring del plugin, no las credenciales OAuth de integraciones; por eso las credenciales
  se resuelven en el servidor.
- **Trust**: los plugins Package/Installed piden «Enable plugin "<name>"?» y guardan el SHA-256 de
  los ficheros de `gui/` en `plugin_trust` de la SQLite de Rune. Editar `gui/*` invalida el hash y
  vuelve a pedir Enable; `--plugin-dir` carga como Dev sin prompt (solo para desarrollo).
- **`/api/experimental/usage/limits`**: existe y devuelve Go (rolling/weekly/monthly) + budgets de
  Console, pero **no** OpenAI. Implementación interna: credencial `opencode`, `consoleBase` según
  `metadata.server` (reescribe `console.opencode.ai` a `opencode.ai/console`),
  **budgets** con `GET <consoleBase>/api/policies/current-budgets` (403 → `[]`; verificado 200
  vacío en este host) y **Go** con `GET https://opencode.ai/zen/go/v1/usage` (mismo origin) con
  `Authorization: Bearer <access>` + `x-opencode-org-id: <orgID>`. En aislado se verificó 200 con
  `usage.rolling|weekly|monthly = {status, percent, resetsAt}` y `percent` como **usado**.
  `GET <consoleBase>/api/go/status` es el flujo Console de plugins de referencia
  (`opencode-quota-gui`, `slkiser/opencode-quota`), **no** del host.
- **`/api/credential`** devuelve todas las credenciales **incluyendo el secreto**; no se usa desde
  la GUI ni se recomienda. Las credenciales reales están en SQLite `opencode.db` tabla `credential`
  (`value` JSON con `type`, `methodID`, `access`, `refresh`, `expires`, `metadata`).
- **OpenAI real**: única credencial activa `methodID: "chatgpt-token-sharing"`; JWT con audiencia
  `https://api.openai.com/v1`, scope `chatgpt.tokens.use.direct email offline_access openid profile
  resource.invoke` y auth cifrada (`per_user_salt`, `encrypted_auth_metadata`), sin
  `chatgpt_account_id`; `wham/usage` con cabeceras Codex/account candidatas y `/codex/usage` con
  esas cabeceras devuelven **401 `no_matching_rule`**, mientras `/codex/usage` sin cabeceras
  Codex devolvió **403 HTML**; `/v1/models` responde 200 pero no trae cuota. El servidor OpenCode no implementa `wham/usage` (0 apariciones en los binarios); la
  UI enlaza a `https://chatgpt.com/settings/usage`. Los métodos OAuth legacy `chatgpt-browser` /
  `chatgpt-headless` existen en el binario y guardan `metadata.accountID`, pero no hay credencial
  de ese tipo en este host; la forma 200 de `wham/usage` queda no verificada en vivo.
- **Rune headless**: `opencode-dev --live --realtime --harness-writes --session ... --script ...
  --snap ... --tree ... --at ...` funciona con `OPENCODE_SERVER_URL`/`OPENCODE_SERVER_PASSWORD` y
  `RUNE_DIRS_ROOT` aislados; `--plugin-dir` evita trust; `--scene session` sin `--live` usa un
  fixture sin servidor (RPC devuelve «no server»). Nunca usar `--live` contra el servidor real.

## Configuración práctica de OpenAI

El detalle accionable está en [OPENAI.md](OPENAI.md): por qué `chatgpt-token-sharing` y las API
keys no exponen cuota, los métodos reales de dev-1481 (`key`, `env`, `chatgpt-token-sharing`,
`chatgpt-browser`, `chatgpt-headless`), la vía recomendada (activar **Codex device code
(legacy)** o **Codex browser (legacy)** en Rune y asegurar que esa conexión queda activa) y la
alternativa Codex CLI opt-in con `~/.codex/auth.json` en solo lectura. El plugin solo usa la
conexión activa (no cambia de cuenta silenciosamente), filtra conexiones `env`/sin credencial
válida, comprueba `exp` del token de Codex CLI antes de red y sigue sin llamar al endpoint extra
de expiraciones de resets. La vía legacy real no está verificada en vivo; sí con mocks/fixtures
(ver tests y OPENAI.md).

## Decisiones tomadas para `opencode-subs-usage`

1. **Paquete único** servidor + `./gui-experimental` Psychoscript, sin build ni dependencias
   externas de runtime; `type: module` en raíz y `gui/package.json` CommonJS para tests.
2. **RPC `subs-usage`/`get`** con input `{refresh?: boolean}` y DTO de lista blanca; `events: {}`;
   handler desacoplado para tests con mocks.
3. **Servidor** resuelve credenciales con `ctx.integration` y consulta directamente Go/OpenAI,
   cacheando 60 s con single-flight, timeout 10 s, tope 256 KB aplicado durante la lectura
   (Content-Length + stream), sin redirecciones y reteniendo último bueno con `stale` **solo ante
   errores transitorios** (red/5xx/429/timeout). Para no resolver OAuth innecesariamente,
   `active()` con `method: "key"` se clasifica sin `resolve()` y las clasificaciones OpenAI sin
   red (token-sharing/API key) se cachean 5 min por identidad de conexión. No usa
   `/api/experimental/usage/limits` para no depender de un endpoint experimental y porque no
   cubre OpenAI.
4. **OpenAI token-sharing/API key**: estado `unavailable` con motivo, sin red por defecto; enlace
   informativo. Legacy OAuth implementado; fallback Codex CLI solo lectura **opt-in** mediante
   `OPENCODE_SUBS_USAGE_CODEX_CLI=1`, con aviso de posible mezcla de cuenta, testeado con mocks.
5. **GUI Psychoscript 1.21** solo con `server-write`; dos anillos `ui.progressCircle` + iconos SVG
   propios en `session.header` order 9; popovers `AddPopover` + `Popover.Open` con hover diferido,
   teclado/foco/Escape; tokens de tema; i18n en/es paritaria con formateo del host.
6. **Estado GUI**: controlador extraído (`gui/src/controller.js`) testeable: snapshot en memoria,
   `RpcAsync` en `task.spawn`, reintentos 1→30 s, poll 60 s solo con foco, tick de 30 s con señal
   propia mientras el popover está abierto (memo del popover redondea a minuto), comprobación de
   `Popover.IsOpen` para limpiar si el host lo cerró por Escape/scrim y cierre en `dispose`,
   errores mapeados a códigos.
7. **Scripts/docs/verificación**: instalador dry-run por defecto, pack determinista, validate
   headless aislado; documentación en español con límites y seguridad; E2E real y sintético
   aislado con capturas revisadas.