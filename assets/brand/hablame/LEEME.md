# Háblame — identidad visual

Vectorizado a partir de `fuente/hablame-original.webp`. El **SVG es la fuente de verdad**; los PNG son renders de esos SVG.

## Piezas

| Archivo | Uso |
|---|---|
| `svg/hablame-simbolo.svg` | Turpial con ondas de voz. Isotipo principal, fondos claros. |
| `svg/hablame-simbolo-sin-ondas.svg` | Turpial solo, cuando las ondas no caben o estorban. |
| `svg/hablame-simbolo-fondo-oscuro.svg` | Turpial con contorno crema para fondos oscuros (tema Tinta). |
| `svg/hablame-simbolo-mono-negro.svg` / `-mono-crema.svg` | Una sola tinta: sellos, grabados, impresión a 1 color. |
| `svg/hablame-texto.svg` / `-crema.svg` | Logotipo "Háblame" solo (tinta / crema para fondo oscuro). |
| `svg/hablame-logo-vertical(-crema).svg` | Turpial sobre el texto (composición original). |
| `svg/hablame-logo-horizontal(-crema).svg` | Turpial a la izquierda del texto: cabeceras, firmas, web. |
| `svg/hablame-icono-app.svg` | Icono de app cuadrado a sangre (el sistema redondea las esquinas). |
| `svg/hablame-icono-maskable.svg` | Icono maskable de Android: el pájaro dentro de la zona segura del 80 %. |
| `svg/hablame-icono-monocromo.svg` | Silueta para iconos temáticos de Android (`purpose: "monochrome"`). |
| `svg/hablame-icono-app-texto.svg` | Mosaico con texto, igual al original. Tiendas y presentaciones, no como icono de launcher. |
| `svg/favicon.svg` | Favicon vectorial (mosaico crema redondeado, sin ondas para leerse a 16 px). |
| `svg/og-image.svg` | Imagen para compartir en redes (1200×630). |

## Rasterizados

- `png/`: cada logo a 1024, 2048 y 4096 px de ancho (el símbolo también a 512), con fondo transparente.
- `app/`: `icon-{192,512,1024}.png`, `icon-maskable-{192,512,1024}.png`, `icon-monochrome-512.png`, `apple-touch-icon.png` (180 px, opaco) e `icono-app-texto-{1024,2048}.png`.
- `favicon/`: `favicon.ico` (16/32/48/64/128/256), `favicon-{16,32,48,96}.png` y `favicon.svg`.
- `social/`: `og-image-1200x630.png` y `@2x` (`2400x1260`).

## Color

| Rol | Hex |
|---|---|
| Plumaje negro | `#181518` |
| Texto | `#171319` |
| Pico (faceta superior / inferior) | `#3B353C` / `#423C41` |
| Ojo / franja del ala | `#FEFEFC` / `#FEF9ED` |
| Ondas de voz | `#FEB906` |
| Pecho (degradado) | `#FD8408` → `#FEB30A` → `#FED715` |
| Cola, faceta clara | `#FC9B08` → `#FCC20D` |
| Cola, faceta oscura | `#FB6B09` → `#FD8606` |
| Fondo del mosaico | `#FDF8EC` |
| Texto sobre oscuro | `#F5EDE0` (`--ink` del tema Tinta) |

## Reglas

- Deja alrededor del logo un margen libre de al menos la altura de la "H".
- No pongas el símbolo a color sobre fondo oscuro sin contorno: usa `-fondo-oscuro`.
- No deformes, rotes ni recolorees el turpial. Para una sola tinta usa las versiones `mono`.
- Tamaño mínimo: el símbolo a 24 px y el logo horizontal a 96 px de ancho. Por debajo, usa el favicon.
