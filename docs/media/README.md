# Media de documentación — Subs Usage

Estado: **demo en vídeo generada y verificada** (2026-12-18).

| Fichero | Formato | Duración | Resolución | Tamaño |
| --- | --- | --- | --- | --- |
| `subs-usage-demo.gif` | GIF animado, 12 fps, bucle infinito, sin audio | 22,0 s (264 fotogramas) | 960×540 | 1,92 MB (1,83 MiB) |
| `subs-usage-demo.mp4` | MP4 H.264 High (yuv420p, 30 fps) + AAC LC 48 kHz estéreo 192 kbps | 22,0 s | 1920×1080 | 1,63 MB (1,56 MiB) |
| `subs-usage-demo-poster.png` | PNG (fotograma en t=3,1 s) | — | 1920×1080 | 272 KB |

## Contenido y etiquetas

- **Datos sintéticos de ejemplo** generados por un paquete mock temporal fuera del repo; no se usó
  el perfil real, credenciales reales, red ni datos personales. El vídeo lo indica de forma
  persistente («Demo con datos sintéticos») y en el cierre («Demo con datos sintéticos de ejemplo»).
- Ventana aislada de OpenCode Desktop / Rune (interfaz del host en inglés) con el plugin real
  `gui/` cargado y servidor aislado en puerto libre. Subtítulos y rótulos en español.
- Proveedores y ventanas mostradas, alineados con la auditoría:
  - **OpenAI**: `5h`, `Weekly`, `Monthly` y fila `Resets` (`3 available`, `Expires in …`).
  - **OpenCode Go**: `5h` (8 %, crítico en rojo), `Weekly` (25 %, ámbar), `Monthly` (55 %, verde).
  - **Claude**: `5h` y `Weekly`.
  - **Gemini**: `Daily`.
  - **GitHub Copilot**: `Monthly`.
- Recorrido: anillos de estado en la cabecera (verde/ámbar/rojo y punto crítico), popover opaco con
  apertura/cierre animados, cursor con pulsos, cambio de proveedor, tema oscuro y tema claro,
  cierre con marca y nota de seguridad (credenciales solo en servidor, RPC saneado).
- Sin tokens, correos, IDs de cuenta/organización, rutas personales ni nombres de cuenta: solo se
  ve `workdir / Untitled session` y valores de cuota sintéticos.

## Proceso de generación (interno)

Demo generada en un entorno aislado con Rune/OpenCode y un fixture sintético de cuota, sin perfil real ni credenciales. Los scripts de captura, montaje y audio no se incluyen en el repositorio, por lo que la generación no es reproducible directamente desde este árbol.

El resultado se verificó con `ffprobe`/`ffmpeg` (duración 22,000 s, H.264+AAC, sin segmentos negros, GIF en bucle infinito) y con revisión visual de fotogramas y popovers.

## Integración en `README.md`

El README principal ya integra la demo activa: GIF inline con `![Subs Usage demo](docs/media/subs-usage-demo.gif)`, debajo el enlace al MP4 («Ver la demostración de 22 segundos con sonido (MP4)») y una nota indicando que la demo usa datos sintéticos de ejemplo.

Las capturas estáticas siguen en `docs/screenshots/`. El póster `subs-usage-demo-poster.png` está disponible como fotograma de apoyo, aunque no se referencia en el README.
