<h1 align="center">Subs Usage</h1>

<p align="center"><strong>La cuota de tus suscripciones, en la cabecera de OpenCode.</strong></p>

<p align="center">
  Un plugin nativo para OpenCode Desktop / Rune con anillos de uso restante y popovers de detalle para
  <strong>OpenAI</strong>, <strong>OpenCode Go</strong>, <strong>Claude</strong>, <strong>Gemini</strong> y
  <strong>GitHub Copilot</strong>.
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licencia: MIT" src="https://img.shields.io/badge/license-MIT-242424?style=flat-square&labelColor=161616"></a>
  <a href="docs/LIMITATIONS.md"><img alt="Linux verificado (Rune headless)" src="https://img.shields.io/badge/platform-Linux%20verificado-242424?style=flat-square&labelColor=161616"></a>
  <a href="gui/plugin.toml"><img alt="Versión 1.0.0" src="https://img.shields.io/badge/version-1.0.0-242424?style=flat-square&labelColor=161616"></a>
  <a href="gui/plugin.toml"><img alt="Contrato de plugins 1.21" src="https://img.shields.io/badge/contract-1.21-242424?style=flat-square&labelColor=161616"></a>
  <a href="https://x.com/javicordero_dev"><img alt="X: @javicordero_dev" src="https://img.shields.io/badge/X-@javicordero__dev-000000?style=flat-square&logo=x&logoColor=white"></a>
</p>

<p align="center">
  <strong>¿Te gusta Subs Usage?</strong><br>
  <a href="https://ko-fi.com/javicordero"><img alt="Apoya su desarrollo en Ko-fi" src="https://img.shields.io/badge/Apoya%20su%20desarrollo%20en%20Ko--fi-242424?style=flat&amp;logo=ko-fi&amp;logoColor=white" height="26"></a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.es.md">Español</a>
</p>

¿Cuántas veces has empezado una sesión y has tenido que abrir otra pestaña para comprobar cuánta cuota te queda? Cada proveedor tiene su panel, su ventana y su hora de reinicio.

Por eso nace **Subs Usage**: un anillo discreto por cada proveedor conectado en la cabecera de la sesión. Al pasar el puntero —o hacer clic— se abre un popover con las ventanas de cuota, el porcentaje restante, la barra de severidad y la cuenta atrás hasta el reinicio.

Sin salir de OpenCode. Sin abrir otras pestañas. Sin copiar tokens al renderer.

[![Cinco pestañas de uso se encogen hasta ser cinco anillos en la cabecera de OpenCode; al pasar por cada uno se ve lo que queda y cuándo se reinicia](docs/media/demo-es.webp)](https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/docs/media/demo-es.mp4)

<p align="center"><sub><a href="https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/docs/media/demo-es.mp4">Ver el vídeo con sonido</a> · 0:17 · MP4</sub></p>

<p align="center"><sub>Recreación animada de la interfaz con datos de ejemplo, sin credenciales reales.</sub></p>

> **Capturas.** Las capturas «reales» se tomaron en un perfil aislado (HOME/XDG/`RUNE_DIRS_ROOT` temporales, servidor y puerto propios), sin tocar el perfil del usuario. Las marcadas como «sintéticas» proceden de un fixture local sin credenciales para enseñar estados que la cuenta de prueba no tenía en ese momento.

| OpenAI no disponible (token-sharing real, perfil aislado) | OpenAI real con Codex CLI opt-in (perfil aislado) |
| --- | --- |
| ![Popover de OpenAI explicando que token-sharing no expone cuota](docs/screenshots/session-header-openai-unavailable.png) | ![Popover real de OpenAI con 1 % restante en 5h y 49 % semanal](docs/screenshots/session-header-openai-real-codex-cli.png) |

| Estados sintéticos: aviso + fila Resets | Estados sintéticos: crítico con punto rojo |
| --- | --- |
| ![Popover sintético de OpenAI con ventana semanal en aviso y fila Resets](docs/screenshots/session-header-critical-warning-synthetic-openai-resets.png) | ![Popover sintético de OpenCode Go con 5h al 8 % y anillo crítico con punto rojo](docs/screenshots/session-header-critical-warning-synthetic-go-alert.png) |

