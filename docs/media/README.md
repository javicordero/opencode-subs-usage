# Media de documentación — Subs Usage

Estado: **demo en vídeo generada y verificada** (2026-12-18).

| Fichero | Formato | Duración | Resolución | Tamaño |
| --- | --- | --- | --- | --- |
| `demo.webp` y `demo-es.webp` | WebP animado, 12 fps, bucle infinito, sin audio. **Los que enseñan los README** | 17,5 s (210 fotogramas) | 800×450 | 2,1 MB cada uno |
| `demo.mp4` y `demo-es.mp4` | MP4 H.264 High, 60 fps + AAC. Enlazados desde los README. Interfaz redibujada con datos de ejemplo | 17,5 s | 1920×1080 | 7 MB cada uno |
| `subs-usage-demo.gif` | GIF animado, 12 fps, bucle infinito, sin audio | 25,0 s (300 fotogramas) | 960×540 | 2,65 MB (2,53 MiB) |
| `subs-usage-demo.mp4` | MP4 H.264 High (yuv420p, 30 fps) + AAC LC 48 kHz estéreo 192 kbps | 25,0 s | 1920×1080 | 2,11 MB (2,02 MiB) |
| `subs-usage-demo-poster.png` | PNG (fotograma en t=4,9 s) | — | 1920×1080 | 267 KB (261 KiB) |

## Contenido de la demo anterior (`subs-usage-demo.*`)

- **Todo en inglés** (intro, barra de marca, capítulos, subtítulos, UI del host/mock y outro); sin
  mezcla de idiomas.
- **Intro y outro de marca** en tarjeta oscura centrada con el icono de anillos, título
  «Subs Usage», tagline y rótulos de apoyo, con música/efectos sintetizados propios:
  - Intro: «Subscription quotas, right in your session header.» · `OPENCODE DESKTOP / RUNE`.
  - Demo: sesión aislada de OpenCode Desktop / Rune con anillos de los 5 proveedores, popovers
    opacos con apertura/cierre animados, cursor con pulsos y recorrido por OpenAI, OpenCode Go,
    Claude, Gemini y GitHub Copilot; cierre de seguridad y bloque de tema claro.
  - Outro: proveedores soportados, «Credentials stay on the server · Sanitized RPC»,
    «Light & dark themes · Demo with synthetic data» y la URL del repositorio
    `github.com/javicordero/opencode-subs-usage`.
- **Sin rótulo redundante bajo la cuota**: los subtítulos no etiquetan el periodo/ventana que se
  está viendo; las etiquetas reales de fila (`5h`, `Weekly`, `Monthly`, `Daily`, `Resets`)
  permanecen solo dentro del popover como parte de la UI.
- **Datos 100 % sintéticos de ejemplo** (paquete mock temporal fuera del repo; sin perfil real,
  credenciales, red ni datos personales). Se indica en la tarjeta de intro, en la barra superior
  («Synthetic demo data») y en el outro («Demo with synthetic data»).
- Proveedores y ventanas mostrados en la UI (interfaz del host en inglés):
  - **OpenAI**: `5h`, `Weekly`, `Monthly` y fila `Resets` (`3 available`, `Expires in …`).
  - **OpenCode Go**: `5h` (8 % crítico en rojo), `Weekly` (25 % ámbar), `Monthly` (55 % verde).
  - **Claude**: `5h` y `Weekly`.
  - **Gemini**: `Daily`.
  - **GitHub Copilot**: `Monthly`.
- Sin tokens, correos, IDs de cuenta/organización, rutas personales ni nombres de cuenta: solo se
  ve `workdir / Untitled session` y valores de cuota sintéticos.
- Audio sintetizado original (pad, plucks suaves, avisos de UI, campana de intro/outro), 48 kHz
  estéreo; máster final ≈ −16,9 LUFS integrados, pico −6,9 dBFS, sin clipping. La música y los
  efectos son propios; no se reutiliza audio de Scratch Chat.

## Proceso de generación (interno)

Demo generada en un entorno aislado con Rune/OpenCode y un fixture sintético de cuota, sin perfil
real ni credenciales:

- Captura con `opencode-dev --live --realtime --harness-writes --plugin-dir <repo>/gui --video`
  a 2400×1400 @30 fps contra un servidor `opencode-cli serve` aislado en puerto libre con el mock
  `subs-usage/get`, usando `HOME`, `XDG_*` y `RUNE_DIRS_ROOT` temporales fuera del repositorio.
  Un pre-roll de 1 s se recorta al montar.
- Composición 1920×1080 @30 fps con `ffmpeg`: fondo degradado SVG, logo, máscara redondeada,
  sombra, decoración orbital de intro/outro, overlay ASS (marca, capítulos, progreso, subtítulos en
  inglés, cursor vectorial, pulsos, tarjetas de intro/outro), corte limpio de tema con cursor
  continuo y audio WAV sintetizado.
- MP4: H.264 High CRF 17 + AAC 192 kbps (`volume=-5dB`); GIF: `palettegen` 256 colores +
  `paletteuse` bayer 2, 960×540 @12 fps; póster: fotograma t=4,9 s.

Los scripts de captura, montaje y audio (`capture_clips.py`, `build_visuals.py`,
`render_video.py`, `make_final.sh`) y el fixture `mock-subs-usage` se conservan únicamente
en un directorio temporal fuera del repositorio; por tanto la generación no es reproducible
directamente desde este árbol.

Verificado con `ffprobe`/`ffmpeg`: duración 25,000 s, H.264+AAC, sin segmentos negros
(`blackdetect`), audio audible sin clipping, GIF en bucle infinito (300 fotogramas; 25 muestras
de 1 s, todas distintas) y revisión visual de contact sheets, de cada proveedor y de las tarjetas
de intro/outro.
