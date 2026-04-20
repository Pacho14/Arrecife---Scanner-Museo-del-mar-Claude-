# 🪸 Arrecife Scanner · AR Dinámico

Sistema web de escaneo AR estilo iOS con cambio automático de máscara por QR,
auto-encuadre iOS-like, recorte por forma, y arrecife interactivo en tiempo real.

## Arquitectura (2 componentes)

| Página                         | Ruta        | Qué hace                                     |
|--------------------------------|-------------|----------------------------------------------|
| **Scanner dinámico**           | `/`         | Cámara + overlay SVG + QR switch + captura   |
| **Arrecife interactivo**       | `/reef`     | Criaturas nadando con SSE en vivo            |
| Generador de QR (especies)     | `/qr`       | QRs imprimibles de `MASK:PEZ` y `MASK:TORTUGA` |

Backend: **Express + SSE + Multer** en un solo puerto.

## Correr

```bash
npm install
node server.js
```

O en Windows: doble click en `INICIAR.bat`.

Abre:
- Scanner : <http://localhost:3000/>
- Arrecife: <http://localhost:3000/reef>
- QR codes: <http://localhost:3000/qr>

## Cómo funciona el scanner

1. **Detección de QR** (cada frame, via jsQR). El payload se mapea a una especie
   por tokens (`pez`, `fish`, `tortuga`, `turtle`). Al detectar, el overlay SVG
   cambia automáticamente.
2. **Calidad de encuadre**: el [detector](public/js/detector.js) analiza un ROI
   del video y mide 5 señales dentro de la forma de la máscara: brillo, contraste,
   densidad de bordes, separación con el exterior y centrado horizontal.
3. **Estabilidad tipo iOS**: el anillo inferior-izquierdo llena progreso; al
   llegar a 100% por ~900 ms se dispara la captura automática.
4. **Recorte por forma**: al capturar, el video se recorta con el `Path2D` del
   SVG como `clip`, produciendo un PNG con **fondo transparente**.
5. **Envío**: `POST /api/capture` sube al servidor, que difunde por **SSE** al
   arrecife para que aparezca al instante.

## Atajos del scanner

- `Espacio` → captura manual
- Botón **Auto / Manual** → desactiva captura automática
- Botón **Cámara** → alterna frontal/trasera
- Botón **Especie** → cambia manualmente entre pez y tortuga

## API

| Método | Ruta                        | Descripción                            |
|-------:|-----------------------------|----------------------------------------|
| GET    | `/api/health`               | Estado + conteo                        |
| GET    | `/api/creatures`            | Listado completo                       |
| POST   | `/api/capture`              | Sube PNG (multipart `image` + `species`) |
| DELETE | `/api/creatures/:id`        | Elimina una                            |
| DELETE | `/api/creatures`            | Vacía el arrecife                      |
| GET    | `/api/events`               | SSE: `creature:new`, `creature:removed`, `creature:cleared` |

## Estructura

```
SCANNER ARRECIFE CLAUDE/
├── server.js                   (Express + SSE + Multer)
├── package.json
├── INICIAR.bat                 (Windows launcher)
├── creatures.json              (auto-generado)
├── uploads/                    (auto-generado)
├── Mascara pez.svg             (fuente de forma)
├── Mascara Tortuga.svg
├── qr-code mascara pez.png     (QR impreso · alterna con /qr)
├── qr-code mascara tortuga.png
└── public/
    ├── index.html              (Scanner)
    ├── reef.html               (Arrecife)
    ├── qr.html                 (Generador de QR)
    ├── css/
    │   ├── tokens.css
    │   ├── scanner.css
    │   └── reef.css
    └── js/
        ├── species.js          (registry de máscaras + resolver QR)
        ├── detector.js         (scoring de encuadre)
        ├── scanner.js          (cámara + QR + captura)
        └── reef.js             (motor de nado + SSE)
```

## Móvil (mismo WiFi)

El servidor loguea las IPs de LAN. Desde el móvil abre `http://<tu-ip>:3000/`.

> **iOS** requiere HTTPS para acceso a cámara. Si necesitas probar desde iPhone/iPad,
> corre detrás de un proxy HTTPS (mkcert, ngrok, Caddy, etc.). En escritorio y
> Android funciona directo sobre HTTP/localhost.

## Personalización rápida

- **Nueva especie**: añade una entrada en [species.js](public/js/species.js) con
  su `viewBox`, `path` SVG y `qrTokens`.
- **Sensibilidad de estabilidad**: ajusta `STABILITY_TARGET_MS` y umbrales
  `quality >= 75 / 45` en [detector.js](public/js/detector.js).
- **Look & feel**: los design tokens viven en [tokens.css](public/css/tokens.css).
