<h1 align="center">Subs Usage</h1>

<p align="center"><strong>Your subscription quotas, in the OpenCode header.</strong></p>

<p align="center">
  A native plugin for OpenCode Desktop / Rune with remaining-usage rings and detail popovers for
  <strong>OpenAI</strong>, <strong>OpenCode Go</strong>, <strong>Claude</strong>, <strong>Gemini</strong> and
  <strong>GitHub Copilot</strong>.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-242424?style=flat-square&labelColor=161616"></a>
  <a href="docs/LIMITATIONS.md"><img alt="Linux verified (headless Rune)" src="https://img.shields.io/badge/platform-Linux%20verificado-242424?style=flat-square&labelColor=161616"></a>
  <a href="gui/plugin.toml"><img alt="Version 1.0.0" src="https://img.shields.io/badge/version-1.0.0-242424?style=flat-square&labelColor=161616"></a>
  <a href="gui/plugin.toml"><img alt="Plugin contract 1.21" src="https://img.shields.io/badge/contract-1.21-242424?style=flat-square&labelColor=161616"></a>
  <a href="https://x.com/javicordero_dev"><img alt="X: @javicordero_dev" src="https://img.shields.io/badge/X-@javicordero__dev-000000?style=flat-square&logo=x&logoColor=white"></a>
</p>

<p align="center">
  <strong>Enjoying Subs Usage?</strong><br>
  <a href="https://ko-fi.com/javicordero"><img alt="Support development on Ko-fi" src="https://img.shields.io/badge/Support%20development%20on%20Ko--fi-242424?style=flat&amp;logo=ko-fi&amp;logoColor=white" height="26"></a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.es.md">Español</a>
</p>

How many times have you started a session and had to open another tab to check how much quota you have left? Every provider has its own panel, window and reset time.

That is why **Subs Usage** exists: a discreet ring for each connected provider in the session header. Hovering over it — or clicking — opens a popover with the quota windows, remaining percentage, severity bar and countdown until reset.

Without leaving OpenCode. Without opening other tabs. Without copying tokens into the renderer.

[![Five usage tabs shrink into five rings in the OpenCode header; hovering over each one shows what is left and when it resets](docs/media/demo.webp)](https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/docs/media/demo.mp4)

<p align="center"><sub><a href="https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/docs/media/demo.mp4">Watch the video with sound</a> · 0:17 · MP4</sub></p>

<p align="center"><sub>Animated recreation of the interface with sample data, no real credentials.</sub></p>

> **Screenshots.** The "real" screenshots were captured in an isolated profile (temporary HOME/XDG/`RUNE_DIRS_ROOT`, own server and port), without touching the user's profile. Those marked as "synthetic" come from a local fixture with no credentials to show states the test account did not have at that moment.

| OpenAI unavailable (real token-sharing, isolated profile) | OpenAI real via Codex CLI opt-in (isolated profile) |
| --- | --- |
| ![OpenAI popover explaining that token-sharing does not expose quota](docs/screenshots/session-header-openai-unavailable.png) | ![Real OpenAI popover with 1 % remaining in 5h and 49 % weekly](docs/screenshots/session-header-openai-real-codex-cli.png) |

| Synthetic states: warning + Resets row | Synthetic states: critical with red dot |
| --- | --- |
| ![Synthetic OpenAI popover with weekly window in warning state and Resets row](docs/screenshots/session-header-critical-warning-synthetic-openai-resets.png) | ![Synthetic OpenCode Go popover with 5h at 8 % and critical ring with red dot](docs/screenshots/session-header-critical-warning-synthetic-go-alert.png) |

## Features

