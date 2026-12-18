# Verificación E2E (evidencia real)

Fecha: 2026-12-17. Entorno: Linux, OpenCode Dev `0.0.0-dev-1481` extraído en
`.cache/opencode-research/squashfs-root` (binarios `opencode-cli` y `opencode-dev`). Todo se ejecutó
con `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` y
`RUNE_DIRS_ROOT` propios bajo un directorio temporal privado, y un servidor `opencode-cli serve`
en puerto libre (nunca el servicio real del usuario). No se modificó `~/.config/opencode`
ni el perfil real de Rune.

## Tests automáticos

```text
npm run check
> tsc --noEmit
> node --test
tests 80, pass 80, fail 0
```

Incluye parseo Go/wham/Anthropic/Gemini/Copilot con fixtures sintéticos, token-sharing/API key
sin red por defecto y Codex CLI opt-in (`tokens.id_token`, caducidad `exp`), detección offline de
conexiones activas sin `resolve()`/red, flags opt-in, caché de 5 min, 429/Retry-After/stale,
filtrado de conexiones `env`, OAuth legacy browser/headless con mocks, `http.js` (GET/POST,
stream, Content-Length, timeout, Retry-After, errores), saneado del DTO (incluida ventana `daily`),
esquemas RPC, i18n paritaria en/es, render de anillos/popovers (filtrado de no conectados, estado
idle, iconos centralizados) y controlador GUI (hover/cierre/anclas/cleanup) y contrato estático
contra `types/opencode.d.ts`. La configuración OpenAI y sus límites están en
[OPENAI.md](OPENAI.md); los proveedores nuevos en [PROVIDERS.md](PROVIDERS.md).

## Scripts

- `scripts/install.sh`: dry-run por defecto (no crea nada); `--data <aislado> --apply` copia el
  payload; `--force --apply` limpia obsoletos; probado en directorio aislado.
- `scripts/pack.py --fixed-name`: genera zip versionado, `opencode-subs-usage.zip` y `SHA256SUMS`;
  `sha256sum -c` verifica ambos.
- `scripts/validate.sh <opencode-dev>`: headless con `--plugin-dir` y `--scene session` en perfil
  aislado (sin `OPENCODE_SERVER_URL`/`OPENCODE_SERVER_PASSWORD`/`OPENCODE_CONFIG_DIR` heredados);
  comprueba presencia y **orden relativo** (`openai.x < go.x < context.x`) de
  `subs-usage-openai-anchor`, `subs-usage-go-anchor` y `session-header-context`, y ausencia de
  iconos rechazados. En la versión 0.2.0 se mantiene el placeholder neutro de los dos anillos base
  antes del primer snapshot; con snapshot real solo se pintan los proveedores conectados (o el
  anillo idle si no hay ninguno).

## RPC real aislado (Go real + OpenAI token-sharing)

Método: copia con `sqlite3 .backup` en modo solo lectura de la DB real a un `XDG_DATA_HOME` aislado
con permisos 600; arranque de `opencode-cli --print-logs serve --hostname 127.0.0.1 --port 47831`
con `plugins: ["<ruta-del-repo>"]`; espera a que `POST /api/rpc/subs-usage/get`
responda. La copia temporal se borró al terminar. No se imprimieron tokens ni datos de cuenta.

Resultado real observado (redondeado/resumido; los valores dependen del momento):

- `openai`: `status: unavailable`, `reason: token-sharing-unsupported`, `available: false`,
  `severity: neutral` — **sin** llamada a `chatgpt.com` (verificado por tests y porque el servidor
  no hizo ninguna petición OpenAI).
- `opencode-go`: `status: ok`, `severity: healthy`; ventanas reales con restante aproximado
  80 % (5h), 65 % (semanal), 39 % (mensual), con `resetsAt` ISO y `limited: false`.
- El JSON del RPC solo contiene las claves del DTO saneado; sin `access`, `refresh`, email,
  `orgID`, `accountID` ni tokens.

## OpenAI real vía Codex CLI opt-in (aislado)

Fecha: 2026-12-17. Se instaló Codex CLI `0.178.0` en el prefijo de usuario
(`npm install -g --prefix "$HOME/.local" @openai/codex`; binario `~/.local/bin/codex`) y se creó
`~/.codex/auth.json` (modo `600`) con `codex login` normal (PKCE con callback local en
`127.0.0.1:1455`) completado en Chrome con la sesión de ChatGPT existente. El intento previo con
`codex login --device-auth` quedó bloqueado por un ajuste de seguridad de la cuenta (botón
«Continuar» deshabilitado); no se cambió el ajuste. No se imprimieron tokens, códigos, correos ni
IDs y se borraron los logs temporales de login.

