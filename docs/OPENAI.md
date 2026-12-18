# Configurar OpenAI para ver cuota real en Subs Usage

Esta guía explica por qué la credencial actual de OpenAI no muestra cuota y cómo configurar
OpenAI en OpenCode/Rune para que **Subs Usage** lea las ventanas reales de
`https://chatgpt.com/backend-api/wham/usage`.

> **Estado de verificación (2026-12-17):**
> - **Codex CLI + fallback opt-in: verificado en vivo.** Codex CLI `0.178.0` creó
>   `~/.codex/auth.json` (modo `600`) con un `codex login` normal; con
>   `OPENCODE_SUBS_USAGE_CODEX_CLI=1` el plugin obtuvo **HTTP 200 real** de `wham/usage` y el
>   RPC aislado devolvió `status: "ok"` con ventanas `5h` (~1 % restante) y `Weekly` (~49 %)
>   y `resetsAt` ISO. También se verificó en Rune headless aislado; captura en
>   [`session-header-openai-real-codex-cli.png`](screenshots/session-header-openai-real-codex-cli.png)
>   y detalle en [E2E.md](E2E.md).
> - **Métodos legacy de Codex en OpenCode (`chatgpt-browser` y `chatgpt-headless`):**
>   soportados y cubiertos con mocks/fixtures. El login real contra la UI/sidecar de Rune y la
>   selección de la conexión legacy activa siguen pendientes de verificación en vivo; la forma de
>   una respuesta 200 real de `wham/usage` ya está confirmada por la vía Codex CLI.

## 1. Por qué “Sign in with ChatGPT” y las API keys no dan cuota

- La credencial `chatgpt-token-sharing` («Sign in with ChatGPT», la que suele estar activa por
  defecto) es un OAuth con audiencia `https://api.openai.com/v1` y scope
  `chatgpt.tokens.use.direct`; su JWT **no incluye `chatgpt_account_id`**. El backend de ChatGPT
  rechaza `GET https://chatgpt.com/backend-api/wham/usage` con **HTTP 401 `no_matching_rule`**.
- Una **API key** de OpenAI Platform (`key`) tampoco expone la cuota de ChatGPT: `wham/usage`
  requiere una sesión OAuth de ChatGPT/Codex con identificador de cuenta. La variable de entorno
  `OPENAI_API_KEY` aparece como conexión `type: "env"`, que el plugin filtra y no resuelve (queda
  `not-connected`, sin red).
- Por eso Subs Usage, por defecto, con token-sharing o API key devuelve
  `status: "unavailable"`, motivo `token-sharing-unsupported` / `api-key-unsupported`, **sin hacer
  ninguna llamada de red** y sin inventar porcentajes. El popover muestra la explicación y el
  enlace informativo `https://chatgpt.com/settings/usage`.

## 2. Cómo lo resuelven los plugins de referencia

Resumen de los siete plugins analizados en [research.md](research.md):

| Plugin | OpenAI | Cómo obtiene la cuota | `account_id` / credencial |
| --- | --- | --- | --- |
| `@slkiser/opencode-quota` | Sí | OAuth de OpenCode (`ctx.integration`, varias conexiones); token-sharing y API key sin red; Codex CLI `$CODEX_HOME/auth.json`/`~/.codex/auth.json` opt-in | `metadata`/claims JWT (`chatgpt_account_id`), o `tokens.account_id`/claims de Codex CLI; compara cuentas si usa CLI |
| `PVLPM/opencode-quota-gui` | Sí | OAuth de OpenCode; ignora token-sharing y API key; `wham/usage` + `ChatGPT-Account-Id`; opcional endpoint de expiraciones de resets | `metadata.accountId` o claim `https://api.openai.com/auth.chatgpt_account_id` del JWT |
| `wyattdave/opencode-subscription-credits-panel` | Sí | `~/.codex/auth.json` (lo lee y **escribe/refresca**) o SQLite `openai` activa; `wham/usage` | `tokens.account_id` o claims de `id_token`/`access_token`; probado con `codex login`/botón propio |
| `@pfoundation/oc2usage` | Sí | Solo conexión activa `openai`; API key = PAYG sin red; no detecta token-sharing (daría 401) | `metadata` o claims JWT; `ChatGPT-Account-Id` si existe |
| `Jerit3787/opencode-go-usage` | No | Solo OpenCode Go | — |
| `anak1n-twelf/opencode-go-force` | No | Solo OpenCode Go | — |
| `sthsmall/opencode-usage-desktop` | No | Solo OpenCode Go | — |

