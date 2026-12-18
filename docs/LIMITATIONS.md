# Limitaciones y compatibilidad

## OpenAI con la credencial actual (`chatgpt-token-sharing`)

- En el host de desarrollo la única credencial OpenAI activa es un OAuth **«Sign in with ChatGPT»
  (token-sharing)**: su JWT tiene audiencia `https://api.openai.com/v1`, scope
  `chatgpt.tokens.use.direct email offline_access openid profile resource.invoke` y **no contiene
  `chatgpt_account_id`**. Pasos para configurar un método con cuota en [OPENAI.md](OPENAI.md).
- `GET https://chatgpt.com/backend-api/wham/usage` (y variantes como `/codex/usage`) devuelve
  **HTTP 401 `no_matching_rule`** con esa credencial, incluso probando cabeceras
  `ChatGPT-Account-Id` candidatas. Una API key tampoco expone la cuota de ChatGPT.
- Por eso el plugin **no llama a `wham/usage`** en ese caso por defecto: devuelve
  `status: "unavailable"`, `reason: "token-sharing-unsupported"` (o `api-key-unsupported` para
  keys) y el popover muestra una explicación y el enlace informativo
  `https://chatgpt.com/settings/usage`. El anillo queda gris neutro. La única excepción es activar
  explícitamente el fallback Codex CLI opt-in descrito abajo.
- **Camino OAuth legacy preparado y probado con mocks**: si existe una credencial OAuth legacy de
  Codex (`methodID` distinto de token-sharing, con `accountID` en metadata o claims del JWT), el
  plugin consulta `wham/usage` con `Authorization` + `ChatGPT-Account-Id` y normaliza
  `rate_limit.primary_window/secondary_window`, `spend_control.individual_limit` y
  `rate_limit_reset_credits`. La forma real de una respuesta 200 de `wham/usage` sí se ha
  verificado ya en vivo mediante la vía Codex CLI opt-in (ver abajo y [E2E.md](E2E.md)); el login
  legacy dentro de Rune sigue pendiente de prueba real.
- **Fallback Codex CLI solo opt-in**: existe una lectura opcional de `$CODEX_HOME/auth.json` /
  `~/.codex/auth.json` (solo lectura, nunca escritura ni refresh), pero está **desactivada por
  defecto** y solo se activa con `OPENCODE_SUBS_USAGE_CODEX_CLI=1` (alias deprecado
  `OPENCODE_SUBS_QUOTA_CODEX_CLI`; si ambos están definidos gana la variable nueva). Sin ese opt-in, con
  token-sharing o API key activa **no se hace ninguna llamada de red** aunque exista ese fichero.
  Si se activa, puede mezclar la cuenta de Codex CLI con la sesión activa de OpenAI (no hay forma de
  comparar cuentas si el token-sharing no trae `chatgpt_account_id`); el riesgo está documentado en
  `docs/SECURITY.md` y los tokens/ids no salen del servidor ni del DTO. El lector comprueba el
  `exp` del access token JWT (o `expiresAt`) antes de llamar a red; si caducó devuelve
  `error/codex-cli-token-expired` sin llamar y hay que repetir `codex login`. El plugin nunca
  refresca ni escribe `auth.json`.
- **Solo conexión activa / métodos `env`**: el plugin usa la conexión activa de OpenAI y no cambia
  de cuenta ni recurre a una conexión legacy inactiva; si tienes varias, activa la de método
  `chatgpt-browser`/`chatgpt-headless` en Rune. Las conexiones `env` (`OPENAI_API_KEY`) y
  credenciales sin `type` válido se filtran y no se tratan como OAuth. Soporta OAuth legacy
  `chatgpt-browser` y `chatgpt-headless` con `metadata.accountID`/claims JWT, y parsea
  respuestas de `wham/usage` con solo `rate_limit_reset_credits`; no llama al endpoint extra
  `wham/rate-limit-reset-credits`.