Método E2E: servidor `opencode-cli serve` aislado en puerto libre con `HOME`, XDG y
`RUNE_DIRS_ROOT` temporales bajo `~/.cache/...`, `CODEX_HOME` apuntando al `~/.codex` real en
solo lectura y `OPENCODE_SUBS_USAGE_CODEX_CLI=1` en el entorno del servidor; DB vacía (sin
credenciales de OpenCode). Se llamó a `POST /api/rpc/subs-usage/get` con
`{"input":{"refresh":true}}`.

Resultado real observado (redondeado/resumido; los valores dependen del momento):

- `openai`: `status: "ok"`, `available: true`, `stale: false`, `severity: "critical"`
  (por la ventana de 5 h casi agotada), con ventanas `5h` (~1 % restante, `resetsAt` ISO) y
  `Weekly` (~49 % restante, `resetsAt` ISO), `limited: false` y `resets: null` (el payload no
  traía créditos de reinicio). El parser reconoció la respuesta real HTTP 200 de `wham/usage` sin
  cambios de código.
- `opencode-go`: `status: "unavailable"`, `reason: "not-connected"` (DB aislada sin credencial).
- El JSON del RPC solo contiene las claves del DTO saneado; sin `access`, `refresh`, email,
  `orgID`, `accountID` ni tokens.

Rune headless aislado (`--live --realtime --harness-writes`): la primera ejecución pulsó
`plugin-trust-enable` y guardó el trust; una segunda ejecución con hover sobre
`subs-usage-openai-anchor` abrió el popover real de OpenAI con `5h` / `1% remaining` /
`Resets in 2h 49m`, `Weekly` / `49% remaining` / `Resets in 5d 3h` y `Updated 6:48 PM`, y el
anillo rojo con punto crítico. Captura revisada (sin datos personales) en
`docs/screenshots/session-header-openai-real-codex-cli.png`.

Limpieza: se mató el servidor aislado, se cerró la pestaña de login y se eliminaron el directorio
temporal, logs de login y copias temporales. Se conservó únicamente la credencial autorizada
`~/.codex/auth.json` (modo `600`). No se tocaron `~/.config/opencode`, la DB real ni la conexión
`openai/chatgpt-token-sharing`.

## GUI Rune live headless + capturas

Con el mismo servidor aislado y una sesión creada con `POST /api/session`:

- Primera ejecución con `--live --realtime --harness-writes --script`:
  - Aparece el diálogo `Enable plugin "Subs Usage"?` con capability `server-write`; el script pulsa
    `plugin-trust-enable` a t=2 s; el log muestra
    `plugins: record saving: opencode-subs-usage enabled=true trusted=…` y `record saved`.
  - `move` al key `subs-usage-go-anchor`: el popover
    `plugin-popover-opencode-subs-usage.subs-usage-go` se abre justo debajo
    (`rect [697, 86, 300, 221]` en ventana 1200×700) con `OpenCode Go`, filas `5h`, `Weekly`,
    `Monthly`, `80% remaining` / `65% remaining` / `39% remaining`, barras verdes y
    `Resets in …`; captura real en `docs/screenshots/session-header-go-popover.png`.
  - Árbol: slot `js:opencode-subs-usage:slot:session.header:header:…` en `order` antes de
    `session-header-context`; anclas `subs-usage-openai-anchor` (OpenAI) y
    `subs-usage-go-anchor` (Go) de 24×24 con anillo `progressCircle` de 18 e icono de 10 centrado.
  - Segunda ejecución: hover sobre `subs-usage-openai-anchor` abre el popover de OpenAI
    (`rect [671, 86, 300, 149]`) con el texto de token-sharing y el enlace
    `https://chatgpt.com/settings/usage`; captura real en
    `docs/screenshots/session-header-openai-unavailable.png`.
- Movimiento del puntero:
  - moverse fuera del anillo cerró el popover (0 nodos `plugin-popover-opencode…` a los ~2 s;
    `script-leave`).
  - moverse desde el anillo al interior del popover lo mantuvo abierto (`script-inside`).

## Verificación de proveedores nuevos (0.2.0)

- `npm run check` en el worktree `feat/official-icons-subscriptions`: 80 tests, 0 fallos.
- Inspección read-only de cadenas del binario `opencode-cli` dev-1481: integraciones nativas
  `openai`, `opencode`, `google-ai-plan` («Sign in with Google (AI Ultra)») y `github-copilot`;
  existencia del proveedor/harness `claude-agent`. No se abrió ni consultó el perfil real.