Subs Usage sigue el patrón recomendado: **lee la credencial activa en el servidor** (nunca en el
renderer), no escribe ni refresca tokens, no llama a `wham/usage` con token-sharing/API key y no
llama al endpoint extra `wham/rate-limit-reset-credits`; solo parsea
`rate_limit_reset_credits` si viene en la respuesta de `wham/usage`.

## 3. Métodos reales de OpenAI en dev-1481

`GET /api/integration/openai` en OpenCode Dev `0.0.0-dev-1481` expone exactamente estos métodos
(no existe una integración separada `codex` ni `chatgpt` en esta build):

| Método / id | Nombre en Rune | Credencial resultante | ¿Sirve para cuota? |
| --- | --- | --- | --- |
| `key` | Conectar con API key | `type: "key"` (API key de OpenAI Platform) | No (`api-key-unsupported`) |
| `env` (`OPENAI_API_KEY`) | Variable de entorno | Conexión `env`, sin credencial guardada | No (se filtra; no se resuelve como OAuth) |
| `chatgpt-token-sharing` | Sign in with ChatGPT | `type: "oauth"`, `methodID: "chatgpt-token-sharing"`, metadata `{clientID, scopes, email}`, **sin `accountID`** | No (`token-sharing-unsupported`) |
| `chatgpt-browser` | **Codex browser (legacy)** | `type: "oauth"`, `methodID: "chatgpt-browser"`, **`metadata.accountID`** presente | **Sí** |
| `chatgpt-headless` | **Codex device code (legacy)** | `type: "oauth"`, `methodID: "chatgpt-headless"`, **`metadata.accountID`** presente | **Sí** |

`chatgpt-browser` abre OAuth con PKCE en el navegador y callback local en `localhost:1455` o
`1457`. `chatgpt-headless` usa device code: muestra una URL (`https://auth.openai.com/codex/device`)
y un código; no requiere puertos locales y funciona aunque el callback local no sea alcanzable.

## 4. Vía recomendada: activar OAuth legacy de Codex en Rune

Es la opción más sencilla y fiable: no requiere instalar nada, no usa variables de entorno y el
plugin la lee automáticamente (sin opt-in adicional) en cuanto sea la conexión **activa** de OpenAI.

1. Abrir **Rune** (OpenCode Dev `0.0.0-dev-1481`).
2. Ir a **Settings > Providers** (o al diálogo **Connect provider**) y elegir **OpenAI**.
3. Elegir **Codex device code (legacy)** (recomendado).
   - Alternativa: **Codex browser (legacy)** si prefieres autorización en navegador y los puertos
     locales `1455`/`1457` están libres. Si ambos están ocupados, usa device code.
4. Si eliges **Codex device code (legacy)**:
   - Rune mostrará una URL y un código de un solo uso. Abre
     `https://auth.openai.com/codex/device` en el navegador (o en el móvil), introduce el código y
     aprueba con la cuenta de ChatGPT cuya cuota quieres medir.
   - No pegues códigos, tokens ni enlaces personales en chats/issues.
5. Esperar a que Rune complete el flujo. Debe crearse una conexión OpenAI nueva con método Codex.
6. **Asegurarse de que la conexión legacy es la activa.** Subs Usage solo usa la conexión activa y
   **no cambia de cuenta silenciosamente**. Si ya había una conexión «Sign in with ChatGPT» y la
   activa sigue siendo esa, abre **Settings > Providers > OpenAI** y selecciona la nueva conexión
   (o usa el selector de cuenta del proveedor). Si hay varias conexiones OpenAI, elige la de
   método `chatgpt-headless`/`chatgpt-browser`.
