# Seguridad

## Modelo de confianza

- **Servidor (`opencode-cli`)**: único proceso que lee credenciales y hace peticiones a los
  proveedores. Usa `ctx.integration.connection.active(id)` y, solo cuando hace falta, `resolve(active)`.
  No lee SQLite directamente, no usa `GET /api/credential` y no escribe credenciales.
- **Resolución mínima**: `active()` se consulta sin refrescar tokens. Solo se aceptan conexiones
  `type: "credential"`; las conexiones `env`/sin tipo válido se filtran en `resolveActiveConnection()`
  y se tratan como `not-connected`, nunca como OAuth. Si una conexión válida expone
  `method: "key"`/`"api"`, se clasifica sin llamar a `resolve()` ni a red (OpenAI API key y los
  nuevos proveedores). Para OpenAI OAuth, `active()` no expone `methodID`, así que el primer
  `resolve()` distingue token-sharing de OAuth legacy; las clasificaciones sin red se cachean 5 min
  por identidad de conexión y los refrescos de 60 s no repiten `resolve()`. Go siempre necesita el
  token para consultar `/usage`.
- **Proveedores nuevos (Anthropic/Gemini/GitHub Copilot)**: por defecto solo se llama a `active()`
  para detectar la conexión (offline, sin `resolve()` ni red); se devuelve un motivo
  `*-usage-opt-in-off` o `*-api-key-unsupported` (las conexiones `env`/sin tipo válido dan
  `not-connected`). Solo con
  `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1`, `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` o
  `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` (entorno del servidor/sidecar) y una conexión OAuth activa
  se llama a `resolve()` y al endpoint fijo del proveedor. Los resultados se cachean 5 min por
  proveedor y los 429 activan un backoff acotado a 5–60 min (`Retry-After` se tiene en cuenta dentro
  del rango y se capea a 60 min), evitando bucles desde
  el refresco de 60 s. No se leen ficheros locales de CLIs (`~/.claude`, `~/.gemini`,
  `~/.config/github-copilot`) ni se escribe/refresca ningún fichero.
- **Refresco OAuth del host**: `connection.resolve()` **puede refrescar y persistir un OAuth
  caducado** según la política de OpenCode. El plugin no rota tokens por su cuenta, pero no afirma
  que `resolve` no provoque refrescos: los limita con TTL de 60 s y single-flight por proceso. No
  hay coordinación entre varias ventanas/procesos del servidor.
- **Renderer / GUI (`Rune`)**: los datos de cuota solo llegan por el DTO saneado de
  `Server.RpcAsync("subs-usage", "get", ...)`. No usa `Secrets`, `/api/credential` ni
  `Server.RequestAsync`, y no tiene forma de pedir el token ni el `accountID`. `Http.FetchAsync` y
  `Process` quedan limitados al actualizador in-app (`gui/src/updates.js`,
  `gui/src/update-flow.js`, `gui/src/update-io.js`) y solo se ejecutan bajo demanda desde la fila
  «Buscar actualizaciones»; nunca al arrancar. `test/contract.test.js` prohíbe `Http.FetchAsync` en
  el resto de módulos GUI y exige las URLs fijas de GitHub.
- **Capabilities**: `gui/plugin.toml` declara `["server-write", "network", "process"]`. `server-write`
  es la mínima para `RpcAsync`; `network` cubre únicamente la comprobación manual de versión y la
  descarga fija de la release; `process` cubre únicamente los comandos locales del actualizador en
  Linux (hash, unzip, backup, instalador). No se piden `secrets`, `workspace-write`, etc.

## Credenciales y tokens

- Tokens, refresh tokens, API keys, emails, `orgID`, `accountID`, `clientID` y `refresh` **nunca**
  se incluyen en el DTO, en logs, en errores ni en las capturas/documentación.
- `src/server.js` no usa `console.log`; los módulos del servidor no registran cuerpos de respuesta,
  cabeceras `Authorization` ni objetos de credencial. Los errores de red se reducen a códigos
  estables (`go-network`, `openai-unauthorized`, etc.) y los cuerpos de error de los proveedores no
  se devuelven (solo se extrae un `errorType` corto permitido para detectar `EntitlementError`).
