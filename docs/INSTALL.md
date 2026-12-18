# Instalación

> La instalación en el perfil real requiere autorización del usuario. `scripts/install.sh` es
> dry-run por defecto: solo copia ficheros si se pasa `--apply`. No se publica nada en npm/GitHub.

## Requisitos

- OpenCode / Rune con contrato Psychoscript **1.21** y plugin de servidor con RPC (`ctx.rpc.register`).
  Verificado en OpenCode Dev `0.0.0-dev-1481` (Linux). Ver [LIMITATIONS.md](LIMITATIONS.md).
- `node`/`npm` solo para desarrollo y tests; el runtime no necesita dependencias npm externas
  (TypeScript es devDependency para `npm run typecheck`).
- No requiere Python en runtime; `scripts/install.sh` usa `python3` para leer `package.json` y
  `scripts/pack.py` lo usa para empaquetar.

## Opción A — autodescubrimiento (recomendada)

El servidor OpenCode escanea `$XDG_CONFIG_HOME/opencode/plugins/` (por defecto
`~/.config/opencode/plugins/`). Instala una copia del paquete en
`<config>/plugins/opencode-subs-usage/`.

```bash
# 1) Ver qué haría (no escribe nada; es el comportamiento por defecto):
scripts/install.sh --dry-run

# 2) Instalar de verdad en el perfil del usuario (pide confirmación antes):
scripts/install.sh --apply

# Variantes útiles:
scripts/install.sh --data /ruta/a/config/opencode --apply   # perfil aislado/pruebas
scripts/install.sh --force --apply                          # actualizar in-place
scripts/install.sh --help
```

`--data DIR` apunta a la raíz de configuración de OpenCode; el destino es
`DIR/plugins/opencode-subs-usage`. Solo se copia el payload de runtime (`package.json`, `src/`,
`gui/`, `LICENSE`, `README.md`); nunca `test/`, `docs/`, `types/`, `node_modules/`, `dist/` ni
credenciales/bases de datos. `--force` elimina ficheros obsoletos solo dentro de la carpeta del
plugin.

## Opción B — configurar `plugins` en `opencode.json`

