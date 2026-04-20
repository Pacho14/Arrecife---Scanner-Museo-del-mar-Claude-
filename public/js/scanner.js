/* ============================================================
   SCANNER · orquesta cámara, detección, QR, captura y envío
============================================================ */
(function () {
    // DOM
    const $ = (s) => document.querySelector(s);
    const video = $('#video');
    const viewfinder = $('#viewfinder');
    const maskSvg = $('#maskSvg');
    const statusText = $('#statusText');
    const qrStatus = $('#qrStatus');
    const qrChip = $('#qrChip');
    const ringFg = $('#ringFg');
    const ringLabel = $('#ringLabel');
    const flashOverlay = $('#flashOverlay');
    const speciesEmoji = $('#speciesEmoji');
    const speciesName = $('#speciesName');
    const speciesHint = $('#speciesHint');
    const qualityPct = $('#qualityPct');
    const qualityHint = $('#qualityHint');
    const creatureCount = $('#creatureCount');
    const reefStatus = $('#reefStatus');
    const galleryStrip = $('#galleryStrip');
    const galleryCount = $('#galleryCount');
    const toasts = $('#toasts');
    const cameraError = $('#cameraError');
    const cameraErrorMsg = $('#cameraErrorMsg');
    const sampleCanvas = $('#sampleCanvas');
    const captureCanvas = $('#captureCanvas');
    const modeLabel = $('#modeLabel');

    // Controles
    const btnCapture = $('#btnCapture');
    const btnToggleMode = $('#btnToggleMode');
    const btnSwitchCam = $('#btnSwitchCam');
    const btnSpecies = $('#btnSpecies');
    const btnClear = $('#btnClear');

    const API = `${location.origin}`;
    const RING_CIRC = 2 * Math.PI * 44; // 276.46

    // Estado
    const state = {
        species: 'pez',
        stream: null,
        facing: 'environment',
        autoMode: true,
        stability: 0, // 0..1 progreso hacia captura
        lastScore: 0,
        lastCapture: 0,
        captures: [],
        qrLastRaw: null,
        qrCooldown: 0,
        running: false
    };

    const STABILITY_TARGET_MS = 900;   // tiempo en "locked" para disparar
    const CAPTURE_COOLDOWN_MS = 2500;
    const QR_SWITCH_COOLDOWN_MS = 2000;

    // ============================================================
    // Setup máscara SVG overlay
    // ============================================================
    function renderMask() {
        const sp = window.SPECIES[state.species];
        maskSvg.setAttribute('viewBox', sp.viewBox);
        maskSvg.innerHTML = `<path class="mask-shape" d="${sp.path}"></path>`;
        speciesEmoji.textContent = sp.emoji;
        speciesName.textContent = sp.name;
    }

    // ============================================================
    // Toast
    // ============================================================
    const toastIcons = { success: '✓', info: '◇', warning: '⚠', danger: '✕' };
    function toast(msg, type = 'info', ttl = 3000) {
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        el.innerHTML = `<span class="toast-icon">${toastIcons[type] || '◇'}</span><span>${msg}</span>`;
        toasts.appendChild(el);
        setTimeout(() => {
            el.classList.add('leaving');
            setTimeout(() => el.remove(), 400);
        }, ttl);
    }

    // ============================================================
    // Camera
    // ============================================================
    async function startCamera() {
        stopStream();
        try {
            const constraints = {
                video: {
                    facingMode: state.facing,
                    width: { ideal: 1280 },
                    height: { ideal: 960 }
                },
                audio: false
            };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            state.stream = stream;
            video.srcObject = stream;
            await video.play();

            cameraError.classList.remove('show');
            state.running = true;

            // mirror sólo si es frontal
            viewfinder.classList.toggle('mirrored', state.facing === 'user');

            setStatus('Buscando dibujo…');
            loop();
        } catch (err) {
            console.error('Camera error:', err);
            cameraErrorMsg.textContent = err.message + ' · En móviles iOS debes usar HTTPS.';
            cameraError.classList.add('show');
            setStatus('Sin cámara');
            toast('No se pudo acceder a la cámara', 'danger', 4500);
        }
    }

    function stopStream() {
        if (state.stream) {
            state.stream.getTracks().forEach(t => t.stop());
            state.stream = null;
        }
    }

    function setStatus(text) { statusText.textContent = text; }
    function setVFState(s) { viewfinder.dataset.state = s; }

    // ============================================================
    // Main loop: análisis + QR + decisiones
    // ============================================================
    let lastLoopTs = performance.now();

    function loop() {
        if (!state.running) return;
        const now = performance.now();
        const dt = now - lastLoopTs;
        lastLoopTs = now;
        const vw = video.videoWidth;
        const vh = video.videoHeight;

        if (vw && vh) {
            // ROI: cuadro central con aspect ratio del viewfinder
            const vf = viewfinder.getBoundingClientRect();
            const vfAspect = vf.width / vf.height;
            const videoAspect = vw / vh;

            let cropW, cropH, cx, cy;
            if (videoAspect > vfAspect) {
                // video más ancho: recortamos a los costados
                cropH = vh;
                cropW = vh * vfAspect;
            } else {
                cropW = vw;
                cropH = vw / vfAspect;
            }
            cx = (vw - cropW) / 2;
            cy = (vh - cropH) / 2;

            // downscale para performance: ancho objetivo ~260px
            const analysisW = 260;
            const analysisH = Math.round(analysisW / vfAspect);
            sampleCanvas.width = analysisW;
            sampleCanvas.height = analysisH;
            const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
            sctx.drawImage(video, cx, cy, cropW, cropH, 0, 0, analysisW, analysisH);

            // QR scanning (cada 2 frames aprox)
            if (window.jsQR) {
                const qrData = sctx.getImageData(0, 0, analysisW, analysisH);
                const code = jsQR(qrData.data, qrData.width, qrData.height, {
                    inversionAttempts: 'dontInvert'
                });
                if (code && code.data) {
                    handleQR(code.data);
                }
            }

            // Frame quality
            const sp = window.SPECIES[state.species];
            const roi = sctx.getImageData(0, 0, analysisW, analysisH);
            const q = window.FrameDetector.analyze(roi, sp);
            updateFromQuality(q, dt);
        }

        requestAnimationFrame(loop);
    }

    // ============================================================
    // Handle QR (switches species)
    // ============================================================
    function handleQR(raw) {
        const now = performance.now();
        qrStatus.textContent = raw.length > 24 ? raw.slice(0, 24) + '…' : raw;
        qrChip.classList.add('pulse');

        if (now < state.qrCooldown) return;

        const resolved = window.resolveSpeciesFromQR(raw);
        if (!resolved) return;
        if (resolved === state.species) {
            state.qrCooldown = now + 600;
            return;
        }

        state.species = resolved;
        state.qrCooldown = now + QR_SWITCH_COOLDOWN_MS;
        renderMask();
        resetStability();
        toast(`Especie: ${window.SPECIES[resolved].name} ${window.SPECIES[resolved].emoji}`, 'success');
    }

    // ============================================================
    // Stability + auto-capture
    // ============================================================
    function updateFromQuality(q, dt) {
        state.lastScore = q.score;
        qualityPct.textContent = q.score;

        // Suaviza la subida/bajada de estabilidad
        if (q.quality === 'locked') {
            state.stability = Math.min(1, state.stability + dt / STABILITY_TARGET_MS);
            setVFState('locked');
            setStatus('Encuadre perfecto · capturando…');
            qualityHint.textContent = 'Mantén el dibujo quieto';
        } else if (q.quality === 'detected') {
            state.stability = Math.max(0, state.stability - dt / (STABILITY_TARGET_MS * 1.2));
            setVFState('detected');
            setStatus('Dibujo detectado · centra y estabiliza');
            qualityHint.textContent = 'Acerca o aleja para mejor encuadre';
        } else {
            state.stability = Math.max(0, state.stability - dt / 600);
            setVFState('idle');
            setStatus('Coloca tu dibujo dentro del contorno');
            qualityHint.textContent = 'El contorno luminoso muestra dónde colocar';
        }

        const offset = RING_CIRC * (1 - state.stability);
        ringFg.style.strokeDashoffset = offset.toFixed(2);
        ringLabel.textContent = Math.round(state.stability * 100) + '%';

        const now = performance.now();
        if (state.autoMode && state.stability >= 1 && now - state.lastCapture > CAPTURE_COOLDOWN_MS) {
            capture('auto');
        }
    }

    function resetStability() {
        state.stability = 0;
        ringFg.style.strokeDashoffset = RING_CIRC;
        ringLabel.textContent = '0%';
    }

    // ============================================================
    // CAPTURE (mask-clipped)
    // ============================================================
    async function capture(mode = 'manual') {
        if (!state.running || !video.videoWidth) return;
        state.lastCapture = performance.now();

        // Flash UI
        flashOverlay.classList.remove('fire');
        // force reflow
        void flashOverlay.offsetWidth;
        flashOverlay.classList.add('fire');

        if (navigator.vibrate) navigator.vibrate(30);

        // ROI igual al loop
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const vf = viewfinder.getBoundingClientRect();
        const vfAspect = vf.width / vf.height;
        const videoAspect = vw / vh;
        let cropW, cropH, cx, cy;
        if (videoAspect > vfAspect) {
            cropH = vh; cropW = vh * vfAspect;
        } else {
            cropW = vw; cropH = vw / vfAspect;
        }
        cx = (vw - cropW) / 2;
        cy = (vh - cropH) / 2;

        // Salida a 720px ancho para peso razonable
        const outW = 720;
        const outH = Math.round(outW / vfAspect);

        captureCanvas.width = outW;
        captureCanvas.height = outH;
        const ctx = captureCanvas.getContext('2d');
        ctx.clearRect(0, 0, outW, outH);
        ctx.save();

        // Clip con forma del pez/tortuga
        const sp = window.SPECIES[state.species];
        const [, , vbW, vbH] = sp.viewBoxArr;
        const scale = Math.min(outW / vbW, outH / vbH) * 0.95;
        const drawW = vbW * scale;
        const drawH = vbH * scale;
        const offX = (outW - drawW) / 2;
        const offY = (outH - drawH) / 2;

        ctx.translate(offX, offY);
        ctx.scale(scale, scale);
        try {
            const p = new Path2D(sp.path);
            ctx.clip(p);
        } catch (e) {
            console.warn('Clip fail, exportando sin máscara:', e.message);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        // Mirror si es frontal
        if (state.facing === 'user') {
            ctx.translate(outW, 0);
            ctx.scale(-1, 1);
        }
        ctx.drawImage(video, cx, cy, cropW, cropH, 0, 0, outW, outH);
        ctx.restore();

        const blob = await new Promise(r => captureCanvas.toBlob(r, 'image/png'));
        if (!blob) return;

        // Preview local
        const url = URL.createObjectURL(blob);
        addThumb(url, sp);

        // Enviar al arrecife
        await sendToReef(blob, sp);

        resetStability();
    }

    // ============================================================
    // Upload
    // ============================================================
    async function sendToReef(blob, sp) {
        try {
            const fd = new FormData();
            fd.append('image', blob, `${sp.id}.png`);
            fd.append('species', sp.id);
            fd.append('width', captureCanvas.width);
            fd.append('height', captureCanvas.height);

            const res = await fetch(`${API}/api/capture`, { method: 'POST', body: fd });
            if (!res.ok) throw new Error('Upload failed');
            const data = await res.json();
            state.captures.push(data.creature);
            creatureCount.textContent = state.captures.length;
            toast(`${sp.name} enviado al arrecife`, 'success');
        } catch (err) {
            console.error(err);
            toast('No se pudo enviar al arrecife', 'warning');
        }
    }

    // ============================================================
    // Gallery thumbs
    // ============================================================
    function addThumb(url, sp) {
        const empty = galleryStrip.querySelector('.gallery-empty');
        if (empty) empty.remove();

        const thumb = document.createElement('div');
        thumb.className = 'thumb';
        thumb.innerHTML = `
            <img src="${url}" alt="${sp.name}">
            <span class="thumb-badge">${sp.emoji}</span>
        `;
        galleryStrip.prepend(thumb);
        galleryCount.textContent = galleryStrip.querySelectorAll('.thumb').length;
    }

    // ============================================================
    // Health polling + counts
    // ============================================================
    async function pollHealth() {
        try {
            const res = await fetch(`${API}/api/health`);
            const data = await res.json();
            reefStatus.textContent = 'online';
            reefStatus.style.background = 'rgba(52, 211, 153, 0.18)';
            reefStatus.style.color = 'var(--success)';
            reefStatus.style.borderColor = 'rgba(52, 211, 153, 0.4)';
            if (typeof data.count === 'number') creatureCount.textContent = data.count;
        } catch {
            reefStatus.textContent = 'offline';
            reefStatus.style.background = 'rgba(248, 113, 113, 0.15)';
            reefStatus.style.color = 'var(--danger)';
            reefStatus.style.borderColor = 'rgba(248, 113, 113, 0.4)';
        }
    }

    // ============================================================
    // Controls
    // ============================================================
    btnCapture.addEventListener('click', () => capture('manual'));
    btnToggleMode.addEventListener('click', () => {
        state.autoMode = !state.autoMode;
        modeLabel.textContent = state.autoMode ? 'Automático' : 'Manual';
        toast(state.autoMode ? 'Captura automática' : 'Captura manual', 'info', 1500);
    });
    btnSwitchCam.addEventListener('click', () => {
        state.facing = state.facing === 'environment' ? 'user' : 'environment';
        startCamera();
    });
    btnSpecies.addEventListener('click', () => {
        state.species = state.species === 'pez' ? 'tortuga' : 'pez';
        renderMask();
        resetStability();
        const sp = window.SPECIES[state.species];
        toast(`Especie: ${sp.name} ${sp.emoji}`, 'info', 1500);
    });
    btnClear.addEventListener('click', async () => {
        if (!confirm('¿Limpiar todo el arrecife? Esta acción no se puede deshacer.')) return;
        try {
            const res = await fetch(`${API}/api/creatures`, { method: 'DELETE' });
            const data = await res.json();
            toast(`Arrecife limpio · ${data.count} eliminadas`, 'info');
            creatureCount.textContent = '0';
            // limpiar thumbs locales
            galleryStrip.innerHTML = '<div class="gallery-empty">Aún no has capturado nada — muestra tu dibujo dentro del contorno luminoso.</div>';
            galleryCount.textContent = '0';
            state.captures = [];
        } catch {
            toast('No se pudo limpiar', 'warning');
        }
    });

    // atajo: barra espacio = capturar
    window.addEventListener('keydown', (e) => {
        if (e.code === 'Space' && !e.repeat) {
            e.preventDefault();
            capture('manual');
        }
    });

    // ============================================================
    // Init
    // ============================================================
    renderMask();
    pollHealth();
    setInterval(pollHealth, 10000);

    // Esperar a que jsQR esté cargado
    function waitForJsQR() {
        if (window.jsQR) return startCamera();
        setTimeout(waitForJsQR, 60);
    }
    waitForJsQR();

    window.addEventListener('beforeunload', stopStream);
})();