- `Authorization: Bearer …` / `token …`, `ChatGPT-Account-Id`, `x-opencode-org-id`,
  `anthropic-beta` y cabeceras de cliente Copilot se construyen en memoria en `src/providers/*.js`
  y se pasan directamente a `fetch`; no se serializan, no se registran y no se guardan en caché. Los
  cuerpos de los proveedores nuevos se parsean y se descartan; nunca salen por RPC ni a logs.
- **OpenAI token-sharing y API keys (por defecto)**: no se llama a `wham/usage` ni a ningún otro
  endpoint. Se clasifica la credencial con `classifyOpenAICredential` (sin red) y se devuelve
  `unavailable` con un código de motivo. Con token-sharing o API key activa no hay llamada de red
  por defecto, aunque exista `~/.codex/auth.json`. Solo se aceptan conexiones activas con
  `type: "credential"`; las conexiones `env` y las credenciales sin `type` válido se filtran (no
  se tratan como OAuth y no se llama a `resolve()`). Ver [OPENAI.md](OPENAI.md).
- **Codex CLI opcional (opt-in, apagado por defecto)**: `createCodexAuthReader` solo lee, si existe,
  `$CODEX_HOME/auth.json` o `~/.codex/auth.json` cuando
  `OPENCODE_SUBS_USAGE_CODEX_CLI=1` (alias deprecado `OPENCODE_SUBS_QUOTA_CODEX_CLI`; si ambos
  están definidos gana la variable nueva) o `codexCliOptIn: true` / `deps.enabled` en tests. Sin
  ese opt-in devuelve `null` sin abrir el fichero. Cuando está activo, la lectura es **solo lectura**
  (nunca escribe, refresca, renombra ni registra contenido/ruta); si falta o es inválido devuelve
  `null`. **Riesgo documentado**: puede usar el token/cuenta del `auth.json` de Codex CLI aunque
  la credencial activa de OpenCode sea token-sharing, API key o de otra cuenta, mezclando cuentas;
  el plugin no puede comprobar la coincidencia porque el JWT token-sharing no trae
  `chatgpt_account_id`. El lector extrae la cuenta también de `tokens.id_token`/`tokens.idToken`
  si falta `tokens.account_id`, y comprueba `exp` del access token JWT (o `expiresAt`) antes de
  llamar a red: si caducó devuelve `error/codex-cli-token-expired` sin petición y sin refrescar el
  fichero. El token/account solo se usan en memoria para `wham/usage` y no se copian al DTO ni a
  logs. Se puede desactivar pasando `readCodexAuth: async () => null` en tests/integraciones.
- No se ha añadido ningún flujo que lea variables de entorno con secretos de OpenAI/Codex.

## Frontera del DTO

- `src/dto.js` es la única frontera de salida: `sanitizeSnapshot`/`sanitizeProvider` reconstruyen
  cada objeto desde cero con una lista blanca (`id`, `label`, `status`, `available`, `severity`,
  `reason`, `stale`, `fetchedAt`, `windows`, `resets`). No usa spread de objetos de proveedor.
- Los porcentajes se limitan a 0..100 y se redondean a 1 decimal; los tiempos se validan y
  normalizan a ISO UTC (años 2020–2200); los `resets` se limitan a 10 expiraciones y 1000 créditos.
- Los códigos de motivo y las etiquetas de ventana pertenecen a listas fijas. No se emiten URLs,
  planes, nombres de cuenta ni textos de proveedor.
- `src/rpc.js` valida entrada (`{ refresh?: boolean }`, sin campos extra) y salida (rechaza claves
  desconocidas, incluidos los nuevos IDs y la ventana `daily`) con Standard Schema; doble barrera
  contra fugas accidentales. Los IDs y motivos nuevos (`anthropic-*`, `gemini-*`, `copilot-*`) están
  en listas fijas y tienen copy en `en`/`es`.

## Red saliente

- Todas las peticiones usan `fetchJson` (`src/http.js`): `GET` o `POST` JSON, `redirect: "error"`
  (no sigue redirecciones con `Authorization`), timeout con `AbortController`, tope de 256 KB
  aplicado **durante** la lectura (rechazo temprano por `Content-Length` y lectura por stream con
  cancelación + `abort` al superar el límite; para dobles sin stream hay fallback acotado), parseo
  acotado de `Retry-After` (máx. 24 h en `http.js`, luego el proveedor lo capea al rango 5–60 min) y
  sin logs. El
  `errorType` corto permitido incluye `error.status` (p. ej. `UNSUPPORTED_CLIENT`) además de
  `type`/`code`.