- Los endpoints remotos de Anthropic/Gemini/Copilot **no se llamaron en vivo** en esta ronda: no
  hay credenciales reales autorizadas para ellos en el perfil aislado y no se quería tocar el perfil
  real; están cubiertos con fixtures/mocks en `test/providers.test.js` y `test/service.test.js`
  (detección offline, opt-in, cabeceras, flujo Gemini, 429/Retry-After, stale y saneado).
- Verificación aislada ejecutada tras los cambios:
  - `scripts/validate.sh` con `opencode-dev` y perfil temporal (TMPDIR en disco con espacio, no
    `/tmp/opencode`) devolvió `validate: OK (rings rendered in isolated fixture session)`; el árbol
    muestra los anclas `subs-usage-openai-anchor` y `subs-usage-go-anchor` antes de
    `session-header-context` y sin iconos rechazados; captura temporal revisada y borrada (sin
    datos personales).
  - Servidor `opencode-cli --print-logs serve` aislado con HOME/XDG/DB vacía y
    `plugins: ["<worktree>"]`, puerto libre y `OPENCODE_SERVER_PASSWORD` temporal: tras la
    activación asíncrona, `POST /api/rpc/subs-usage/get` con auth Basic devolvió HTTP 200 con
    `schema: 1`, `stale: false` y cinco proveedores (`openai`, `opencode-go`, `anthropic`, `gemini`,
    `github-copilot`), todos `unavailable/not-connected` y sin ventanas porque la DB aislada no tiene
    credenciales. El servidor y el directorio temporal se eliminaron al terminar.

## Capturas sintéticas de estados (fixture local)

Para verificar estados que la cuenta real no tenía en ese momento (aviso/crítico, punto rojo,
fila `Resets` con segmentos) se creó un paquete mock temporal fuera del repo con el mismo id/RPC que
devuelve un DTO sintético saneado; la GUI real se cargó con `--plugin-dir` (sin trust) contra un
servidor aislado con ese mock:

- Captura con popover de OpenAI 72/22/60 % + `Resets 3 available` con `Expires in 1d/3d/5d` →
  anillo ámbar, barra ámbar y segmentos azules:
  `docs/screenshots/session-header-critical-warning-synthetic-openai-resets.png`. El fixture mock
  incluye ambos proveedores, así que la cabecera de esa captura muestra también el anillo Go
  crítico (8/25/55 %).
- Captura con popover de Go 8/25/55 % → anillo rojo y punto rojo de alerta; popover con barras
  roja/ámbar/verde y `Resets in 40m` etc.:
  `docs/screenshots/session-header-critical-warning-synthetic-go-alert.png`.

## Revisión de capturas

Las capturas se revisaron visualmente: solo muestran la ventana de Rune con la sesión de prueba
(`workdir`, «Untitled session» o `Subs Usage E2E`), los anillos, textos de cuota y la marca de
tiempo `Updated`; no aparecen tokens, correos, rutas personales ni identificadores de cuenta. La
captura de OpenAI con token-sharing solo contiene la explicación y la URL pública de ajustes de
uso; la captura real con Codex CLI (`session-header-openai-real-codex-cli.png`) solo muestra los
porcentajes y tiempos de reinicio de las ventanas `5h`/`Weekly`, sin IDs ni datos de cuenta.

## Verificación del renombrado a Subs Usage

Tras renombrar el repo/paquete/id a `opencode-subs-usage`, el RPC a `subs-usage` y la variable de
entorno a `OPENCODE_SUBS_USAGE_CODEX_CLI`, se repitió una prueba aislada (servidor
`opencode-cli serve` propio en puerto libre con DB vacía, sin credenciales ni perfil real; Rune live
headless en XDG/`RUNE_DIRS_ROOT` temporales):

- `GET /api/plugin/gui?id=opencode-subs-usage` devolvió el manifiesto
  `<ruta-del-repo>/gui/plugin.toml` y un `revision`.
- `POST /api/rpc/subs-usage/get` respondió con el DTO saneado (ambos proveedores
  `unavailable/not-connected` al no haber credenciales en la DB aislada).
- La card de trust mostró `Enable plugin "Subs Usage"?` y
  `Package · opencode-subs-usage (<ruta-del-repo>)`; el árbol no contenía el nombre antiguo.
- Tras pulsar Enable, el slot se registró como
  `js:opencode-subs-usage:slot:session.header:header:…`, los anclas nuevos
  (`subs-usage-openai-anchor`, `subs-usage-go-anchor`) quedaron antes de
  `session-header-context` y el hover abrió `plugin-popover-opencode-subs-usage.subs-usage-go`.