- **Verificado en vivo vía Codex CLI opt-in (2026-12-17)**: con Codex CLI `0.178.0` y
  `~/.codex/auth.json` (modo `600`) creado por `codex login`, el plugin con
  `OPENCODE_SUBS_USAGE_CODEX_CLI=1` obtuvo HTTP 200 real de `wham/usage` y devolvió `status:
  "ok"` con `5h` (~1 % restante), `Weekly` (~49 %), `resetsAt` ISO y `resets: null` (valores
  momentáneos). El RPC aislado y Rune headless aislado coincidieron; captura real en
  `docs/screenshots/session-header-openai-real-codex-cli.png`. El payload real observado no traía
  créditos de reinicio, así que la fila `Resets`/`Expires in` sigue cubierta solo con fixtures y
  capturas sintéticas. Si OpenAI devuelve otra forma en el futuro, el parser degrada a
  `openai-no-data` o `openai-invalid-response` sin romper la cabecera.
- **Login legacy dentro de Rune no verificado en vivo**: no se ha completado un login real
  `chatgpt-browser`/`chatgpt-headless` desde Settings ni comprobado que la conexión legacy quede
  activa automáticamente tras `opencode-cli auth login`; esa vía está cubierta con mocks/fixtures.
  La verificación real de arriba usó el fallback Codex CLI en un servidor aislado, sin tocar la
  configuración global de OpenCode.
- Si en el futuro OpenCode cambia el login por defecto o el token-sharing incluye `accountID` y
  permiso para `wham`, el plugin debería basarse en la presencia de `accountID` y método no
  token-sharing; habrá que revisarlo y actualizar tests/endpoints.

## Claude, Gemini y GitHub Copilot (opt-in)

- **Detección offline**: los tres se detectan automáticamente con
  `ctx.integration.connection.active` de OpenCode (sin `resolve()` ni red). Con opt-in apagado se
  devuelve `unavailable` con `*-usage-opt-in-off`; una conexión válida con `method: "key"`/`"api"`
  devuelve `*-api-key-unsupported` sin red. Excepción: `google-ai-plan` (Google AI Ultra) se
  detecta antes del opt-in y de clasificar `method` y devuelve siempre
  `gemini-ai-plan-usage-unavailable` sin `resolve()` ni red. Las conexiones `env`/sin `type: "credential"` se filtran
  en `resolveActiveConnection()` y se tratan como `not-connected` (no como OAuth). Si no hay
  conexión activa se devuelve `not-connected` y la GUI oculta el anillo. Si no hay ningún proveedor
  visible, la cabecera muestra un anillo neutro discreto.
- **Flags**: `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1`, `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` y
  `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` deben estar en el entorno del servidor/sidecar antes de
  arrancarlo; no se leen de `opencode.json` ni de la GUI. Cambiarlos requiere reiniciar el servidor.
- **Anthropic/Claude**: el endpoint `api.anthropic.com/api/oauth/usage` es OAuth no documentado y
  puede devolver **429 agresivos**; se espacia con caché de 5 min por proveedor y backoff acotado
  al rango 5–60 min (`Retry-After` se tiene en cuenta si cae dentro del rango y se capea a 60 min).
  Con API key/Console no hay cuota de suscripción Claude Pro/Max
  que mostrar. En esta versión **no** se leen `~/.claude/.credentials.json` ni el Keychain de macOS
  (solo la conexión activa de OpenCode); no se refresca ni escribe ningún fichero de Claude Code.
  Se muestran 5h, Weekly, las ventanas `weekly_scoped` por modelo (`Weekly · Fable`,
  `Weekly · Opus`, `Weekly · Sonnet`…) leídas de `limits[]` con fallback legacy, y
  `extra_usage` como `Monthly · Usage credits` solo si está habilitado y tiene ratio válido. Ultra
  no tiene 5h y Enterprise puede no tener Weekly; `is_active` no filtra filas.