- URLs fijas: `https://opencode.ai/zen/go/v1/usage`,
  `https://chatgpt.com/backend-api/wham/usage`, `https://api.anthropic.com/api/oauth/usage`,
  `https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist` /
  `:retrieveUserQuota`, `https://api.github.com/copilot_internal/user` y
  `https://oauth2.googleapis.com/token` solo la usa el host (el plugin no refresca tokens). No se
  construyen URLs desde datos de credenciales (salvo cabeceras); no hay SSRF hacia servidores
  arbitrarios ni hosts configurables por la credencial (Copilot solo `api.github.com`; sin GHE).
- Actualizador in-app (solo manual): un GET de texto acotado (timeout 5 s, máx. 4096 bytes) a
  `https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/package.json`; descarga
  con timeout 60 s a las URLs fijas
  `https://github.com/javicordero/opencode-subs-usage/releases/latest/download/opencode-subs-usage.zip`
  y `.../SHA256SUMS` (zip ≤ 64 MiB, sums ≤ 4 KiB). No hay URLs configurables ni se construyen desde
  datos del usuario. La GUI solo abre en el navegador `https://chatgpt.com/settings/usage`
  (igualdad exacta) y las notas de la release si la URL empieza por
  `https://github.com/javicordero/opencode-subs-usage/releases/`; no abre enlaces arbitrarios.
- Errores 401/403/429/5xx/timeout se convierten en códigos. El último dato bueno se conserva como
  `stale` **solo** en errores transitorios (red, timeout, 5xx/408/425, 429). Errores de
  autenticación/permiso (401/403), peticiones rechazadas no reintentables (`*-request-rejected`),
  datos inválidos y `unavailable` limpian el último dato bueno: un anillo no sigue verde con una
  sesión revocada.

## Renderer y UI

- Sin CSS inyectado ni HTML: solo nodos `@opencode/ui` y tokens de tema; no hay colores
  hardcodeados en el render.
- El contenido del popover escapa nada porque no inserta HTML; los textos vienen de catálogos
  i18n o de porcentajes/fechas formateados.
- No se muestran mensajes crudos del servidor/RPC: `parseRpcResponse`/`classifyRpcFailure` mapean a
  códigos i18n (`rpc-unavailable`, `rpc-error`, `invalid-response`).
- El controlador (`gui/src/controller.js`) comprueba `Popover.IsOpen` en el tick de 30 s y limpia
  estado/tick si el host cierra el popover por Escape/scrim; solo cierra un popover propio al
  cambiar de proveedor y cierra el suyo en `ctx.Disposing`. No mantiene secretos en estado.
- Iconos SVG estáticos, monocromos con `currentColor`, sin scripts, `href`, `foreignObject` ni
  colores hardcodeados; mapeo único en `gui/src/constants.js` (`iconFor`). El icono de OpenAI es el
  Blossom oficial recortado al símbolo; el de OpenCode es el logo oficial 4:5 centrado en 24×24 con
  `fill-opacity`; los de Anthropic/Gemini/Copilot usan paths públicos de Simple Icons adaptados.
  Son marcas de sus titulares usadas solo para identificar los servicios; fuentes y recorte en
  [PROVIDERS.md](PROVIDERS.md).
- La fila de actualización (`gui/src/settings.js`) solo muestra textos i18n y rutas/estado del flujo;
  no pinta cuerpos de error ni stderr de procesos (los fallos se reducen a códigos de motivo). Las
  acciones se lanzan en `task.spawn` y nunca durante el render. `openUpdateUrl` valida el prefijo de
  releases antes de llamar a `System.OpenExternal`.

## Confianza y suministro

- Rune pide «Enable plugin "Subs Usage"?» y liga el consentimiento al SHA-256 de `gui/`. No hay
  autoactualización ni ejecución silenciosa al arrancar. `package.json` es `private: true`; no se ha
  publicado en npm/GitHub.
