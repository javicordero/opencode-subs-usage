# AGENTS.md — guía para contribuyentes y agentes

Este repositorio es un plugin **nuevo y local** para OpenCode Desktop / Rune. El nombre actual es
`opencode-subs-usage` (repo, paquete npm e id de plugin), el nombre visible «Subs Usage» y el id
RPC `subs-usage`; sustituye al nombre provisional anterior. No renombrar sin coordinación (ver
README).

## Reglas importantes

- **No tocar nunca** el perfil real del usuario (`~/.config/opencode`,
  `~/.local/share/rune-opencode*`, bases de datos reales, tokens, servicio real) desde tests,
  scripts o pruebas. Todo E2E va con `HOME`, XDG y `RUNE_DIRS_ROOT` aislados y puerto libre.
- **No publicar** en npm/GitHub ni hacer `git push` salvo petición explícita del propietario. No
  hacer commit de secretos, tokens, copias de `opencode.db`, capturas con datos personales,
  `node_modules/` ni `dist/`.
- **Credenciales solo servidor**: `ctx.integration.connection.active/resolve` únicamente en `src/`.
  La GUI (`gui/`) no puede usar `Secrets`, `/api/credential` ni `Server.RequestAsync`; los datos de
  cuota solo llegan por `Server.RpcAsync("subs-usage", "get", …)`. `Http.FetchAsync` y `Process`
  quedan limitados a los módulos del actualizador in-app (`gui/src/updates.js`,
  `gui/src/update-flow.js`, `gui/src/update-io.js`), solo a demanda y con las URLs fijas de GitHub;
  nunca al arrancar. No loguear tokens, emails, `orgID`, `accountID` ni cabeceras de autorización.
- **Actualizador**: comprobación manual únicamente (nada al arrancar); en Linux descarga el zip fijo
  `opencode-subs-usage.zip` + `SHA256SUMS` de la última release, verifica SHA-256/archivo/manifiesto,
  pide confirmación y hace backup en `<App.PluginDataDir()>/backups/` antes de ejecutar
  el `install.sh` extraído con `--apply`; restaura si falla. Otras plataformas solo abren notas de
  la release. La versión local (`gui/src/updates.js`) debe coincidir con `gui/plugin.toml` y
  `package.json`. Tras instalar, reiniciar y volver a aceptar Enable.
- **DTO saneado**: todo lo que sale por RPC pasa por `sanitizeSnapshot`/`sanitizeProvider` en
  `src/dto.js` (lista blanca) y por el esquema de `src/rpc.js`. No añadir campos passthrough ni
  devolver cuerpos de error de proveedores. Los motivos son códigos (`reason.*`) con copy en ambos
  locales.
- **OpenAI token-sharing**: con `chatgpt-token-sharing` o API key **no** se llama a red por
  defecto; se devuelve `unavailable` con motivo. No inventar porcentajes. El fallback de solo
  lectura a `~/.codex/auth.json` es **opt-in** (`OPENCODE_SUBS_USAGE_CODEX_CLI=1`, apagado por
  defecto; alias deprecado `OPENCODE_SUBS_QUOTA_CODEX_CLI`, y si ambos están definidos gana la
  variable nueva) y puede mezclar cuentas: mantenerlo desactivado salvo petición explícita y no
  exponer tokens/account ids. El lector de `auth.json` acepta `tokens.id_token` y comprueba `exp`
  (devuelve `codex-cli-token-expired` sin red si caducó); nunca escribe/refresca el fichero.
- **Conexiones OpenAI**: solo se usa la conexión activa (`type: "credential"`); no se cambia de
  cuenta ni se usan conexiones legacy inactivas. Una conexión OAuth legacy activa
  (`chatgpt-browser`/`chatgpt-headless`, distinta de token-sharing) con `accountID` es vía
  válida para `wham/usage`; no se elige entre varias ni se busca una legacy inactiva. Filtrar
  conexiones `env`/sin tipo válido y no tratarlas como OAuth. Ver `docs/OPENAI.md` para la
  configuración práctica.
- **Proveedores opt-in**: Claude/Gemini/GitHub Copilot solo consultan red con
  `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1`, `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` y
  `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` (sin alias antiguos); detección offline con `active()`,
  credenciales solo en servidor y caché propia de ≥5 min. Ver `docs/PROVIDERS.md`.
- **Credenciales**: separar `active()` de `resolve()`; no llamar a `resolve()` si no hace falta
  (p. ej. `active().method === "key"` en OpenAI), cachear clasificaciones sin red según
  `CREDENTIAL_CLASSIFICATION_CACHE_TTL_MS` y recordar que `resolve` puede refrescar OAuth en el
  host. No afirmar en docs que “no se refrescan tokens”.
- **Stale**: solo se conserva último dato bueno en errores transitorios (`TRANSIENT_REASONS`:
  red/timeout/5xx/429). 401/403, peticiones rechazadas e inválidos limpian `lastGood`.
- **HTTP**: el tope de 256 KB se aplica durante la lectura (`Content-Length` + stream reader +
  cancel/abort), nunca después de `response.text()`; añadir tests en `test/http.test.js` si se
  toca.
- **Contrato y APIs**: la GUI declara `contract = "1.21"` (dev-1481). `@opencode/plugin` significa
  cosas distintas en servidor (ESM, `Rpc.define`/`setup`) y en Rune (Psychoscript CJS,
  `defineWindow`, `require("@opencode/ui")`). No mezclar imports. `Rpc.define` necesita `events: {}`.
  El `key` de `AddSlot` raíz lo pisa el host; el `anchorKey` del popover va en un hijo
  (`subs-usage-*-anchor`). `task.delay` usa segundos y el cierre diferido del hover es 0.25 s.