- **Gemini/Google**: `loadCodeAssist` + `retrieveUserQuota` (`cloudcode-pa.googleapis.com`) son APIs
  internas de Gemini Code Assist para cuentas Standard/Enterprise; Google retiró las cuentas
  consumer de Gemini CLI/Code Assist el 2026-06-18 (puede llegar 200 con
  `ineligibleTiers[].reasonCode = "UNSUPPORTED_CLIENT"` y luego 403 `SUBSCRIPTION_REQUIRED`, que
  se mapea a `gemini-not-eligible`). El endpoint devuelve buckets por `modelId`/`tokenType`
  (`remainingFraction`, `resetTime`, `remainingAmount`); se ignoran buckets sin `modelId`, se
  agrupan por tier (`Pro`, `Flash`, `Flash Lite` o `modelId` saneado) tomando el peor de cada tier
  y se muestra una fila `daily` con `scope` y reset propios (no se promedia ni se colapsa en un
  único “Daily” sin modelo). La integración nativa `google-ai-plan` (Google AI Ultra, piloto
  dic-2026) usa una asignación mensual compartida sin endpoint público de uso: no se llama a Code
  Assist ni a `resolve()` y se devuelve `unavailable/gemini-ai-plan-usage-unavailable`. La
  respuesta real de Code Assist no se ha verificado en vivo en esta ronda (solo fixtures
  sintéticos); cualquier deriva degrada a `gemini-not-eligible`/`gemini-http-error`/
  `gemini-invalid-response`/`gemini-no-data`. No se lee `~/.gemini/oauth_creds.json` ni se
  refresca el token en disco. Los IDs candidatos incluyen `google-gemini-cli`/`google`/`gemini`
  para builds o plugins que los usen.
- **GitHub Copilot**: `api.github.com/copilot_internal/user` es una API interna no documentada;
  puede cambiar sin aviso. Solo se usa `github.com` (no GitHub Enterprise `*.ghe.com`). Se prefiere
  `premium_models` y luego `premium_interactions` como ventana `monthly` (AI credits/premium
  requests, reset mensual); `chat` solo se usa como fallback y se etiqueta `Monthly · Chat`. Se
  deriva el % de `percent_remaining` o `remaining/entitlement` (overage clampado) y el reset de la
  fila o raíz (`quota_reset_date_utc`/`quota_reset_date`). Business/Enterprise con
  `unlimited: true` y `credits_used` devuelven `copilot-unlimited-credits`, y token billing sin
  cifras `copilot-plan-only`; no se inventan porcentajes. `copilot-no-data` queda para respuestas
  realmente vacías. No se leen ficheros de `~/.config/github-copilot` ni se escribe nada.
- **Inspección dev-1481**: el binario local contiene las integraciones nativas `openai`, `opencode`,
  `google-ai-plan` («Sign in with Google (AI Ultra)»), `github-copilot` y el proveedor/harness
  `claude-agent`; los candidatos adicionales (`anthropic`, `claude`, `google-gemini-cli`, `google`,
  `gemini`, `copilot`) están cubiertos con mocks. No se tocó el perfil real para listar conexiones.
- **Caché/red**: el snapshot general cachea 60 s; cada proveedor opt-in cachea su resultado bruto
  al menos 5 min (`OPT_IN_USAGE_MIN_INTERVAL_MS`) aunque el refresco de 60 s siga activo, y tras un
  429 espera un backoff acotado al rango 5–60 min (`Retry-After` se tiene en cuenta dentro de ese
  rango y se capea a 60 min). `refresh:true` salta la caché normal, pero no el backoff activo.
  `resolve()` del host puede refrescar OAuth al consultar uso con opt-in. La caché bruta de 5 min se
  invalida si cambia la identidad de la conexión activa (revalidada con `active()` barato, sin
  `resolve()` ni red), limpiando también `lastGood` y el backoff para no mezclar cuentas.
- **Iconos/marcas**: Blossom de OpenAI y logo OpenCode adaptados a monocromo `currentColor` con
  fuentes y recorte documentados en [PROVIDERS.md](PROVIDERS.md); los iconos nuevos usan paths
  públicos de Simple Icons adaptados. Son marcas de sus titulares usadas solo para identificar el
  servicio.

## Contrato Psychoscript y host

- El plugin GUI declara `contract = "1.21"` (probado en **OpenCode Dev `0.0.0-dev-1481`**).
  El contrato 1.20 carga en dev-1481 sin warning en el spike de arquitectura, pero este plugin no
  está verificado en hosts 1.20 (y no se garantiza que todas las APIs usadas se comporten igual).
  Builds `dev` más nuevas pueden cambiar `session.header`, `Popover`, `Server.RpcAsync` o el
  mecanismo `./gui-experimental`.