- **Actualizador manual verificado**: al pulsar Comprobar/Descargar se exige confirmación explícita
  en `ready` antes de instalar. Se valida el SHA-256 contra `SHA256SUMS`, se rechazan entradas
  duplicadas, traversal, rutas absolutas/backslash, symlinks y árboles > 256 MiB, se extrae a una
  carpeta temporal propia y se exige que `gui/plugin.toml` tenga el id y la versión esperados y que
  estén los ficheros/directorios obligatorios. Antes de sustituir la carpeta se hace `cp -a` a un
  backup en `<App.PluginDataDir()>/backups/`; si el instalador falla se restaura (y si
  la restauración falla se conserva la ruta del backup). Solo está habilitado en Linux y el
  instalador extraído se ejecuta con `--source <stage> --data <configRoot> --force --apply`, sin
  elevar privilegios. No hay firma separada del hash: la integridad depende de HTTPS/GitHub.
- `scripts/install.sh` es dry-run por defecto, no eleva privilegios, valida rutas (sin `..` fuera
  del destino, sin seguir symlinks) y solo modifica `<config>/plugins/<id>`.
- `scripts/pack.py` verifica el set de ficheros y excluye tests/docs/types/node_modules; el zip es
  determinista. Con `--fixed-name` publica `opencode-subs-usage.zip` y `SHA256SUMS`, que es lo que
  espera el actualizador.

## Pruebas de seguridad incluidas

- `test/normalize.test.js`: token-sharing sin red; DTO sin token/email/clientID; sanitizador con
  campos sucios; Codex CLI sin token en DTO; esquema RPC rechaza campos extra.
- `test/providers.test.js`: parseo Anthropic/Gemini/Copilot con fixtures, detección offline sin
  `resolve()`/red, API key sin red, cabeceras OAuth/Copilot, errores saneados y ventana `daily`
  validada por el DTO/RPC.
- `test/service.test.js`: errores con cuerpos secretos no aparecen en el DTO; single-flight/TTL;
  errores saneados; flags opt-in, caché de 5 min, 429/Retry-After y stale transitorio en los
  proveedores nuevos.
- `test/http.test.js`: tope por `Content-Length` sin leer el cuerpo, corte de stream por bytes
  con cancelación/abort, fallback acotado, timeout/abort, errores HTTP con `retryable`, POST JSON,
  `Retry-After` y `error.status` sin cuerpos secretos.
- `test/gui-render.test.js`: orden/anclaje de anillos, filtrado de no conectados/estado idle,
  iconos centralizados en cabecera y popover, ventana `daily`, proveedor opcional ausente, popover,
  hover/cierre diferido, `Popover.IsOpen`/limpieza de tick, cierre en `dispose`, enlaces y estados
  sin datos.
- `test/updates.test.js`, `test/update-flow.test.js`, `test/update-io.test.js` y
  `test/settings.test.js`: URL fijas y GET acotado, versión sincronizada con el manifiesto,
  comparación semver, todas las fases/fallos del flujo sin red ni proceso reales, rechazo de
  archivos inseguros, backup/restore, plataforma no Linux, comando `--apply`, resolución de la raíz
  de configuración, y render de la fila/botones con mocks.
- `test/contract.test.js`: la GUI no usa `/api/credential`, `Secrets` ni `RequestAsync`; solo los
  módulos del actualizador usan `Http.FetchAsync` y con las URLs fijas de GitHub; capabilities
  declaradas; el servidor no imprime logs ni usa `/api/credential`; iconos sin scripts/href;
  `.gitignore` excluye `*.db`, `*.sqlite*`, `auth.json` y `opencode.db*`.
- `test/i18n.test.js`: todos los códigos de motivo (incluidos los del actualizador) tienen copy; no
  se muestran claves crudas.

## Qué no cubre

- La seguridad del propio host OpenCode/Rune, del keyring del sistema o de la base SQLite del
  usuario queda fuera de este plugin.
- El refresco de tokens OAuth lo hace el host al resolver la credencial; este plugin no audita esa
  política.
- No se ha hecho una auditoría externa ni pruebas de penetración; el modelo de amenaza asume un
  servidor local confiable y un renderer no confiable (que solo ve DTO).