- `scripts/validate.sh`, `install.sh` (dry-run y apply aislado con carpeta nueva) y
  `scripts/pack.py --fixed-name` (`opencode-subs-usage.zip`) pasaron; la búsqueda de nombres
  antiguos en el árbol de trabajo quedó sin coincidencias salvo el alias legacy de la variable de
  entorno. Las capturas no muestran el nombre del plugin en los popovers (el `title` del host no se
  pinta en dev-1481); el título de sesión visible en
  `session-header-openai-real-codex-cli.png` se actualizó a `Subs Usage E2E`.

## Fondo opaco del popover y parpadeo (verificación aislada)

Fecha: 2026-12-17. Con `--plugin-dir <repo>/gui --scene session` en XDG/`HOME`/`RUNE_DIRS_ROOT`
temporales propios (sin servidor real ni perfil de usuario):

- Captura antes (popover transparente, se leía el texto del chat detrás) y después (tarjeta
  opaca `#242424ff`, token `surface-1`, borde `border-weak`, radio 8 y sombra flotante) en la
  escena fixture con código visible detrás. En el árbol, la raíz del plugin
  `js:opencode-subs-usage:popover:subs-usage-go` pasó de `#00000000` a `#242424ff`; el wrapper del
  host `plugin-popover-opencode-subs-usage.subs-usage-go` sigue transparente y lo cubre la raíz.
- Puente de hover `subs-usage-hover-bridge`: rect `[957, 56, 24, 30]` (anillo Go `[957.16, 56, 24,
  24]` + hueco de 6 pt). Con `--trace`, el popover se montó solo en `t=500 ms` (apertura) y
  `t=4200 ms` (reapertura al volver al anillo) durante: apertura por hover, movimientos repetidos
  del puntero sobre el anillo, paso al contenido del popover y salida al chat (`t=3200 ms`, cierre
  efectivo antes de `t=3500 ms`). Sin el puente, los mismos movimientos recreaban el popover cada
  ~283 ms (cierre 0,25 s + reapertura).
- `--tree-at` a intervalos de 0,1 s entre 0,5 y 2,2 s: abierto en todas las muestras salvo el
  instante de salida real; las señales de tick/refresco sin cambio de estado no reconstruyen nodos
  porque la versión del memo ya no incluye contadores de señal.
- `npm run check`: 80 tests, 80 pass (suite combinada tras integrar proveedores). Las capturas revisadas no contienen tokens, correos, rutas
  personales ni IDs de cuenta; los directorios temporales de prueba se limpiaron.

## Animación de apertura/cierre (verificación aislada)

Fecha: 2026-12-18. Misma escena fixture aislada (`--plugin-dir <repo>/gui --scene session`,
HOME/XDG/`RUNE_DIRS_ROOT` temporales) con un script de hover, cruce dentro del popover, salida y
reapertura:

- `--tree-at`/traza durante la apertura: la raíz `js:opencode-subs-usage:popover:subs-usage-go`
  pasa de `opacity 0.01` y `y=82.04` (offset −4) en `t=500 ms` a valores intermedios
  (`0.648`, `y=84.59` en `t=650 ms`) y `opacity 1`, `y=86` en `t=733 ms` (~160 ms de tween).
- Durante la salida (mover el puntero fuera en `t=3.2 s`): la opacidad baja de forma escalonada
  (`0.966 → 0.874 → 0.741 → … → 0.034`) entre `t=3416 ms` y `t=3533 ms`, y el popover se desmonta
  en `t=3550 ms` tras completar los 9 pasos (~140 ms). El overlay del host se mantiene hasta el
  último paso y `Popover.Close()` se llama al final.
- Sin parpadeo: con el puntero moviéndose sobre el anillo y cruzando anillo→popover→fuera, la traza
  solo registra dos montajes del popover (`t=500 ms` y `t=4200 ms`, la reapertura al volver al
  anillo). Capturas revisadas de la transición (sin datos personales):
  `entry-mid.png` (entrada intermedia) y `exit-mid.png` (salida atenuada).
- `npm run check`: 80 tests, 80 pass (con `OPENCODE_SUBS_USAGE_CODEX_CLI` ausente en el entorno de
  test, como exige el opt-in). Los temporales de verificación se limpiaron.

## Limpieza

Se mataron todos los servidores `opencode-cli` de prueba (trap al salir de cada script), se
eliminaron los directorios temporales con copias de DB (incluida la copia de 600 con credenciales) y
no quedó ningún proceso de prueba ni temporal de este E2E. El repo no contiene copias de DB,
secretos ni node_modules. Esta limpieza cubre solo el E2E de subs-usage: no se tocaron los
artefactos de research previos (extracción/spike en `~/.cache/opencode-research`), ni copias
antiguas de DB ajenas a esta tarea que puedan existir en `/tmp/opencode`; se recomienda al
propietario revisar/borrar esas copias antiguas si no las necesita.