Añadir la ruta **del directorio** del repositorio (no un fichero) a la lista `plugins` de
`~/.config/opencode/opencode.json` (o `.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/ruta/a/opencode-subs-usage"]
}
```

Rutas relativas al fichero de config o `file://` también son aceptadas por OpenCode si apuntan a un
directorio. El servidor observa cambios del paquete; si el watcher no engancha el cambio, reiniciar
el servicio/sidecar o Rune.

## Activar en Rune (trust)

Al arrancar Rune con el plugin descubierto (opción A o B), aparece una sola vez el diálogo:

> **Enable plugin "Subs Usage"?**

- Origen: **Package** (se sirve desde `GET /api/plugin/gui?id=opencode-subs-usage` del sidecar
  local).
- Capability solicitada: `server-write` (enviar acciones/mutaciones al servidor OpenCode; es la
  necesaria para `Server.RpcAsync`). No pide `process`, `network`, `secrets` ni acceso a ficheros.
- Pulsar **Enable**. «Not now» lo pospone; el plugin no se ejecuta hasta aceptar.
- El consentimiento se guarda en `$XDG_DATA_HOME/rune-opencode/opencode.sqlite`
  (`plugin_trust`, hash SHA-256 de los ficheros de `gui/`). Cualquier edición de `gui/*`, versión
  nueva o cambio de hash vuelve a pedir Enable. Cambios solo en `src/` no cambian ese hash.
- No se recomienda ni se documenta editar esa base a mano; el flujo normal es aceptar el prompt.

Para desarrollo/iteración se puede cargar la GUI sin trust con
`opencode-dev --plugin-dir /ruta/al/repo/gui` (tier Dev), pero el RPC seguirá necesitando el plugin
de servidor activo en un servidor OpenCode; por eso no sirve como instalación de usuario final.

## Variable de entorno en el lanzador de Rune (fallback Codex CLI)

El fallback de solo lectura a `~/.codex/auth.json` solo se activa si el proceso servidor/sidecar de
Rune arranca con `OPENCODE_SUBS_USAGE_CODEX_CLI=1` (alias deprecado
`OPENCODE_SUBS_QUOTA_CODEX_CLI`; si ambos están definidos gana la variable nueva); no se guarda en
`opencode.json`. En una
instalación de escritorio Linux donde Rune se abre desde una entrada `.desktop` (por ejemplo bajo
`~/.local/share/applications/`), se puede persistir la variable en su `Exec` sin tocar el resto de
la entrada:

```ini
Exec=/usr/bin/env OPENCODE_SUBS_USAGE_CODEX_CLI=1 /ruta/a/OpenCode-Dev.AppImage %u
```

- Hacer copia de seguridad del `.desktop` original (p. ej. `*.desktop.bak`) antes de editarlo.
- Mantener el `%u`, el resto de claves y los permisos; validar con `desktop-file-validate
  /ruta/al/archivo.desktop` si está disponible.
- El servidor `opencode-cli` se lanza como hijo de la app, así que hereda la variable. Un proceso
  ya abierto no la recibe hasta cerrar y volver a abrir Rune; para lanzarlo a mano desde terminal:
  `OPENCODE_SUBS_USAGE_CODEX_CLI=1 /ruta/a/OpenCode-Dev.AppImage`.
- Si se usan varias entradas (dev/stable u otros lanzadores), aplicar el cambio solo a la que se
  use realmente. Tras reiniciar, el RPC `subs-usage/get` debería consultar OpenAI real si existe
  `auth.json` vigente; si no existe o caducó, el estado saneado lo indica sin red.
- El plugin instalado por autodescubrimiento suele aparecer en el inventario del servidor en
  caliente, pero Rune puede pedir una vez **Enable plugin "Subs Usage"?** al abrir la ventana; hay
  que aceptarlo para que se muestren los anillos en la cabecera.

## Verificación tras instalar

- En el perfil real: abrir una **sesión** (no Home/draft) y mirar la cabecera a la izquierda del
  indicador de contexto. Se muestra un anillo por proveedor conectado/activo (OpenAI, OpenCode Go,
  Claude, Gemini o GitHub Copilot); los no conectados se ocultan y, si no hay ninguno conectado, se
  muestra un anillo neutro discreto. Los proveedores nuevos detectan la conexión sin red, pero su
  consulta de uso requiere los flags opt-in de [PROVIDERS.md](PROVIDERS.md). Hover sobre cada anillo
  abre su popover.
- Sin tocar el perfil real (aislado):

  ```bash
  # Smoke GUI headless con --plugin-dir sobre sesión fixture:
  scripts/validate.sh /ruta/a/opencode-dev

  # Tests:
  npm ci && npm run check
  ```

  Para una prueba con servidor real aislado y datos reales, ver [E2E.md](E2E.md).

## Desinstalación

- Opción A: borrar `<config>/plugins/opencode-subs-usage/` (y reiniciar).
- Opción B: quitar la ruta de `plugins` en `opencode.json` (y reiniciar).
- Datos/trust: Rune guarda el trust en su SQLite; no hace falta tocar `plugin-data` (el plugin no
  guarda datos propios en disco). Si se reinstala con el mismo hash puede no volver a preguntar; si
  se quiere forzar, cambiar versión/hash o gestionar el plugin desde Settings › Extensions › Plugins.

## Notas sobre el nombre y publicación

`opencode-subs-usage` y «Subs Usage» son el nombre actual (sustituyen al nombre provisional
anterior). `package.json` tiene `"private": true` para evitar publicaciones accidentales. `scripts/pack.py` genera el zip local y `SHA256SUMS` si se
decide distribuir; no se ha publicado nada.