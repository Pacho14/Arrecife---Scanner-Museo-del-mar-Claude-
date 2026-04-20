/* ============================================================
   FRAME QUALITY DETECTOR
   - Analiza un ROI del video y estima qué tan bien está encuadrado
     un dibujo dentro del contorno de la máscara.
   - Combina 4 señales:
       1. Contenido dentro del path (via clip mask)
       2. Densidad de bordes (edge density)
       3. Contraste / varianza de luminancia
       4. Centrado horizontal del contenido
   - Devuelve score 0-100 + detalles.
============================================================ */
(function () {
    /**
     * Prepara una máscara binaria (1 = dentro del path, 0 = fuera)
     * en el tamaño del ROI. Se cachea por (species, w, h).
     */
    const maskCache = new Map();
    function getMaskBitmap(species, roiW, roiH) {
        const key = `${species.id}_${roiW}_${roiH}`;
        let entry = maskCache.get(key);
        if (entry) return entry;

        const canvas = document.createElement('canvas');
        canvas.width = roiW;
        canvas.height = roiH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        const [, , vbW, vbH] = species.viewBoxArr;
        // Ajustar path al ROI con 10% de margen
        const scale = Math.min(roiW / vbW, roiH / vbH) * 0.95;
        const drawW = vbW * scale;
        const drawH = vbH * scale;
        const offsetX = (roiW - drawW) / 2;
        const offsetY = (roiH - drawH) / 2;

        ctx.fillStyle = '#000';
        ctx.save();
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);
        try {
            const p = new Path2D(species.path);
            ctx.fill(p);
        } catch (e) {
            ctx.restore();
            return null;
        }
        ctx.restore();

        const imgData = ctx.getImageData(0, 0, roiW, roiH);
        const bits = new Uint8Array(roiW * roiH);
        for (let i = 0, j = 0; i < imgData.data.length; i += 4, j++) {
            bits[j] = imgData.data[i + 3] > 32 ? 1 : 0;
        }
        entry = { bits, width: roiW, height: roiH, pathCanvas: canvas };
        maskCache.set(key, entry);
        return entry;
    }

    /**
     * Analiza un ROI (datos RGBA) dado un species.
     */
    function analyze(imageData, species) {
        const w = imageData.width;
        const h = imageData.height;
        const data = imageData.data;
        const maskBmp = getMaskBitmap(species, w, h);
        if (!maskBmp) return { score: 0, quality: 'idle', reason: 'no-mask' };

        const maskBits = maskBmp.bits;

        let insideCount = 0, outsideCount = 0;
        let insideLumaSum = 0, insideLumaSqSum = 0;
        let insideEdgeCount = 0;
        let outsideLumaSum = 0;

        // Pre-compute luma para cada pixel
        const luma = new Float32Array(w * h);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const idx = (y * w + x) * 4;
                const l = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
                luma[y * w + x] = l;
            }
        }

        // Edge density inside mask: usa diferencia con pixel derecho y abajo
        // Para velocidad: muestreo cada 2 pixels
        const step = 2;
        const horizDensity = new Int32Array(w);
        const horizCount = new Int32Array(w);

        for (let y = 0; y < h - step; y += step) {
            for (let x = 0; x < w - step; x += step) {
                const pos = y * w + x;
                const l = luma[pos];
                const lR = luma[pos + step];
                const lD = luma[(y + step) * w + x];
                const gx = Math.abs(l - lR);
                const gy = Math.abs(l - lD);
                const gmag = gx + gy;

                if (maskBits[pos]) {
                    insideCount++;
                    insideLumaSum += l;
                    insideLumaSqSum += l * l;
                    if (gmag > 28) insideEdgeCount++;
                    // densidad horizontal
                    if (gmag > 28) {
                        horizDensity[x]++;
                        horizCount[x]++;
                    }
                } else {
                    outsideCount++;
                    outsideLumaSum += l;
                }
            }
        }

        if (insideCount < 20) return { score: 0, quality: 'idle', reason: 'no-inside' };

        // Métricas
        const meanInside = insideLumaSum / insideCount;
        const varInside = (insideLumaSqSum / insideCount) - meanInside * meanInside;
        const stdInside = Math.sqrt(Math.max(0, varInside));
        const meanOutside = outsideCount > 0 ? outsideLumaSum / outsideCount : 128;

        const edgeRatio = insideEdgeCount / insideCount; // 0-1
        const brightness = meanInside;                    // 0-255
        const contrast = stdInside;                       // 0-~80
        const lightSep = Math.abs(meanInside - meanOutside); // 0-255

        // Centrado horizontal: analiza donde está el "peso" del contenido dentro de la máscara
        let weightSum = 0, posSum = 0, first = -1, last = -1;
        for (let x = 0; x < w; x++) {
            if (horizDensity[x] > 1) {
                weightSum += horizDensity[x];
                posSum += horizDensity[x] * x;
                if (first < 0) first = x;
                last = x;
            }
        }
        let centeringScore = 0.5;
        if (weightSum > 30 && first >= 0) {
            const center = posSum / weightSum;
            const deviation = Math.abs(center - w / 2);
            const tol = w * 0.15;
            centeringScore = Math.max(0, 1 - deviation / tol);
        }

        // Puntuación compuesta
        // 1) Brillo razonable (evita cámara tapada)
        const brightnessScore = brightness > 30 && brightness < 230 ? 1 : 0.3;
        // 2) Contraste dentro (hay contenido)
        const contrastScore = Math.min(1, contrast / 38);
        // 3) Bordes dentro (hay líneas / dibujo)
        const edgeScore = Math.min(1, edgeRatio / 0.08);
        // 4) Diferencia con exterior (fondo distinto de dibujo)
        const sepScore = Math.min(1, lightSep / 35);

        const score = (
            brightnessScore * 10 +
            contrastScore   * 30 +
            edgeScore       * 30 +
            sepScore        * 15 +
            centeringScore  * 15
        );

        let quality;
        if (score >= 75) quality = 'locked';
        else if (score >= 45) quality = 'detected';
        else quality = 'idle';

        return {
            score: Math.round(Math.min(100, Math.max(0, score))),
            quality,
            brightness,
            contrast,
            edgeRatio,
            centeringScore
        };
    }

    window.FrameDetector = { analyze };
})();