7. Verificar sin exponer secretos (solo metadatos, nunca valores):
   - En la interfaz de Rune, la conexión OpenAI activa debe mostrar el método Codex.
   - Opcionalmente, con lectura SQLite de solo metadatos: `credential` con
     `integration_id='openai'`, `active=1`, `methodID` `chatgpt-headless` o `chatgpt-browser`, y
     `metadata.accountID` presente. No consultes ni copies `access`/`refresh`/emails.
8. Refrescar el plugin: espera al siguiente refresco automático (60 s), reabre el popover de
   OpenAI o recarga el plugin/ventana. Si el plugin ya estaba cargado con la credencial anterior,
   el servidor vuelve a resolver la conexión activa en el siguiente ciclo; no hace falta cambiar
   `opencode.json` ni variables.
9. **Qué esperar en la UI**: el popover de OpenAI muestra las ventanas que devuelva `wham/usage`:
   `5h` y `Weekly` en un asiento normal; `Weekly` sola en planes Pro; `Monthly` solo si el
   payload trae una ventana real de 30 días (`limit_window_seconds` 2592000/2628000) o, en planes
   con `rate_limit: null` + `spend_control.individual_limit`, una fila `Monthly · Credit limit`
   (crédito/gasto mensual). Con `% remaining`, barra por severidad y `Resets in …`. Si el payload incluye
   `rate_limit_reset_credits` con `available_count`, aparece la fila **Resets** con
   `N available` y segmentos `Expires in …` (hasta 4; el plugin no llama al endpoint separado
   de expiraciones). Si la cuenta no tiene ventanas, el anillo queda neutro y el popover explica
   el estado.

### Alternativa por CLI (solo si apunta al mismo servidor/perfil de Rune)

Existe `auth login` en `opencode-cli`. El binario real de Rune dev-1481 suele estar bajo
`$HOME/.local/share/rune-opencode/cli/0.0.0-dev-1481-x64-fc52b12f5f13/opencode-cli` (la ruta exacta
puede variar con la build):

```bash
CLI="$HOME/.local/share/rune-opencode/cli/0.0.0-dev-1481-x64-fc52b12f5f13/opencode-cli"
"$CLI" auth login --help
"$CLI" auth login openai --method chatgpt-headless
# Alternativa browser: --method chatgpt-browser
```

**Advertencia:** este comando debe ejecutarse contra el mismo servidor/sidecar/perfil que usa tu
Rune (revisa `--help` y las opciones `--server`/`--standalone` antes). Si no, podría iniciar sesión
o escribir la credencial en otro perfil/servicio distinto del que usa Rune. La UI de Rune es más
segura para evitar ese riesgo. Tras el login, comprueba que la conexión legacy queda activa.

Notas comprobadas el 2026-12-18 con la CLI de OpenCode (el binario puede llamarse `opencode` u
`opencode-cli` según la instalación):

- `chatgpt-headless` muestra un código de un solo uso para `https://auth.openai.com/codex/device`.
  Si la cuenta tiene desactivado el inicio de sesión por código de dispositivo para Codex (Excel,
  PowerPoint y Word), la página lo indica y no permite continuar; se habilita en los ajustes de
  seguridad de ChatGPT o se usa `chatgpt-browser`.
- `chatgpt-browser` abre OAuth con callback en `localhost:1455` (o `1457`) y espera la
  autorización en el navegador; comprueba antes que el puerto esté libre.
- Si el servidor de fondo se reinicia mientras esperas, el flujo falla con `ECONNREFUSED`: vuelve
  a lanzar el login.
- `auth list` muestra las conexiones guardadas y `auth switch openai` cambia la cuenta activa
  (sin argumentos abre un selector de cuentas).

## 5. Alternativa: Codex CLI + fallback opt-in del plugin