- **Per-provider rings in `session.header`** — A 24×24 ring with the icon of each connected provider, placed before the host's native context indicator (slot `order: 9`; context uses `order: 10` in dev-1481). Disconnected providers are hidden; if none is visible, a discreet neutral ring is shown (`aria.noProviders`).
- **Status at a glance** — Green (healthy, > 30 % remaining), amber (warning, ≤ 30 %), red (critical, ≤ 10 % or limited window) and neutral grey (loading, no data, unavailable or error). When critical or limited, a red dot is also overlaid on the ring. Stale last-known data keeps its percentage but the ring is dimmed, marked with an amber dot and its accessible label says "(last known data)".
- **Detail popover** — One row per window (`5h`, `Daily`/`Diario`, `Weekly`/`Semanal`, `Monthly`/`Mensual`, plus scoped variants such as `Daily · Pro`, `Weekly · Opus` or `Monthly · Usage credits`) with remaining percentage, severity bar and `Resets in …`/`Se reinicia en …`, plus `Updated …`/`Actualizado …` or the stale-data notice. OpenAI may also show the `Resets` row with available reset credits and their expiry times.
- **Supported providers** — OpenAI/ChatGPT, OpenCode Go, Claude (Anthropic), Gemini (Google) and GitHub Copilot. See the provider table below.
- **No custom backgrounds or CSS** — The UI uses only `@opencode/ui` nodes and semantic theme tokens, so it respects the host's light/dark theme. The popover is painted on an opaque `surface-1`, with the theme's border and shadow.
- **Open/close animation** — The popover enters in ~160 ms and exits in ~140 ms (fade + 4 pt vertical offset). With `reduce-motion`, the fade is kept without the offset. When the host closes it (Escape/scrim), unmount is immediate and timers are cleaned up.
- **Privacy by design** — Credentials and network requests live only in the server; the GUI only receives a sanitised DTO over the `subs-usage` RPC. See [Security and privacy](#security-and-privacy).
- **Cache and robustness** — Snapshot with a 60 s TTL and single-flight; opt-in providers have their own 5 min cache and a 429 backoff capped to 5–60 min (honouring `Retry-After` within that range); last known good data (`stale`) only for transient errors; periodic refresh only while the window is focused, a non-forced refresh when opening a popover (the TTL still applies) and retries with backoff if the RPC is not available yet.
- **In-app update check** — A **Subs Usage** settings page (and a **Subs Usage Settings** command in the command palette) with a **Check for updates** row. It is on-demand only: never checks at startup. On Linux it can download the fixed released zip plus `SHA256SUMS`, verify the hash and package contents, ask for confirmation, back up the installed plugin, run the installer and restore the backup on failure. Other platforms only open the release notes page for a manual install. After installing, restart OpenCode/Rune and accept **Enable** again.
- **Internationalization** — Matching `en`/`es` catalogues, with numbers, dates and countdowns formatted according to the host language.

### Providers

| Provider | Detection | Windows | Usage check | Verification |
| --- | --- | --- | --- | --- |
| **OpenAI/ChatGPT** | Active connection (`openai`/`codex`/`chatgpt`) | `5h`, `Weekly`, `Monthly` (30 d or `Monthly · Credit limit`) + `Resets` | Token-sharing and API key: unavailable, **no network**. Legacy OAuth (`chatgpt-browser`/`chatgpt-headless`): automatic. Codex CLI fallback: opt-in `OPENCODE_SUBS_USAGE_CODEX_CLI=1`. | Real Go and real OpenAI via Codex CLI verified live (isolated profile, 2026-12-17); legacy OAuth inside Rune covered by mocks, live login pending. |
| **OpenCode Go** | Active connection (`opencode`/`opencode-go`) | `5h`, `Weekly`, `Monthly` | Automatic with the active credential. | Verified live (isolated profile). |
| **Claude (Anthropic)** | Offline via `active()` (`anthropic`/`claude`/`claude-agent`) | `5h`, `Weekly`, `Weekly · <model>`, `Monthly · Usage credits` | Only with `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` and an active OAuth connection. | Covered by fixtures/mocks; not verified live. |
| **Gemini (Google)** | Offline via `active()` (`google-ai-plan`/`google-gemini-cli`/`google`/`gemini`) | Code Assist: `Daily · <tier>` (`Pro`/`Flash`/`Flash Lite` or `modelId`); AI Ultra: no window | Only with `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` and an active OAuth connection (Code Assist). | AI Ultra without a public endpoint; covered by fixtures/mocks, not verified live. |
| **GitHub Copilot** | Offline via `active()` (`github-copilot`/`copilot`) | `Monthly` (AI credits/premium) / `Monthly · Chat` | Only with `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` and an active OAuth connection. | Covered by fixtures/mocks; not verified live. |

## Installation

> **Distribution.** `package.json` is `"private": true` and the plugin is not distributed on npm; installation is done from the repository (planned on GitHub: [https://github.com/javicordero/opencode-subs-usage](https://github.com/javicordero/opencode-subs-usage)). Real installation into a profile must be done by its owner with `--apply`; the installer defaults to dry-run.

### Requirements

- OpenCode Desktop / Rune with Psychoscript contract **1.21** and a server plugin with RPC (`ctx.rpc.register`). Verified on **OpenCode Dev `0.0.0-dev-1481`** (Linux). See [Compatibility](#limitations-and-compatibility).
- `node`/`npm` only for development and tests; the runtime has no external npm dependencies (`typescript` is a `devDependency`).
- `python3` for `scripts/install.sh` (reads `package.json`) and `scripts/pack.py`.

### Using your AI agent

Copy and paste this prompt into your agent, changing the path to your local checkout:

```text
Install the Subs Usage plugin for OpenCode Desktop / Rune from /path/to/opencode-subs-usage using scripts/install.sh. First show me the dry-run and ask for confirmation before using --apply. Keep my existing configuration. When finished, tell me to restart OpenCode and accept the Enable prompt.
```

### Manual installation

From your local checkout of the repository:

```bash
cd /path/to/opencode-subs-usage

# 1) Dry-run (default behaviour): shows what it would copy and writes nothing
bash scripts/install.sh --dry-run

# 2) Real installation into your profile (ask for confirmation before running)
bash scripts/install.sh --apply

# Useful variants
bash scripts/install.sh --data /path/to/config/opencode --apply   # isolated or test profile
bash scripts/install.sh --force --apply                           # update in place without touching plugin-data or DBs
```

The installer copies the runtime payload (`package.json`, `src/`, `gui/`, `LICENSE` and `README.md`) to `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/opencode-subs-usage`, where `opencode-cli` auto-discovers it. It never copies `test/`, `docs/`, `types/`, `node_modules/`, databases or credentials; `--force` only removes obsolete files inside the plugin folder.

**Configuration alternative:** add the repository **directory path** to the `plugins` list in `opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/path/to/opencode-subs-usage"]
}
```

### Enable in Rune

Restart OpenCode / Rune. On first launch Rune shows **"Enable plugin "Subs Usage"?"**: accept **Enable**.

- The GUI plugin declares `server-write` (required for `Server.RpcAsync`), `network` (only the manual update check and the fixed release download, never at startup) and `process` (only the Linux updater's local hash/unzip/backup/install commands). It does **not** request `secrets`.
- Consent is tied to the SHA-256 of `gui/`. Any change in `gui/*` or a new version asks for **Enable** again; changes only in `src/` are reloaded by the server watcher.
- Isolated GUI check: `bash scripts/validate.sh /path/to/opencode-dev`.
- To use the Codex CLI fallback (optional), export `OPENCODE_SUBS_USAGE_CODEX_CLI=1` in the server/sidecar environment **before** starting it; in a Linux `.desktop` launcher you can add it to `Exec` after making a backup (see [docs/INSTALL.md](docs/INSTALL.md)).

Full guide, uninstall steps and launcher notes are in [docs/INSTALL.md](docs/INSTALL.md).

## Configuration

### Environment variables

They must be defined in the **server/sidecar process** environment before starting it; they are not read from `opencode.json` or from the GUI. The value must be exactly `1`. Changing them requires restarting the server.

| Variable | Effect |
| --- | --- |
| `OPENCODE_SUBS_USAGE_CODEX_CLI=1` | Enables the **read-only** OpenAI fallback to `$CODEX_HOME/auth.json` or `~/.codex/auth.json` (Codex CLI). Off by default. Checks the token `exp`; if expired it returns `codex-cli-token-expired` without network. Never writes or refreshes the file. |
| `OPENCODE_SUBS_QUOTA_CODEX_CLI=1` | Deprecated alias of the previous variable. If both are defined, `OPENCODE_SUBS_USAGE_CODEX_CLI` wins. |
| `OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1` | Enables the remote Claude usage check (`5h`, `Weekly`, `Weekly · <model>` and `Monthly · Usage credits` when present) with an active OAuth connection. |
| `OPENCODE_SUBS_USAGE_GEMINI_USAGE=1` | Enables the remote Gemini usage check in Code Assist (`Daily · <tier>`, worst bucket per tier) with an active OAuth connection. |
| `OPENCODE_SUBS_USAGE_COPILOT_USAGE=1` | Enables the remote GitHub Copilot usage check (`Monthly` or `Monthly · Chat`) with an active OAuth connection. |

Claude, Gemini and GitHub Copilot detect the connection **offline** even when the flag is off; with a valid connection they show the neutral ring and a `*-usage-opt-in-off` reason, except `google-ai-plan` (Google AI Ultra), which returns `gemini-ai-plan-usage-unavailable` with or without the flag. With an API key or `env` connection, no network call is ever made (`not-connected` or `*-api-key-unsupported`).

### OpenAI: how to see real quota

The usual "Sign in with ChatGPT" credential (`chatgpt-token-sharing`) and API keys **do not expose ChatGPT quota**: the ChatGPT backend returns 401 `no_matching_rule` and the token-sharing JWT does not include `chatgpt_account_id`. In that case Subs Usage makes no network call by default: it returns `unavailable`, leaves the ring neutral grey and shows an explanation with an informational link to `https://chatgpt.com/settings/usage`.

Ways to see real quota:

1. **Legacy Codex OAuth in Rune (recommended).** Go to **Settings › Providers › OpenAI** and choose **Codex device code (legacy)** (or **Codex browser (legacy)**) and make sure that connection is **active**. The plugin only uses OpenCode's active connection and does not silently switch accounts. This path is supported and covered by mocks/fixtures; the real login inside Rune is still pending live verification.
2. **Codex CLI fallback (opt-in, read-only).** Install Codex CLI, run `codex login` and start Rune/server with `OPENCODE_SUBS_USAGE_CODEX_CLI=1`. **Risk:** it may show the quota of the account you used for `codex login` even if OpenCode's active connection is token-sharing, an API key or another account, because the plugin cannot compare accounts. Verified live on 2026-12-17 with `@openai/codex` `0.178.0` in an isolated profile: RPC `status: "ok"` with `5h` (~1 % remaining) and `Weekly` (~49 %), and the real screenshot above.

You can also connect Codex from the OpenCode CLI, against the same service Rune uses (use your installation's binary: `opencode` or `opencode-cli`):

```bash
opencode auth login openai --method chatgpt-browser   # or --method chatgpt-headless
opencode auth list                                   # check the created connection
opencode auth switch openai                          # make it active if needed
```

- `chatgpt-headless` uses device code at `https://auth.openai.com/codex/device`. If your ChatGPT account has device sign-in disabled for Codex, the page tells you to enable it in security settings and won't let you continue: enable it or use `chatgpt-browser`.
- `chatgpt-browser` opens OAuth in the browser with a callback on `localhost:1455` (or `1457`): the port must be free.
- If the OpenCode server restarts mid-flow, authorization fails with `ECONNREFUSED`; rerun the command.

Exact steps, warnings and limits are in [docs/OPENAI.md](docs/OPENAI.md).

### Claude, Gemini and GitHub Copilot

Remote usage checks are opt-in per provider. The endpoints are internal/undocumented OAuth APIs and **have not been verified live** against real accounts in this round; they are covered by fixtures/mocks and any drift degrades to honest states without inventing percentages:

- **Claude:** `api.anthropic.com/api/oauth/usage`; may return aggressive 429s. Supports `5h`, `Weekly`, `Weekly · <model>` (Fable, Opus, Sonnet…) and `Monthly · Usage credits` when the endpoint exposes them. Neither `~/.claude/.credentials.json` nor the macOS Keychain is read.
- **Gemini:** Code Assist `loadCodeAssist` + `retrieveUserQuota`; consumer Gemini CLI/Code Assist accounts have been retired (June 18, 2026) and may return `gemini-not-eligible`. The `google-ai-plan` integration (Google AI Ultra) uses a shared monthly allowance with no public usage endpoint and returns `gemini-ai-plan-usage-unavailable` without a network call. `~/.gemini/oauth_creds.json` is not read.
- **GitHub Copilot:** internal API `api.github.com/copilot_internal/user`; `github.com` only (no GitHub Enterprise), some plans return `copilot-unlimited-credits` or `copilot-plan-only`, and `copilot-no-data` when there is no data. `~/.config/github-copilot` is not read.

Full details and reasons are in [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Usage

Open a **session** (the `session.header` slot only exists in the session view, not in Home or drafts):

- **Hover** over a ring: opens its popover below. If you move the pointer into the popover, it stays open; leaving the area closes it after a 0.25 s delay.
- **Click or Enter** on the ring: toggles the popover. **Escape** or the host close (scrim) closes it. Focus/keyboard attributes are present, but keyboard activation could not be exercised with the headless harness.
- **Critical ring:** overlaid red dot. **Stale ring:** dimmed ring with an amber dot; the popover shows the stale notice and the last update time. **No connected providers:** discreet neutral ring with no popover.
- The displayed windows depend on the provider (see the provider table). Gemini shows the worst bucket per tier as `Daily · Pro`, `Daily · Flash`, etc.; Copilot shows premium quota as `Monthly` (or `Monthly · Chat` when only chat data is available); Claude shows `5h`, `Weekly`, optionally `Weekly · <model>` and `Monthly · Usage credits`.

### Updating the plugin from Rune

Open **Settings → Subs Usage** (or run **Subs Usage Settings** from the command palette) and use the **Check for updates** row:

1. **Check** compares the installed version (`1.0.0`) with the published `package.json`. Nothing runs at startup.
2. If a newer version exists on Linux, **Download** fetches `opencode-subs-usage.zip` and `SHA256SUMS` from the latest release and verifies the SHA-256 checksum, archive safety and manifest/required files.
3. **Ready to install** shows the backup path and waits for **Install**. **Cancel** returns to "available" without touching anything. On failure the previous files are restored; if restoration also fails, the notice keeps the backup path for manual recovery.
4. Restart OpenCode (Restart menu or close/reopen Rune) and accept **Enable plugin "Subs Usage"?** again, because the trust hash of `gui/` changed.

The backup is saved under `<App.PluginDataDir()>/backups/<version>-<timestamp>` (shown in the confirmation row). In-app install requires the auto-discovered install in `<config>/plugins/opencode-subs-usage` and standard Linux tools (`bash`, `base64`, `sha256sum`, `unzip`, `find`, `cp`, `mkdir`, `chmod`, `python3`). On Windows/macOS, or when loaded from another directory, the row falls back to the release notes link for a manual install. See [docs/INSTALL.md](docs/INSTALL.md).

## Security and privacy

- **Credentials only on the server.** The server (`src/`) is the only process that reads credentials via `ctx.integration.connection.active/resolve` and makes requests to quota providers. The GUI (`gui/`) does not use `Secrets`, `/api/credential` or `Server.RequestAsync`; quota data only arrives through `Server.RpcAsync("subs-usage", "get", …)`. `Http.FetchAsync` and `Process` are limited to the on-demand updater modules (fixed GitHub URLs; local Linux hash/unzip/backup/install commands) and are never used at startup.
- **Sanitised DTO.** `src/dto.js` rebuilds every object field by field from a whitelist and `src/rpc.js` validates it with Standard Schema. Tokens, refresh tokens, API keys, emails, `orgID`, `accountID`, `clientID` and provider error bodies never leave the server and are never logged.
- **Minimal credential resolution.** `active()` does not refresh tokens. Only `type: "credential"` connections are accepted; `env` connections or those without a valid type are filtered out and become `not-connected`. OpenAI's offline classifications are cached for 5 min per connection identity.
- **Watch out for `resolve()`.** Under OpenCode's policy, `connection.resolve()` **can refresh and persist an expired OAuth token**. The plugin minimises this with a 60 s TTL, per-process single-flight, a 5 min cache for opt-in providers and avoiding `resolve()` when not needed, but it does not promise it will never trigger refreshes, nor does it coordinate multiple server windows/processes.
- **Bounded network.** Fixed URLs, `redirect: "error"`, 10 s timeout and a 256 KB cap enforced **during** reading (Content-Length + stream with cancel/abort). 401/403 errors, rejected requests and invalid data clear the last good value; only transient failures (network, timeout, 5xx/408/425, 429) keep `stale`. The updater uses its own fixed GitHub URLs: a 5 s/4096-byte check GET and a 60 s download of the fixed release zip and `SHA256SUMS` (≤ 64 MiB / 4 KiB).
- **Opt-in and local files.** Claude/Gemini/Copilot make no network calls without their flag and do not read their CLIs' credential files. The Codex CLI fallback is read-only with explicit opt-in, does not refresh `auth.json` and may mix accounts. The GUI only opens `https://chatgpt.com/settings/usage` (exact match) and release-note URLs under `https://github.com/javicordero/opencode-subs-usage/releases/`.
- **Safe installation and updates by default.** `scripts/install.sh` is dry-run unless `--apply` is passed, does not elevate privileges, validates paths without following symlinks and only modifies the plugin folder. Rune prompts **Enable** and ties consent to the SHA-256 hash of `gui/`; there is no automatic update. The manual updater requires confirmation, verifies SHA-256 and archive/manifest contents, backs up before replacing and restores on failure; Linux only for in-app install.

More detail in [docs/SECURITY.md](docs/SECURITY.md).

## Limitations and compatibility

- **Host:** Psychoscript contract **1.21**, tested on **OpenCode Dev `0.0.0-dev-1481`** (Linux). Compatibility with 1.20 or future builds is not guaranteed without verification; `session.header`, `Popover` and `Server.RpcAsync` are experimental APIs from a `dev` build.
- **Verified platforms:** Linux only, with isolated headless Rune (`--plugin-dir`/`--live`). Not tested in a real Wayland/X11 window, nor on Windows/macOS, nor with the user's real Rune app.
- **UI scope:** header + popover plus the **Subs Usage** settings page and palette command (manual update check/install). There is no `/quota` command, separate quota panel or credit balances/amounts (quota percentages only); nor per-window concentric rings. Model variants only appear as scoped rows (e.g. `Weekly · Opus` or `Daily · Pro`).
- **Updater:** on-demand only (no startup/background checks); in-app download/install only on Linux and only for the auto-discovered install in `<config>/plugins/opencode-subs-usage`; other cases fall back to the release notes link. Checksum verification relies on the same HTTPS/GitHub origin (no separate signature), requires a release with `opencode-subs-usage.zip` and `SHA256SUMS`, and has not been exercised against a live GitHub release (covered with mocked `Http`/`Process`). The download temp folder is not cleaned automatically; restart and **Enable** are required after installing.
- **OpenAI:** token-sharing and API keys do not provide quota; legacy login inside Rune is pending live verification; the Codex CLI fallback may mix accounts; the live `Resets` row is pending (the observed real payload had no reset credits and it is only covered by fixtures/synthetic screenshots).
- **Claude, Gemini and GitHub Copilot:** their remote endpoints have not been verified live; they are internal/undocumented APIs and may change. Gemini may return `gemini-not-eligible` (Code Assist) or `gemini-ai-plan-usage-unavailable` (Google AI Ultra); Copilot does not support GitHub Enterprise and may return `copilot-unlimited-credits`, `copilot-plan-only` or `copilot-no-data`.
- **Remote servers:** GUI plugins are loaded only from the server's local sidecar; if the active server is remote, the server plugin must be installed on that server to answer the RPC.
- **Date/windows:** screenshots show point-in-time values that depend on the account and the moment.

Full list in [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Development and tests

```bash
npm ci            # installs only typescript (devDependency)
npm run check     # tsc --noEmit + node --test
npm test          # only node --test (164 tests in current output)
```

- Tests use `node:test` with mocks and synthetic fixtures, with no real network or credentials: Go/wham/Anthropic/Gemini/Copilot parsing, token-sharing/API key without network, Codex CLI opt-in and expiry, offline detection, opt-in flags, 5 min cache, 429/`Retry-After`/`stale`, `http.js` (GET/POST, stream, 256 KB cap, timeout), DTO sanitisation, RPC schemas, `en`/`es` i18n parity, static contract against `types/`, GUI render/controller with mocks and the updater flow/IO/settings renderer with stubbed services.
- `types/` contains the frozen copy of the host's 1.21 contract.
- `bash scripts/validate.sh /path/to/opencode-dev` runs an isolated headless smoke test with `--plugin-dir` on a fixture session and checks that the two base rings (`openai`/`opencode-go`) sit before `session-header-context` and that there are no rejected icons.
- `python3 scripts/pack.py --output /path/to/pkg.zip --fixed-name` builds the deterministic runtime zip and, with `--fixed-name`, also `opencode-subs-usage.zip` and `SHA256SUMS`. The plugin is not distributed on npm; these archives are intended to be published as a repository release.
- E2E runs always use temporary `HOME`, XDG and `RUNE_DIRS_ROOT` and a dedicated `opencode-cli serve` on a free port; never the real profile. Methodology and evidence in [docs/E2E.md](docs/E2E.md). If the default temporary directory has limited quota, use `TMPDIR`.

## Documentation

- [Installation](docs/INSTALL.md)
- [Architecture](docs/ARCH.md)
- [Providers (Claude, Gemini and GitHub Copilot)](docs/PROVIDERS.md)
- [Configuring OpenAI and real quota](docs/OPENAI.md)
- [Security](docs/SECURITY.md)
- [Limitations and compatibility](docs/LIMITATIONS.md)
- [E2E verification](docs/E2E.md)
- [Analysis of reference plugins](docs/research.md)
- [Demo media](docs/media/README.md)

## Author

Built and maintained by Javier Cordero.

Follow me for new projects, software development and AI experiments.

[GitHub](https://github.com/javicordero) · [X / Twitter](https://x.com/javicordero_dev) · [LinkedIn](https://www.linkedin.com/in/javier-cordero-toscano/)

## License and trademarks

[MIT](LICENSE)

Copyright (c) 2026 opencode-subs-usage contributors. The reference plugins analysed in `docs/research.md` are also MIT; the implementation is our own and no proprietary code was copied.

**Trademarks and third parties.** OpenAI, ChatGPT and the Blossom symbol are trademarks of OpenAI; OpenCode is a trademark of its owner; Anthropic/Claude, Gemini and GitHub Copilot are trademarks of their respective owners. They are used only to identify the services; this is an independent plugin and is not affiliated with those owners. The icons in `gui/icons/` are static monochrome SVGs using `currentColor`: the official OpenAI Blossom (2025, cropped to the symbol; source Wikimedia Commons / OpenAI brand kit), the official OpenCode logo (4:5 aspect ratio centred in 24×24, two tones with `fill-opacity`) and public Simple Icons paths adapted for Anthropic, Gemini and Copilot. Sources and details in [docs/PROVIDERS.md](docs/PROVIDERS.md).

**Name note.** The current repository, package and id name is `opencode-subs-usage`; the visible name is "Subs Usage" and the RPC id is `subs-usage`. It replaces the previous provisional name `opencode-subs-quota` ("Subs Quota"). Any change in `gui/*` changes the trust hash and Rune asks for Enable again.

An independent, open source plugin for OpenCode Desktop.