- El plugin de servidor usa la API real de `@opencode/plugin/rpc` (`Rpc.define`, `events: {}`
  obligatorio, Standard Schema) y `ctx.integration.connection.*`; no hay tipos públicos versionados
  del plugin de servidor y puede cambiar entre builds.
- `@opencode/plugin/gui` y `dist/gui-experimental.cjs` (legacy Electron) **no** se usan ni existen
  como módulo en dev-1481; `./gui-experimental` apunta a `gui/plugin.toml` (Psychoscript). Un
  `.cjs` legacy ya no se ejecuta en Rune.
- El RPC tarda ~1–2 s en estar disponible tras arrancar el servidor; la GUI muestra estado de carga
  y reintenta con backoff. En modo fixture/offline (`--scene`) no hay servidor y el popover muestra
  «This window has no server» mapeado a un error saneado.
- Los plugins GUI solo se cargan desde el **sidecar local** del servidor; en servidores remotos Rune
  no ejecuta GUI plugins locales. Si el servidor activo es remoto, el plugin de servidor debe estar
  instalado en ese servidor para responder al RPC.

## Orden, hover y posición

- El orden `order: 9` se eligió empíricamente contra el indicador de contexto nativo (order 10) en
  dev-1481; no hay anchor/priority público. Comprobado en árbol E2E: en el fixture de validación los
  dos anillos base (y en general los anillos activos) quedan a la izquierda de
  `session-header-context`. Otras builds u otros plugins en el mismo slot podrían
  cambiar el orden relativo.
- No hay popover-hover declarativo general: se usa `onHover` + `Popover.Open` y cierre diferido de
  0,25 s, con cancelación al entrar en el popover. Comprobado E2E: hover abre, moverse fuera cierra,
  moverse dentro del popover lo mantiene y el puntero sobre el anillo no provoca cierres/reaperturas
  (el scrim del host cubre la cabecera, por eso el popover incluye un puente de hover transparente
  de 24×30 pt sobre el anillo; depende de la colocación `side: "bottom"`, `align: "end"`, `gap: 6`
  y del anillo de 24 pt). Clic/Enter alternan; los atributos de foco/teclado están presentes
  (`focusable`, `role="button"`, `label`, `keys`, `onKey`), pero la activación por teclado no se ha
  podido ejercitar con el harness headless (no expone eventos de teclado). El host cierra con
  Escape/scrim.
- La animación del popover se hace por pasos de `task.delay` (`opacity`/`offset` de la raíz):
  ~160 ms de entrada y ~140 ms de salida; con `reduce-motion` se quita el desplazamiento y queda el
  fade. `enter`/`exit` del contrato y `Popover.Open({ transition })` no animan en dev-1481 porque
  el host abre/cierra el overlay con `tx.instant()` y Rune no anima commits sin causa de input.
  Al cerrar el host directamente (scrim o Escape del overlay) el desmontaje es inmediato; el fade
  de salida solo aplica a cierres controlados por el plugin (hover-out, clic/Enter, Escape en el
  ancla). Los timers de animación se cancelan en `dispose()` y al detectar cierre del host.
- El `anchorKey` del popover debe estar en un **hijo** del nodo raíz del render (el host reemplaza
  la key raíz por `js:<plugin>:slot:...`). Está resuelto con `ui.frame` hijo
  `subs-usage-openai-anchor`, `subs-usage-go-anchor`, `subs-usage-anthropic-anchor`,
  `subs-usage-gemini-anchor` y `subs-usage-copilot-anchor`.
- La key del paquete/versión está ligada al SHA-256 de `gui/`: cualquier cambio en `gui/*` (como
  esta versión `1.0.0` con iconos oficiales, nuevo mapeo, popovers, locales, página de ajustes y
  actualizador) vuelve a pedir «Enable plugin» en Rune. Cambios solo en `src/` los recarga el
  servidor por watcher sin volver a pedir trust (según el comportamiento observado en dev-1481).

## `session.header` y alcance

- El slot `session.header` solo se pinta en la vista de una sesión real (timeline). En Home o en un
  draft de sesión nueva no existe; no se añadió UI en Home ni en el composer (no pedido).