No toca las credenciales de OpenCode: usa el `auth.json` de Codex CLI en **solo lectura**.

1. Instalar Codex CLI. Verificado el 2026-12-17 con `@openai/codex@0.178.0`: el prefijo
   global `/usr` no era escribible, así que se instaló en el prefijo de usuario (sin `sudo`):
   ```bash
   npm install -g --prefix "$HOME/.local" @openai/codex
   command -v codex    # ~/.local/bin/codex (symlink a ~/.local/lib/node_modules/@openai/codex)
   codex --version     # codex-cli 0.178.0
   ```
   Si tu prefijo global sí es escribible, `npm install -g @openai/codex` también sirve. Asegúrate
   de que `~/.local/bin` está en `PATH`.
2. Iniciar sesión (crea `~/.codex/auth.json` o `$CODEX_HOME/auth.json`; no lo pegues en chats):
   ```bash
   codex login
   codex login status    # “Logged in using ChatGPT”
   ```
   El flujo normal abre el navegador con PKCE y callback local en `http://127.0.0.1:1455`; se
   completó en Chrome con la sesión de ChatGPT ya abierta. `codex login --device-auth` es una
   alternativa, pero en la cuenta probada el botón «Continuar» apareció deshabilitado porque la
   cuenta exige habilitar antes «inicio de sesión con código de dispositivo» en los ajustes de
   seguridad de ChatGPT; si te pasa eso, usa `codex login` normal. El fichero resultante queda con
   permisos `600`. Estructura observada (sin valores): `auth_mode`, `tokens` con `id_token`,
   `access_token`, `refresh_token`, `account_id`, `oauth_provenance` y `login_owner_id`, y
   `last_refresh`; el plugin solo usa los tokens/cuenta que necesita e ignora el resto.
   ```json
   {
     "auth_mode": "chatgpt",
     "tokens": {
       "id_token": "<jwt>",
       "access_token": "<jwt>",
       "refresh_token": "<refresh>",
       "account_id": "<chatgpt_account_id>"
     }
   }
   ```
3. Arrancar **Rune/sidecar/servidor** con el opt-in explícito en el entorno del **proceso servidor**:
   ```bash
   export OPENCODE_SUBS_USAGE_CODEX_CLI=1
   # alias deprecado: OPENCODE_SUBS_QUOTA_CODEX_CLI=1 (si ambos están definidos gana la nueva)
   # lanzar Rune/sidecar desde esa misma terminal, o configurar la variable en el lanzador/servicio
   # wrapper que arranca Rune u opencode-cli (no se pone en opencode.json)
   ```
   Para uso normal, el usuario debe exportar la variable antes de abrir Rune (o en el lanzador que
   arranca el sidecar) y reiniciar Rune/sidecar si ya estaba abierto; exportarla en una terminal
   distinta no afecta a un proceso ya en marcha. Para un servidor manual:
   `OPENCODE_SUBS_USAGE_CODEX_CLI=1 opencode-cli serve ...`.
   El opt-in no se guarda en la configuración del plugin: si no está presente al arrancar el
   proceso servidor, el lector ni siquiera abre el fichero. El plugin lee
   `$CODEX_HOME/auth.json` o `~/.codex/auth.json` en **solo lectura**; **nunca escribe, refresca,
   renombra ni registra** el fichero.
4. **Riesgo importante de cuentas**: al activar el fallback, el plugin puede usar el token/cuenta de
   Codex CLI aunque la conexión activa de OpenCode sea token-sharing, API key o de otra cuenta.
   No puede comprobar que coincidan porque el JWT de token-sharing no trae `chatgpt_account_id`.
   Si activas este fallback, asume que la cuota mostrada es la de la cuenta con la que hiciste
   `codex login`; si no es la que quieres, no lo actives y usa la vía recomendada (OAuth legacy
   activo).