- **UI**: solo nodos `@opencode/ui` y tokens semánticos del tema; nada de CSS/colores hardcodeados
  ni HTML. Iconos propios en `gui/icons/*.svg` con `currentColor`, sin scripts/href.
- **i18n**: `gui/locales/en.json` y `es.json` deben tener exactamente las mismas claves en el mismo
  orden, placeholders iguales y ningún valor vacío; toda cadena visible va por `I18n.T`/`format.t`.
  Los códigos de `src/constants.js` (`REASON_CODES`) necesitan `reason.<code>` en ambos idiomas.
- **Versiones/ids sincronizados**: `package.json` (`name`, `version`, `exports`), `gui/plugin.toml`
  (`id`, `version`, `contract`, `capabilities`) y `src/constants.js` (`PACKAGE_NAME`,
  `SERVER_PLUGIN_ID`, `PLUGIN_VERSION`, `RPC_ID`). `gui/package.json` debe seguir siendo CommonJS
  para tests. `test/contract.test.js` lo comprueba.
- **Capabilities**: `gui/plugin.toml` declara `["server-write", "network", "process"]`; `network`
  y `process` son solo para el actualizador manual en Linux. No añadir `secrets` ni ampliar
  capabilities sin justificarlo y sin cambiar docs/tests.
- **Cambios en `gui/*` cambian el hash de trust** de Rune (volverá a pedir Enable). Documentarlo en
  la entrega.
- **Popover/cleanup**: el tick de 30 s comprueba `Popover.IsOpen` y limpia estado si el host cerró
  el popover (Escape/scrim); al abrir otro proveedor solo se cierra el popover propio si sigue
  abierto; `ctx.Disposing` cancela timers/ticks y cierra el popover propio. `AddPopover.title` pasa
  por `I18n` (`popover.title`).
- **Higiene**: no commitear `*.db`, `*.sqlite*`, `opencode.db*`, `auth.json`, `*.tmp` (están en
  `.gitignore`); usar `test/gui-render.test.js`/`test/http.test.js` para regresiones.

## Estructura

- `package.json`, `tsconfig.json`, `types/` (contrato 1.21 congelado).
- `src/` — servidor ESM (`server.js`, `rpc.js`, `handlers.js`, `service.js`, `dto.js`, `http.js`,
  `credentials.js`, `constants.js`, `providers/`).
- `gui/` — GUI Psychoscript CJS (`plugin.toml`, `init.js`,
  `src/{header,popover,format,model,controller,constants,settings,updates,update-flow,update-io}.js`,
  `locales/`, `icons/`, `package.json`). `init.js` solo cablea; la lógica de estado/hover/popover
  vive en `controller.js` y se testea con mocks en `test/gui-render.test.js`; ajustes y actualizador
  se testean en `test/settings.test.js`, `test/updates.test.js`, `test/update-flow.test.js` y
  `test/update-io.test.js`.
- `test/` — `node:test` puro con mocks/fixtures sintéticos (`test/support/helpers.js`).
- `scripts/` — `install.sh` (dry-run por defecto), `pack.py`, `validate.sh`.
- `docs/` — `ARCH.md`, `INSTALL.md`, `LIMITATIONS.md`, `SECURITY.md`, `OPENAI.md`,
  `research.md`, `E2E.md`, `screenshots/`.

## Comandos

```bash
npm ci
npm run check          # tsc --noEmit + node --test (164 tests en la salida del runner)
npm test
bash scripts/validate.sh /ruta/a/opencode-dev   # smoke headless aislado (usar TMPDIR si /tmp tiene cuota)
python3 scripts/pack.py --output /tmp/.../pkg.zip --fixed-name
bash scripts/install.sh --dry-run
```

No hace falta `npm install` de runtime: `typescript` es la única devDependency. No añadir
dependencias externas sin necesidad.

## Probar en aislado (resumen)

- Servidor: `opencode-cli --print-logs serve --hostname 127.0.0.1 --port <libre>` con XDG/HOME
  propios y `opencode.json` con `"plugins": ["/ruta/al/repo"]`; esperar a que
  `POST /api/rpc/subs-usage/get` responda (la activación es asíncrona ~1–2 s).
- Rune: `opencode-dev --live --realtime --harness-writes --session <id> --script <json> --snap
  <png> --tree <json> --at 5.5 --size 1200x700 --theme dark` con `OPENCODE_SERVER_URL` y
  `OPENCODE_SERVER_PASSWORD` del servidor aislado, y `RUNE_DIRS_ROOT`/XDG propios. Sin servidor
  real ni puerto 49374.
- Para datos reales en aislado, copiar la DB con `sqlite3 file:...?mode=ro ".backup ..."` a un
  directorio 700 con fichero 600, borrar al terminar y no imprimir secretos. Para estados visuales,
  usar un paquete mock temporal fuera del repo (no commitearlo).
- Revisar siempre las capturas antes de commitearlas (sin tokens/correos/rutas personales) y
  limpiar procesos/temporales sensibles.

## Docs

Mantener README (español), `docs/ARCH.md`, `docs/LIMITATIONS.md`, `docs/INSTALL.md`,
`docs/SECURITY.md`, `docs/OPENAI.md`, `docs/PROVIDERS.md` y `docs/E2E.md` al día cuando cambien
comportamiento, contrato, límites o verificación. No incluir rutas de usuario reales, emails ni
tokens en docs/capturas.