## Características

- **Anillos por proveedor en `session.header`** — Un anillo de 24×24 con el icono de cada proveedor conectado, colocado antes del indicador de contexto nativo del host (slot `order: 9`; el contexto ocupa `order: 10` en dev-1481). Los proveedores no conectados se ocultan; si no hay ninguno visible se muestra un anillo neutro discreto (`aria.noProviders`).
- **Estados de un vistazo** — Verde (sano, > 30 % restante), ámbar (aviso, ≤ 30 %), rojo (crítico, ≤ 10 % o ventana limitada) y gris neutro (cargando, sin datos, no disponible o error). En estado crítico o limitado aparece además un punto rojo superpuesto en el anillo. Los datos obsoletos conservan su porcentaje, pero el anillo se atenúa, lleva un punto ámbar y su etiqueta accesible indica «(últimos datos conocidos)».
- **Popover de detalle** — Una fila por ventana (`5h`, `Daily`/`Diario`, `Weekly`/`Semanal`, `Monthly`/`Mensual`, y variantes con scope como `Diario · Pro`, `Semanal · Opus` o `Mensual · Créditos de uso`) con porcentaje restante, barra de severidad y `Resets in …`/`Se reinicia en …`, además de `Updated …`/`Actualizado …` o el aviso de datos obsoletos. En OpenAI puede aparecer la fila `Resets`/`Reinicios` con créditos de reinicio disponibles y sus expiraciones.
- **Proveedores soportados** — OpenAI/ChatGPT, OpenCode Go, Claude (Anthropic), Gemini (Google) y GitHub Copilot. Ver la tabla de proveedores más abajo.
- **Sin fondos ni CSS propios** — La UI usa solo nodos `@opencode/ui` y tokens semánticos del tema, así que respeta el tema claro/oscuro del host. El popover se pinta sobre `surface-1` opaco, con borde y sombra del tema.
- **Animación de apertura y cierre** — El popover entra en ~160 ms y sale en ~140 ms (fundido + desplazamiento vertical de 4 pt). Con `reduce-motion` se mantiene el fundido sin desplazamiento. Al cerrar el host (Escape/scrim) el desmontaje es inmediato y los temporizadores se limpian.
- **Privacidad por diseño** — Las credenciales y las peticiones de red viven solo en el servidor; la GUI únicamente recibe un DTO saneado por el RPC `subs-usage`. Ver [Seguridad y privacidad](#seguridad-y-privacidad).
- **Caché y robustez** — Snapshot con TTL de 60 s y single-flight; proveedores opt-in con caché propia de 5 min y backoff de 429 acotado a 5–60 min (respeta `Retry-After` dentro del rango); último dato bueno (`stale`) solo ante errores transitorios; refresco periódico solo con la ventana enfocada, refresco no forzado al abrir un popover (sigue aplicando el TTL) y reintentos con backoff si el RPC aún no está disponible.
- **Comprobación de actualizaciones in-app** — Página de ajustes **Subs Usage** (y comando **Ajustes de Subs Usage** en la paleta) con una fila **Buscar actualizaciones**. Solo se ejecuta a demanda: nunca comprueba al arrancar. En Linux permite descargar el zip fijo de la release y `SHA256SUMS`, verificar el hash y el contenido del paquete, pedir confirmación, hacer copia de seguridad del plugin instalado, ejecutar el instalador y restaurar la copia si falla. En otras plataformas solo ofrece las notas de la versión para instalar a mano. Tras instalar hay que reiniciar OpenCode/Rune y aceptar **Enable** de nuevo.
- **Internacionalización** — Catálogos `en`/`es` paritarios, con números, fechas y cuentas atrás formateados según el idioma del host.

### Proveedores

| Proveedor | Detección | Ventanas | Consulta de uso | Verificación |
| --- | --- | --- | --- | --- |
| **OpenAI/ChatGPT** | Conexión activa (`openai`/`codex`/`chatgpt`) | `5h`, `Weekly`, `Monthly` (30 d o `Monthly · Credit limit`) + `Resets` | Token-sharing y API key: no disponible, **sin red**. OAuth legacy (`chatgpt-browser`/`chatgpt-headless`): automática. Fallback Codex CLI: opt-in `OPENCODE_SUBS_USAGE_CODEX_CLI=1`. | Go real y OpenAI real vía Codex CLI verificados en vivo (perfil aislado, 2026-12-17); OAuth legacy dentro de Rune cubierto con mocks, login en vivo pendiente. |
| **OpenCode Go** | Conexión activa (`opencode`/`opencode-go`) | `5h`, `Weekly`, `Monthly` | Automática con la credencial activa. | Verificado en vivo (perfil aislado). |
| **Claude (Anthropic)** | Offline con `active()` (`anthropic`/`claude`/`claude-agent`) | `5h`, `Weekly`, `Weekly · <modelo>`, `Monthly · Usage credits` | Solo con `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` y OAuth activo. | Cubierto con fixtures/mocks; no verificado en vivo. |
| **Gemini (Google)** | Offline con `active()` (`google-ai-plan`/`google-gemini-cli`/`google`/`gemini`) | Code Assist: `Daily · <tier>` (`Pro`/`Flash`/`Flash Lite` o `modelId`); AI Ultra: sin ventana | Solo con `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` y OAuth activo (Code Assist). | AI Ultra sin endpoint público; cubierto con fixtures/mocks, no verificado en vivo. |
| **GitHub Copilot** | Offline con `active()` (`github-copilot`/`copilot`) | `Monthly` (AI credits/premium) / `Monthly · Chat` | Solo con `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` y OAuth activo. | Cubierto con fixtures/mocks; no verificado en vivo. |

## Instalación

> **Distribución.** `package.json` es `"private": true` y el plugin no se distribuye en npm; la instalación se hace desde el repositorio (previsto en GitHub: [https://github.com/javicordero/opencode-subs-usage](https://github.com/javicordero/opencode-subs-usage)). La instalación real en un perfil debe hacerla su propietario con `--apply`; el instalador es dry-run por defecto.

### Requisitos

- OpenCode Desktop / Rune con contrato Psychoscript **1.21** y plugin de servidor con RPC (`ctx.rpc.register`). Verificado en **OpenCode Dev `0.0.0-dev-1481`** (Linux). Ver [Compatibilidad](#limitaciones-y-compatibilidad).
- `node`/`npm` solo para desarrollo y tests; el runtime no tiene dependencias npm externas (`typescript` es `devDependency`).
- `python3` para `scripts/install.sh` (lee `package.json`) y `scripts/pack.py`.

### Usar tu agente de IA

Copia y pega este prompt en tu agente, cambiando la ruta por la de tu copia local:

```text
Instala el plugin Subs Usage para OpenCode Desktop / Rune desde /ruta/a/opencode-subs-usage usando scripts/install.sh. Primero enséñame el dry-run y pídeme confirmación antes de usar --apply. Conserva mi configuración existente. Cuando termines, dime que reinicie OpenCode y acepte el aviso Enable.
```

### Instalación manual

Desde la copia local del repositorio:

```bash
cd /ruta/a/opencode-subs-usage

# 1) Dry-run (comportamiento por defecto): muestra qué copiaría y no escribe nada
bash scripts/install.sh --dry-run

# 2) Instalación real en tu perfil (pide confirmación antes de ejecutarla)
bash scripts/install.sh --apply

# Variantes útiles
bash scripts/install.sh --data /ruta/a/config/opencode --apply   # perfil aislado o de pruebas
bash scripts/install.sh --force --apply                          # actualizar in-place sin tocar plugin-data ni DBs
```

El instalador copia el payload de runtime (`package.json`, `src/`, `gui/`, `LICENSE` y `README.md`) a `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/opencode-subs-usage`, donde `opencode-cli` lo autodescubre. Nunca copia `test/`, `docs/`, `types/`, `node_modules/`, bases de datos ni credenciales; `--force` solo elimina obsoletos dentro de la carpeta del plugin.

**Alternativa por configuración:** añade la **ruta del directorio** del repositorio a la lista `plugins` de `opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/ruta/a/opencode-subs-usage"]
}
```

### Activar en Rune

Reinicia OpenCode / Rune. La primera vez Rune mostrará **«Enable plugin "Subs Usage"?»**: acepta **Enable**.

- El plugin GUI declara `server-write` (necesaria para `Server.RpcAsync`), `network` (solo la comprobación manual de actualizaciones y la descarga fija de la release, nunca al arrancar) y `process` (solo los comandos locales del actualizador en Linux: hash, unzip, backup e instalación). **No** pide `secrets`.
- El consentimiento se liga al SHA-256 de `gui/`. Cualquier cambio en `gui/*` o una versión nueva vuelve a pedir **Enable**; los cambios solo en `src/` los recarga el servidor por watcher.
- Comprobación aislada de la GUI: `bash scripts/validate.sh /ruta/a/opencode-dev`.
- Para usar el fallback de Codex CLI (opcional), exporta `OPENCODE_SUBS_USAGE_CODEX_CLI=1` en el entorno del servidor/sidecar **antes** de arrancarlo; en un lanzador `.desktop` de Linux puedes añadirlo al `Exec` tras hacer copia de seguridad (ver [docs/INSTALL.md](docs/INSTALL.md)).

Guía completa, desinstalación y notas del lanzador en [docs/INSTALL.md](docs/INSTALL.md).

## Configuración

### Variables de entorno

Deben definirse en el entorno del **proceso servidor/sidecar** antes de arrancarlo; no se leen de `opencode.json` ni de la GUI. El valor debe ser exactamente `1`. Cambiarlas requiere reiniciar el servidor.

| Variable | Efecto |
| --- | --- |
| `OPENCODE_SUBS_USAGE_CODEX_CLI=1` | Activa el fallback de **solo lectura** de OpenAI a `$CODEX_HOME/auth.json` o `~/.codex/auth.json` (Codex CLI). Apagado por defecto. Comprueba el `exp` del token; si caducó devuelve `codex-cli-token-expired` sin red. Nunca escribe ni refresca el fichero. |
| `OPENCODE_SUBS_QUOTA_CODEX_CLI=1` | Alias deprecado de la anterior. Si ambas están definidas, gana `OPENCODE_SUBS_USAGE_CODEX_CLI`. |
| `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` | Activa la consulta remota de uso de Claude (`5h`, `Weekly`, `Weekly · <modelo>` y `Monthly · Usage credits` si están presentes) con una conexión OAuth activa. |
| `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` | Activa la consulta remota de uso de Gemini en Code Assist (`Daily · <tier>`, peor bucket de cada tier) con una conexión OAuth activa. |
| `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` | Activa la consulta remota de uso de GitHub Copilot (`Monthly` o `Monthly · Chat`) con una conexión OAuth activa. |

Claude, Gemini y GitHub Copilot detectan la conexión **sin red** aunque el flag esté apagado; con una conexión válida muestran el anillo neutro y un motivo `*-usage-opt-in-off`, salvo `google-ai-plan` (Google AI Ultra), que devuelve `gemini-ai-plan-usage-unavailable` con o sin flag. Con API key o conexión `env` nunca se llama a red (`not-connected` o `*-api-key-unsupported`).

### OpenAI: cómo ver cuota real

La credencial habitual «Sign in with ChatGPT» (`chatgpt-token-sharing`) y las API keys **no exponen cuota** de ChatGPT: el backend de ChatGPT responde 401 `no_matching_rule` y el JWT de token-sharing no incluye `chatgpt_account_id`. En ese caso Subs Usage no llama a red por defecto: devuelve `unavailable`, deja el anillo gris neutro y muestra una explicación con el enlace informativo a `https://chatgpt.com/settings/usage`.

Vías para ver cuota real:

1. **OAuth legacy de Codex en Rune (recomendada).** Ve a **Settings › Providers › OpenAI** y elige **Codex device code (legacy)** (o **Codex browser (legacy)**) y asegúrate de que esa conexión queda **activa**. El plugin solo usa la conexión activa de OpenCode y no cambia de cuenta silenciosamente. Esta vía está soportada y cubierta con mocks/fixtures; el login real dentro de Rune sigue pendiente de verificación en vivo.
2. **Fallback Codex CLI (opt-in, solo lectura).** Instala Codex CLI, ejecuta `codex login` y arranca Rune/servidor con `OPENCODE_SUBS_USAGE_CODEX_CLI=1`. **Riesgo:** puede mostrar la cuota de la cuenta con la que hiciste `codex login` aunque la conexión activa de OpenCode sea token-sharing, API key u otra cuenta, porque el plugin no puede comparar cuentas. Verificado en vivo el 2026-12-17 con `@openai/codex` `0.178.0` en un perfil aislado: RPC `status: "ok"` con `5h` (~1 % restante) y `Weekly` (~49 %), y captura real arriba.

También puedes conectar Codex desde la CLI de OpenCode, contra el mismo servicio que usa Rune (usa el binario de tu instalación: `opencode` u `opencode-cli`):

```bash
opencode auth login openai --method chatgpt-browser   # o --method chatgpt-headless
opencode auth list                                   # comprobar la conexión creada
opencode auth switch openai                          # dejarla activa si hace falta
```

- `chatgpt-headless` usa device code en `https://auth.openai.com/codex/device`. Si tu cuenta de ChatGPT tiene desactivado el inicio de sesión por código de dispositivo para Codex, la página avisa de que lo habilites en los ajustes de seguridad y no deja continuar: actívalo o usa `chatgpt-browser`.
- `chatgpt-browser` abre el OAuth en el navegador con callback en `localhost:1455` (o `1457`): el puerto debe estar libre.
- Si el servidor de OpenCode se reinicia a mitad del flujo, la autorización falla con `ECONNREFUSED`; repite el comando.

Pasos exactos, advertencias y límites en [docs/OPENAI.md](docs/OPENAI.md).

### Claude, Gemini y GitHub Copilot

La consulta remota es opt-in por proveedor. Los endpoints son APIs OAuth internas/no documentadas y **no se han verificado en vivo** contra cuentas reales en esta ronda; están cubiertos con fixtures/mocks y cualquier deriva degrada a estados honestos sin inventar porcentajes:

- **Claude:** `api.anthropic.com/api/oauth/usage`; puede devolver 429 agresivos. Admite `5h`, `Weekly`, `Weekly · <modelo>` (Fable, Opus, Sonnet…) y `Monthly · Usage credits` cuando el endpoint los expone. No se leen `~/.claude/.credentials.json` ni el Keychain de macOS.
- **Gemini:** `loadCodeAssist` + `retrieveUserQuota` de Code Assist; las cuentas consumer de Gemini CLI/Code Assist están retiradas (18 de junio de 2026) y pueden devolver `gemini-not-eligible`. La integración `google-ai-plan` (Google AI Ultra) usa una asignación mensual compartida sin endpoint público de uso y devuelve `gemini-ai-plan-usage-unavailable` sin llamar a red. No se lee `~/.gemini/oauth_creds.json`.
- **GitHub Copilot:** API interna `api.github.com/copilot_internal/user`; solo `github.com` (sin GitHub Enterprise), algunos planes devuelven `copilot-unlimited-credits` o `copilot-plan-only`, y si no hay datos `copilot-no-data`. No se lee `~/.config/github-copilot`.

Detalles y motivos completos en [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Uso

Abre una **sesión** (el slot `session.header` solo existe en la vista de sesión, no en Home ni en drafts):

- **Hover** sobre un anillo: abre su popover debajo. Si mueves el puntero hacia el popover, sigue abierto; al salir del área se cierra con 0,25 s de retraso.
- **Clic o Enter** sobre el anillo: alterna el popover. **Escape** o el cierre del host (scrim) lo cierra. Los atributos de foco/teclado están presentes, pero la activación por teclado no se pudo ejercitar con el harness headless.
- **Anillo crítico:** punto rojo superpuesto. **Anillo obsoleto:** anillo atenuado con punto ámbar; el popover muestra el aviso de datos obsoletos y la última hora de actualización. **Sin proveedores conectados:** anillo neutro discreto sin popover.
- Las ventanas mostradas dependen del proveedor (ver la tabla de proveedores). En Gemini se muestra el peor bucket de cada tier como `Diario · Pro`, `Diario · Flash`, etc.; en Copilot la cuota premium como `Mensual` (o `Mensual · Chat` si solo hay datos de chat); Claude muestra `5h`, `Semanal`, opcionalmente `Semanal · <modelo>` y `Mensual · Créditos de uso`.

### Actualizar el plugin desde Rune

Abre **Ajustes → Subs Usage** (o ejecuta **Ajustes de Subs Usage** en la paleta de comandos) y usa la fila **Buscar actualizaciones**:

1. **Comprobar** compara la versión instalada (`1.0.0`) con el `package.json` publicado. No se ejecuta nada al arrancar.
2. Si hay una versión nueva en Linux, **Descargar** baja `opencode-subs-usage.zip` y `SHA256SUMS` de la última release y verifica el hash SHA-256, la seguridad del archivo y el manifiesto/ficheros obligatorios.
3. **Listo para instalar** muestra la ruta de la copia de seguridad y espera a **Instalar**. **Cancelar** vuelve a «disponible» sin tocar nada. Si falla, se restauran los ficheros anteriores; si la restauración también falla, el aviso conserva la ruta de la copia para recuperarla a mano.
4. Reinicia OpenCode (menú Restart o cerrar y reabrir Rune) y acepta otra vez **«Enable plugin "Subs Usage"?»**, porque el hash de confianza de `gui/` cambió.

La copia se guarda en `<App.PluginDataDir()>/backups/<versión>-<timestamp>` (la ruta aparece en la fila de confirmación). La instalación in-app requiere la instalación por autodescubrimiento en `<config>/plugins/opencode-subs-usage` y herramientas estándar de Linux (`bash`, `base64`, `sha256sum`, `unzip`, `find`, `cp`, `mkdir`, `chmod`, `python3`). En Windows/macOS, o si se carga desde otro directorio, la fila ofrece el enlace a las notas de la versión para instalar a mano. Ver [docs/INSTALL.md](docs/INSTALL.md).

## Seguridad y privacidad

- **Credenciales solo en el servidor.** El servidor (`src/`) es el único proceso que lee credenciales con `ctx.integration.connection.active/resolve` y hace peticiones a los proveedores de cuota. La GUI (`gui/`) no usa `Secrets`, `/api/credential` ni `Server.RequestAsync`; los datos de cuota solo llegan por `Server.RpcAsync("subs-usage", "get", …)`. `Http.FetchAsync` y `Process` quedan limitados a los módulos del actualizador a demanda (URLs fijas de GitHub; comandos locales de hash/unzip/backup/instalación en Linux) y nunca se usan al arrancar.
- **DTO saneado.** `src/dto.js` reconstruye cada objeto campo a campo con lista blanca y `src/rpc.js` lo valida con Standard Schema. Tokens, refresh tokens, API keys, emails, `orgID`, `accountID`, `clientID` y cuerpos de error de proveedores nunca salen del servidor ni se registran en logs.
- **Resolución mínima de credenciales.** `active()` no refresca tokens. Solo se aceptan conexiones `type: "credential"`; las conexiones `env` o sin tipo válido se filtran y quedan `not-connected`. Las clasificaciones sin red de OpenAI se cachean 5 min por identidad de conexión.
- **Ojo con `resolve()`.** Según la política de OpenCode, `connection.resolve()` **puede refrescar y persistir un OAuth caducado**. El plugin lo minimiza con TTL de 60 s, single-flight por proceso, caché de 5 min en los opt-in y sin `resolve()` cuando no hace falta, pero no promete que no provoque refrescos ni coordina varias ventanas/procesos del servidor.
- **Red acotada.** URLs fijas, `redirect: "error"`, timeout de 10 s y tope de 256 KB aplicado **durante** la lectura (Content-Length + stream con cancelación/abort). Los errores 401/403, peticiones rechazadas y datos inválidos limpian el último dato bueno; solo los fallos transitorios (red, timeout, 5xx/408/425, 429) conservan `stale`. El actualizador usa URLs fijas propias de GitHub: GET de comprobación con timeout de 5 s y tope de 4096 bytes, y descarga con timeout de 60 s del zip fijo de la release y `SHA256SUMS` (≤ 64 MiB / 4 KiB).
- **Opt-in y ficheros locales.** Claude/Gemini/Copilot no consultan red sin su flag ni leen ficheros de credenciales de sus CLIs. El fallback de Codex CLI es solo lectura con opt-in explícito, no refresca `auth.json` y puede mezclar cuentas. La GUI solo abre `https://chatgpt.com/settings/usage` (igualdad exacta) y URLs de notas bajo `https://github.com/javicordero/opencode-subs-usage/releases/`.
- **Instalación y actualización seguras por defecto.** `scripts/install.sh` es dry-run salvo `--apply`, no eleva privilegios, valida rutas sin seguir symlinks y solo modifica la carpeta del plugin. Rune pide **Enable** y liga el consentimiento al hash SHA-256 de `gui/`; no hay autoactualización. El actualizador manual exige confirmación, verifica SHA-256 y el contenido del archivo/manifiesto, hace copia antes de sustituir y restaura si falla; la instalación in-app solo está en Linux.

Más detalle en [docs/SECURITY.md](docs/SECURITY.md).

## Limitaciones y compatibilidad

- **Host:** contrato Psychoscript **1.21**, probado en **OpenCode Dev `0.0.0-dev-1481`** (Linux). No se garantiza compatibilidad con 1.20 ni con builds futuras sin verificar; `session.header`, `Popover` y `Server.RpcAsync` son APIs experimentales de una build `dev`.
- **Plataformas verificadas:** solo Linux con Rune headless aislado (`--plugin-dir`/`--live`). No se ha probado en ventana real Wayland/X11, ni en Windows/macOS, ni con la app Rune real del usuario.
- **Alcance de UI:** cabecera + popover más la página de ajustes **Subs Usage** y el comando de paleta (comprobación/instalación manual de actualizaciones). No hay comando `/quota`, panel de cuota aparte ni saldos/importes de créditos (solo porcentajes de cuota); tampoco anillos concéntricos por ventana. Las variantes por modelo solo aparecen como filas con scope (p. ej. `Semanal · Opus` o `Diario · Pro`).
- **Actualizador:** solo a demanda (sin comprobaciones al arrancar ni en segundo plano); descarga/instalación in-app solo en Linux y solo para la instalación autodescubierta en `<config>/plugins/opencode-subs-usage`; en el resto de casos ofrece el enlace a las notas de la versión. La verificación del hash depende del mismo origen HTTPS/GitHub (sin firma separada), requiere una release con `opencode-subs-usage.zip` y `SHA256SUMS`, y no se ha probado contra una release real de GitHub (cubierto con `Http`/`Process` simulados). La carpeta temporal de descarga no se limpia automáticamente; tras instalar hay que reiniciar y aceptar **Enable**.
- **OpenAI:** token-sharing y API key no dan cuota; el login legacy dentro de Rune está pendiente de verificación en vivo; el fallback Codex CLI puede mezclar cuentas; la fila `Resets` real está pendiente (el payload real observado no traía créditos de reinicio y solo está cubierta con fixtures/capturas sintéticas).
- **Claude, Gemini y GitHub Copilot:** sus endpoints remotos no se han verificado en vivo; son APIs internas/no documentadas y pueden cambiar. Gemini puede devolver `gemini-not-eligible` (Code Assist) o `gemini-ai-plan-usage-unavailable` (Google AI Ultra); Copilot no soporta GitHub Enterprise y puede devolver `copilot-unlimited-credits`, `copilot-plan-only` o `copilot-no-data`.
- **Servidores remotos:** los plugins GUI se cargan solo desde el sidecar local del servidor; si el servidor activo es remoto, el plugin de servidor debe estar instalado en ese servidor para responder al RPC.
- **Fecha/ventanas:** las capturas muestran valores momentáneos que dependen de la cuenta y del momento.

Lista completa en [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Desarrollo y tests

```bash
npm ci            # instala solo typescript (devDependency)
npm run check     # tsc --noEmit + node --test
npm test          # solo node --test (164 tests en la salida actual)
```

- Los tests usan `node:test` con mocks y fixtures sintéticos, sin red real ni credenciales: parseo de Go/wham/Anthropic/Gemini/Copilot, token-sharing/API key sin red, Codex CLI opt-in y caducidad, detección offline, flags opt-in, caché de 5 min, 429/`Retry-After`/`stale`, `http.js` (GET/POST, stream, límite de 256 KB, timeout), saneado del DTO, esquemas RPC, paridad i18n `en`/`es`, contrato estático contra `types/`, render/controlador GUI con mocks y flujo/IO/render de ajustes del actualizador con servicios simulados.
- `types/` contiene la copia congelada del contrato 1.21 del host.
- `bash scripts/validate.sh /ruta/a/opencode-dev` hace un smoke headless aislado con `--plugin-dir` sobre una sesión fixture y comprueba que los dos anillos base (`openai`/`opencode-go`) quedan antes de `session-header-context` y sin iconos rechazados.
- `python3 scripts/pack.py --output /ruta/a/pkg.zip --fixed-name` genera el zip determinista de runtime y, con `--fixed-name`, también `opencode-subs-usage.zip` y `SHA256SUMS`. El plugin no se distribuye en npm; estos archives están pensados para publicarse como release del repositorio.
- Los E2E se ejecutan siempre con `HOME`, XDG y `RUNE_DIRS_ROOT` temporales y un `opencode-cli serve` propio en puerto libre; nunca contra el perfil real. Metodología y evidencia en [docs/E2E.md](docs/E2E.md). Si el directorio temporal por defecto tiene cuota limitada, usa `TMPDIR`.

## Documentación

- [Instalación](docs/INSTALL.md)
- [Arquitectura](docs/ARCH.md)
- [Proveedores (Claude, Gemini y GitHub Copilot)](docs/PROVIDERS.md)
- [Configurar OpenAI y cuota real](docs/OPENAI.md)
- [Seguridad](docs/SECURITY.md)
- [Limitaciones y compatibilidad](docs/LIMITATIONS.md)
- [Verificación E2E](docs/E2E.md)
- [Análisis de plugins de referencia](docs/research.md)
- [Media de la demo](docs/media/README.md)

## Autor

Creado y mantenido por Javier Cordero.

Sígueme para nuevos proyectos, desarrollo de software y experimentos con IA.

[GitHub](https://github.com/javicordero) · [X / Twitter](https://x.com/javicordero_dev) · [LinkedIn](https://www.linkedin.com/in/javier-cordero-toscano/)

## Licencia y marcas

[MIT](LICENSE)

Copyright (c) 2026 opencode-subs-usage contributors. Los plugins de referencia analizados en `docs/research.md` son también MIT; la implementación es propia y no se copió código propietario.

**Marcas y terceros.** OpenAI, ChatGPT y el símbolo Blossom son marcas de OpenAI; OpenCode es marca de su titular; Anthropic/Claude, Gemini y GitHub Copilot son marcas de sus respectivos titulares. Se usan solo para identificar los servicios; este es un plugin independiente y no está afiliado a esos titulares. Los iconos de `gui/icons/` son SVG monocromos estáticos con `currentColor`: Blossom oficial de OpenAI (2025, recortado al símbolo; fuente Wikimedia Commons / OpenAI brand kit), logo oficial de OpenCode (proporción 4:5 centrada en 24×24, dos tonos con `fill-opacity`) y paths públicos de Simple Icons adaptados para Anthropic, Gemini y Copilot. Fuentes y detalles en [docs/PROVIDERS.md](docs/PROVIDERS.md).

**Nota sobre el nombre.** El nombre actual del repositorio, paquete e id es `opencode-subs-usage`; el nombre visible es «Subs Usage» y el id RPC es `subs-usage`. Sustituye al nombre provisional anterior `opencode-subs-quota` («Subs Quota»). Cualquier cambio en `gui/*` cambia el hash de confianza y Rune vuelve a pedir Enable.

Un plugin independiente y open source para OpenCode Desktop.