5. **Caducidad**: el plugin comprueba el `exp` del `access_token` del JWT de `auth.json` antes de
   llamar a red. Si está caducado (o el lector devuelve `expiresAt` pasado), devuelve
   `error/codex-cli-token-expired` sin llamar a `wham/usage` y muestra el aviso de ejecutar
   `codex login` de nuevo. El plugin no refresca el fichero; si caduca, repite `codex login`.
6. En la UI espera las mismas filas `5h`/`Weekly` (y `Monthly` solo si el payload trae una
   ventana real de 30 días o `spend_control` con crédito mensual) y `Resets` que en la vía legacy,
   y un anillo neutro mientras el fallback no esté activo o el fichero no exista.
7. **Resultado real verificado (2026-12-17):** con `OPENCODE_SUBS_USAGE_CODEX_CLI=1`,
   `CODEX_HOME` apuntando al `auth.json` recién creado y un servidor aislado, el RPC devolvió
   `openai`: `status: "ok"`, `available: true`, `stale: false`, `severity: "critical"`,
   `5h` al `1 %` restante (`resetsAt` ISO) y `Weekly` al `49 %` restante (`resetsAt` ISO),
   `resets: null`. Son valores momentáneos de la cuenta; `severity: "critical"` se debe a que la
   ventana de 5 h estaba casi agotada. La captura real del popover está en
   `docs/screenshots/session-header-openai-real-codex-cli.png`.

## 6. Qué hace exactamente el soporte OpenAI de Subs Usage

- Solo mira la **conexión activa** de `openai`/`codex`/`chatgpt`; filtra conexiones `env` y
  credenciales sin `type` válido (no se tratan como OAuth). No cambia de cuenta ni usa conexiones
  legacy inactivas: hay que activar la conexión legacy en Rune.
- Una conexión activa con `method === "key"` se clasifica como API key (`api-key-unsupported`) **sin** `resolve()` ni red. Una conexión `type: "env"` (o sin credencial válida) se filtra antes de llegar al proveedor y queda como `not-connected`, también sin `resolve()` ni red; ninguna de las dos se trata como OAuth.
- Para OAuth, el primer `resolve()` distingue `chatgpt-token-sharing` de OAuth legacy; las
  clasificaciones sin red se cachean 5 min por identidad de conexión (ver `docs/ARCH.md`).
- Con `chatgpt-browser`/`chatgpt-headless`, extrae `accountID` de `metadata.accountID`/`accountId`/
  `chatgpt_account_id` o de claims JWT (`chatgpt_account_id`, `https://api.openai.com/auth`,
  `organizations[0].id`), y llama a:
  `GET https://chatgpt.com/backend-api/wham/usage` con `Authorization: Bearer <access>` y
  `ChatGPT-Account-Id: <accountID>`.
- El parser clasifica `rate_limit.primary_window/secondary_window` **solo** por
  `limit_window_seconds` conocido (`18000`→`fiveHour`, `604800`→`weekly`,
  `2592000`/`2628000`→`monthly`); una duración ausente o desconocida descarta esa ventana sin
  fallback posicional. Acepta `used_percent`/`remaining_percent`/`utilization`/`percent`,
  `reset_at`/`reset_after_seconds`. Acepta payloads con `rate_limit`, `spend_control` o
  `rate_limit_reset_credits`: de `spend_control.individual_limit` (o `spend_control`) expone un
  `monthly` con scope `credit_limit` usando `utilization`/`used_percent`/`remaining_percent` o
  `remaining/limit`/`used/limit`; si `limit === "unlimited"` o no hay ratio honesto, no inventa
  porcentaje. `limited` se decide por ventana (`limit_reached` propio, `used_percent >= 100` o
  restante 0) y `spend_control.reached` en el límite de crédito; `rate_limit.limit_reached` raíz
  no contamina otras ventanas. Mantiene `rate_limit_reset_credits` con expiraciones
  (`expires_at`, `expiresAt`, `expiry`, `reset_at`, `expires_in_seconds`) y respuestas que solo
  traen resets.