- Se muestra un anillo por proveedor conectado (la ventana más restrictiva) y se ocultan los
  `not-connected`; si no hay ninguno visible se dibuja un anillo neutro discreto sin popover. No se
  dibujan anillos concéntricos por ventana como en `opencode-quota-gui`; el detalle está en el
  popover. El DTO admite un `scope` opcional para varias ventanas del mismo periodo: Gemini
  muestra filas `Daily · Pro/Flash/Flash Lite`, Anthropic `Weekly · Fable/Opus/Sonnet` y
  `Monthly · Usage credits`, OpenAI `Monthly · Credit limit` en planes con `spend_control`, y
  Copilot `Monthly · Chat` en Free. No se dibujan anillos concéntricos por ventana.
- Hay una página de ajustes **Subs Usage** y un comando de paleta **Ajustes de Subs Usage** /
  **Subs Usage Settings** que abren la fila **Buscar actualizaciones**; no hay comando `/quota` ni
  panel de cuota aparte de la cabecera + popover + RPC. Tampoco hay ajuste ni variable de entorno
  para elegir los proveedores visibles (la lista es fija: `openai`, `opencode-go`, `anthropic`,
  `gemini`, `github-copilot`); solo se ocultan los no conectados, y los conectados sin datos o con
  error siguen visibles como anillo neutro. El nombre actual es `opencode-subs-usage` /
  «Subs Usage» (ver README).

## Actualizador in-app

- La comprobación de versión es **solo manual** (botón Comprobar): no hay comprobación al arrancar
  ni en segundo plano. Compara la constante `1.0.0` del plugin con el `package.json` publicado en
  `raw.githubusercontent.com/javicordero/opencode-subs-usage/main/package.json`; si el repositorio no
  tiene release publicada o no hay red, falla con un motivo neutro.
- La descarga e instalación integradas solo están implementadas y ofrecidas en **Linux**. En
  Windows/macOS/otros la fila muestra el aviso de plataforma y solo permite abrir las notas de la
  release para instalar a mano. No se ha probado en vivo contra una release real de GitHub: la
  cobertura es con `Http`/`Process` simulados y, en Linux, una prueba de restauración real de
  permisos con ficheros temporales.
- La instalación in-app presupone que el plugin está instalado por autodescubrimiento en
  `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/opencode-subs-usage` (opción A de
  [INSTALL.md](INSTALL.md)); si se carga desde otro directorio (opción B), falla con `notInstalled`.
  Requiere las herramientas estándar `bash`, `base64`, `sha256sum`, `unzip`, `find`, `cp`, `mkdir`,
  `chmod` y `python3`; si falta alguna falla con `deps` antes de descargar.
- Integridad: se descargan el zip fijo `opencode-subs-usage.zip` y `SHA256SUMS` de la última
  release, se comprueba el SHA-256, se rechazan entradas duplicadas, traversal, rutas absolutas o
  con backslash, symlinks, árbol descomprimido > 256 MiB y manifiesto/versión/ficheros obligatorios
  incoherentes. No hay firma criptográfica separada: la confianza del hash depende de la misma
  conexión HTTPS/GitHub desde la que se descargan ambos ficheros. El zip debe incluir
  `scripts/install.sh` (lo genera `pack.py` con `--fixed-name`). La carpeta temporal de descarga no
  se limpia automáticamente al terminar.
- Antes de instalar se copia la carpeta actual en
  `<App.PluginDataDir()>/backups/<versión>-<timestamp>` (con sufijo `-2`, `-3`… si ya existe); el
  usuario ve esa ruta en el paso de confirmación. Si el instalador falla se intenta
  restaurar la copia y se conserva la ruta para recuperación manual si la restauración también
  falla. La copia no se borra tras una instalación correcta.