- No llama a `wham/rate-limit-reset-credits`; no escribe/refresca el `auth.json` de Codex CLI; no
  usa API keys ni token-sharing para `wham/usage` por defecto.
- DTO saneado: solo porcentajes, estados, motivos, tiempos ISO, labels y resets; nunca tokens,
  emails, `accountID`, `orgID` ni `clientID`.

## 7. Pruebas realizadas y límites no verificados

Cubierto por tests automáticos con fixtures sintéticos (sin red real ni credenciales):

- `chatgpt-token-sharing` y API keys: `unavailable` sin red; con Codex CLI opt-in apagado no se
  llama a red ni se abre `auth.json`.
- OAuth legacy `chatgpt-browser` y `chatgpt-headless` con `metadata.accountID` y/o claims JWT:
  cabeceras correctas, 3 ventanas y resets con fixture `wham/usage`.
- `auth.json` sintético de Codex CLI:
  - `tokens.account_id` + `tokens.id_token` + `tokens.access_token` → lector OK y fallback OK.
  - Solo claim de cuenta en `tokens.id_token` (sin `tokens.account_id`) → cuenta extraída
    correctamente (`tokens.id_token`/`tokens.idToken`; compatibilidad con `id_token` raíz).
  - Token expirado (`exp` pasado) → `error/codex-cli-token-expired`, 0 llamadas de red.
  - Token vigente (`exp` futuro) → 1 llamada a `wham/usage` con `ChatGPT-Account-Id`.
- Conexión activa `type: "env"` (`OPENAI_API_KEY`) → filtrada, 0 `resolve()` y 0 red.
- Payload `wham/usage` solo con `rate_limit_reset_credits` y `expires_in_seconds` → resets
  correctos; payload sin `rate_limit` ni resets → `openai-invalid-response`.
- DTO saneado sin tokens/email/accountID; 401/403 no stale; 5xx/429/red/timeout stale.

**Verificado en vivo el 2026-12-17 (vía Codex CLI opt-in, perfil aislado):**

- Instalación real de Codex CLI `0.178.0` en `~/.local/bin/codex`, login normal `codex login`
  en Chrome con sesión existente y creación de `~/.codex/auth.json` en modo `600`.
- Respuesta **HTTP 200 real** de `wham/usage` mediante el plugin: el parser reconoció las
  ventanas `5h` y `Weekly` de `rate_limit` con porcentajes y hora de reinicio, sin créditos de
  reinicio en la respuesta (`resets: null`). El DTO saneado y el RPC aislado devolvieron
  `status: "ok"`, porcentajes y `resetsAt`; `stale: false`.
- Rune headless aislado mostró el anillo crítico y el popover real (`1 % remaining` / `49 % remaining`);
  captura revisada sin tokens, correos ni IDs en `docs/screenshots/session-header-openai-real-codex-cli.png`.
- No se modificó `~/.config/opencode`, la DB real ni la conexión `openai/chatgpt-token-sharing`.

**No verificado en vivo (requiere acción del usuario o más tiempo):**

- Completar un login real `chatgpt-headless`/`chatgpt-browser` desde Rune, que OpenAI acepte el
  flujo y que la conexión legacy quede activa.
- Que `opencode-cli auth login` contra el sidecar vivo deje automáticamente la conexión legacy
  como activa; por eso se recomienda la UI y verificar el paso 6.
- Caducidad real del `access_token` de Codex CLI tras horas de uso y renovación por Codex CLI: el
  camino de token caducado está cubierto con fixtures, y el plugin no refresca el fichero.
- Filas reales `Resets`/`Expires in` (el payload real observado no traía créditos de reinicio; la
  fila está cubierta con fixtures y capturas sintéticas).
- Flujo `codex login --device-auth` (bloqueado en la cuenta probada por el ajuste de seguridad de
  dispositivo; se usó el login PKCE normal).
- La cuota de una API key de OpenAI Platform (no sirve para cuota ChatGPT según referencias).
- Ventana real de Rune con clics en Settings (la verificación E2E del plugin es headless aislada).