- Tras instalar hay que **reiniciar OpenCode/Rune** y aceptar otra vez **Enable plugin "Subs
  Usage"?**, porque cambia el hash SHA-256 de `gui/`. El actualizador sustituye `<config>/plugins/
  opencode-subs-usage` con `scripts/install.sh --force --apply`, que solo toca esa carpeta del
  plugin y no bases de datos ni credenciales.

## Credenciales y red

- `ctx.integration.connection.resolve` **puede refrescar y persistir un OAuth caducado** según la
  política del host (comportamiento esperado de OpenCode). El plugin no rota ni escribe tokens a
  mano, pero no puede prometer que `resolve` no provoque refrescos. Para minimizarlo: `active()`
  no refresca; si expone `method: "key"` (OpenAI), se clasifica como API key sin `resolve`; las
  clasificaciones OpenAI sin red (token-sharing/API key) se cachean 5 min por identidad de conexión
  (evitando `resolve` en cada refresco de 60 s); Go sí necesita resolver el token para consultar
  `/usage`, una vez por ciclo TTL; los proveedores opt-in (Anthropic/Gemini/Copilot) solo llaman a
  `resolve()` con su flag activo y reutilizan la caché de 5 min por proveedor. El snapshot se cachea
  60 s con single-flight por proceso; varias ventanas/procesos del servidor no comparten
  coordinación y podrían resolver/refrescar a la vez.
- **Stale solo transitorio**: ante un fallo de red, timeout, 5xx/408/425 o 429 se conserva el último
  dato bueno con `stale: true` y el motivo; ante 401/403, petición rechazada no reintentable o datos
  inválidos se limpia el último bueno y se muestra error (anillo neutro).
- El endpoint de Go se llama con la credencial activa de la integración `opencode` (OAuth de
  Console con `x-opencode-org-id`) o `opencode-go` (key). No se implementa el fallback de Console
  `/api/go/status` ni la lectura de `OPENCODE_API_KEY`/config; el host actual resuelve la credencial
  `opencode` y `/zen/go/v1/usage` respondió 200 con 5h/semanal/mensual reales. Otras cuentas/keys
  pueden requerir ampliar candidatos.
- No se consultan presupuestos de Console (`budgets`) ni se muestran saldos/importes de créditos
  (solo porcentajes de cuota, incluidos los scopes `usage_credits`/`credit_limit`); el DTO solo
  lleva ventanas de cuota y créditos de reinicio de OpenAI.
- La lectura de `~/.codex/auth.json` es opcional y solo lectura; si el fichero no existe o está
  malformado se ignora. No se refresca ni escribe el fichero de Codex CLI. Tras el login autorizado
  del 2026-12-17 sí existe `~/.codex/auth.json` (modo `600`; estructura con `tokens` y metadatos
  adicionales como `oauth_provenance`/`login_owner_id` que el plugin ignora). El `access_token`
  tiene caducidad (observada ~1 h en ese login): el plugin comprueba `exp` y devuelve
  `codex-cli-token-expired` sin red si caducó, sin refrescar el fichero; para renovarlo hay que
  repetir `codex login` o dejar que el propio Codex CLI lo renueve. Activar el fallback requiere
  exportar `OPENCODE_SUBS_USAGE_CODEX_CLI=1` en el entorno del servidor/sidecar antes de arrancarlo.

## Plataformas y pruebas

- Verificado en Linux con el binario dev-1481 headless (`--live --realtime --snap --tree --script`)
  contra servidores `opencode-cli` aislados en puerto libre, con HOME/XDG/`RUNE_DIRS_ROOT`
  temporales y sin tocar el perfil real. En la prueba Codex CLI se apuntó `CODEX_HOME` al
  `auth.json` real en solo lectura y se pasó `OPENCODE_SUBS_USAGE_CODEX_CLI=1`; el directorio
  temporal y los logs de login se borraron al terminar. No se probó en ventana real con
  Wayland/X11, ni en Windows/macOS, ni con la app Rune real del usuario.
- Los tests unitarios (`node --test`) usan fixtures sintéticos para Go/wham/Codex y stubs de
  `Http`/`Process` para el actualizador; no hacen red real ni ejecutan el instalador real. La prueba
  de restauración con permisos 555/444 se omite fuera de Linux.
- La verificación en vivo de Go obtuvo valores reales (por ejemplo 83 %/66 %/39 % restantes en la
  captura) que dependen de la cuenta y del momento; las capturas sintéticas están marcadas como
  tales y se generaron con un paquete mock local, sin credenciales.
- `/tmp` puede tener cuota limitada en el entorno de desarrollo; los E2E se hicieron en
  `~/.cache/...` con `RUNE_DIRS_ROOT`/XDG aislados. Los scripts usan `TMPDIR`/`mktemp` y
  documentan cómo aislar.