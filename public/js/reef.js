/* ============================================================
   ARRECIFE · motor visual
   - Poll inicial + SSE en vivo para nuevas criaturas
   - Cada criatura es un sprite con física suave de nado
   - Popup inspector al click
============================================================ */
(function () {
    const $ = (s) => document.querySelector(s);
    const layer = $('#creatureLayer');
    const statCount = $('#statCount');
    const statSpecies = $('#statSpecies');
    const statusLine = $('#statusLine');
    const statusMsg = $('#statusMsg');
    const flyin = $('#flyin');
    const emptyReef = $('#emptyReef');
    const inspector = $('#inspector');
    const inspectorImg = $('#inspectorImg');
    const inspectorSp = $('#inspectorSp');
    const inspectorMeta = $('#inspectorMeta');
    const btnClearReef = $('#btnClearReef');
    const hud = $('#hud');
    const hudToggle = $('#hudToggle');
    const bubblesEl = $('#bubbles');

    const creatures = new Map(); // id -> { data, el, sim }

    // ============================================================
    // Bubbles
    // ============================================================
    function spawnBubble() {
        const b = document.createElement('div');
        b.className = 'bubble';
        const size = Math.random() * 18 + 6;
        b.style.width = b.style.height = `${size}px`;
        b.style.left = `${Math.random() * 100}%`;
        b.style.setProperty('--dur', `${Math.random() * 8 + 10}s`);
        b.style.setProperty('--drift', `${(Math.random() - 0.5) * 120}px`);
        b.style.setProperty('--delay', '0s');
        bubblesEl.appendChild(b);
        setTimeout(() => b.remove(), 22000);
    }
    setInterval(spawnBubble, 700);
    for (let i = 0; i < 10; i++) setTimeout(spawnBubble, i * 400);

    // ============================================================
    // Simulación de nado
    // ============================================================
    function createSim(W, H) {
        // spawn desde un borde
        const side = Math.floor(Math.random() * 4);
        let x, y, vx, vy;
        const speed = 0.5 + Math.random() * 0.8; // px/ms
        const angle = Math.random() * Math.PI * 2;
        vx = Math.cos(angle) * speed;
        vy = Math.sin(angle) * speed * 0.55;

        switch (side) {
            case 0: x = -60; y = Math.random() * H * 0.7 + 40; vx = Math.abs(vx); break;
            case 1: x = W + 60; y = Math.random() * H * 0.7 + 40; vx = -Math.abs(vx); break;
            case 2: x = Math.random() * W; y = -60; vy = Math.abs(vy); break;
            default: x = Math.random() * W; y = H * 0.6 + Math.random() * (H * 0.2); vy = -Math.abs(vy);
        }

        return {
            x, y, vx, vy,
            phase: Math.random() * Math.PI * 2,
            bobAmp: Math.random() * 6 + 2,
            bobFreq: 0.002 + Math.random() * 0.0015,
            turnCooldown: 1500 + Math.random() * 3000,
            size: 0.75 + Math.random() * 0.5
        };
    }

    function step(sim, dt, W, H) {
        // pequeño bob sinusoidal
        sim.phase += sim.bobFreq * dt;
        const bob = Math.sin(sim.phase) * sim.bobAmp;

        sim.x += sim.vx * dt;
        sim.y += sim.vy * dt + Math.cos(sim.phase * 0.8) * 0.01 * dt;

        sim.turnCooldown -= dt;
        if (sim.turnCooldown <= 0) {
            // ajuste leve de rumbo
            const curAng = Math.atan2(sim.vy, sim.vx);
            const spd = Math.hypot(sim.vx, sim.vy);
            const delta = (Math.random() - 0.5) * 0.7;
            const newAng = curAng + delta;
            sim.vx = Math.cos(newAng) * spd;
            sim.vy = Math.sin(newAng) * spd * 0.55;
            sim.turnCooldown = 1500 + Math.random() * 3000;
        }

        // límites: rebote suave con margen fuera
        const margin = 120;
        if (sim.x < -margin) { sim.vx = Math.abs(sim.vx); }
        if (sim.x > W + margin) { sim.vx = -Math.abs(sim.vx); }
        if (sim.y < -margin) { sim.vy = Math.abs(sim.vy) * 0.8; }
        if (sim.y > H - 40) { sim.vy = -Math.abs(sim.vy); }

        return bob;
    }

    // ============================================================
    // Render
    // ============================================================
    function renderCreatures(now, dt) {
        const W = innerWidth;
        const H = innerHeight;
        for (const c of creatures.values()) {
            const bob = step(c.sim, dt, W, H);
            const flip = c.sim.vx < 0 ? -1 : 1;
            const tilt = Math.atan2(c.sim.vy, Math.abs(c.sim.vx)) * 18; // grados
            c.el.style.transform =
                `translate3d(${c.sim.x.toFixed(1)}px, ${(c.sim.y + bob).toFixed(1)}px, 0) ` +
                `scale(${c.sim.size * flip}, ${c.sim.size}) ` +
                `rotate(${tilt.toFixed(1)}deg)`;
        }
    }

    let lastTs = performance.now();
    function tick(now) {
        const dt = Math.min(50, now - lastTs);
        lastTs = now;
        renderCreatures(now, dt);
        requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    // ============================================================
    // Spawn a creature element
    // ============================================================
    function addCreature(data, animateIn = false) {
        if (creatures.has(data.id)) return;
        const el = document.createElement('div');
        el.className = 'creature';
        el.dataset.id = data.id;

        const baseSize = data.species === 'tortuga' ? 190 : 150;
        const sz = baseSize * (0.85 + Math.random() * 0.4);
        el.style.width = `${sz}px`;
        el.style.height = `${sz * 0.75}px`;

        const img = document.createElement('img');
        img.src = data.url;
        img.alt = data.species;
        img.loading = 'lazy';
        el.appendChild(img);

        if (animateIn) el.classList.add('spawning');

        el.addEventListener('click', () => openInspector(data));

        layer.appendChild(el);
        const sim = createSim(innerWidth, innerHeight);
        creatures.set(data.id, { data, el, sim });

        setTimeout(() => el.classList.remove('spawning'), 1000);
        updateStats();
    }

    function removeCreature(id) {
        const c = creatures.get(id);
        if (!c) return;
        c.el.style.transition = 'opacity 0.4s, transform 0.4s';
        c.el.style.opacity = '0';
        c.el.style.pointerEvents = 'none';
        setTimeout(() => c.el.remove(), 450);
        creatures.delete(id);
        updateStats();
    }

    function clearAllCreatures() {
        for (const id of [...creatures.keys()]) removeCreature(id);
    }

    function updateStats() {
        statCount.textContent = creatures.size;
        const set = new Set();
        for (const c of creatures.values()) set.add(c.data.species);
        statSpecies.textContent = set.size;
        emptyReef.classList.toggle('hidden', creatures.size > 0);
    }

    // ============================================================
    // Inspector
    // ============================================================
    let currentInspectId = null;

    function openInspector(data) {
        currentInspectId = data.id;
        inspectorImg.src = data.url;
        inspectorSp.textContent = (data.species || '').replace(/^./, ch => ch.toUpperCase());
        const date = new Date(data.createdAt);
        const dateStr = date.toLocaleString('es-ES');
        inspectorMeta.textContent = `ID: ${data.id.slice(0, 8)} · ${dateStr}`;
        inspector.classList.add('show');
    }

    function closeInspector() {
        inspector.classList.remove('show');
        currentInspectId = null;
    }

    $('#inspectorClose').addEventListener('click', closeInspector);
    inspector.addEventListener('click', (e) => { if (e.target === inspector) closeInspector(); });

    $('#inspectorDelete').addEventListener('click', async () => {
        if (!currentInspectId) return;
        const id = currentInspectId;
        try {
            await fetch(`/api/creatures/${id}`, { method: 'DELETE' });
            // la SSE hará el resto, pero también removemos local por si acaso
            removeCreature(id);
            closeInspector();
        } catch {
            console.error('Delete failed');
        }
    });

    // ============================================================
    // Flyin indicator
    // ============================================================
    function showFlyin(msg = 'Nueva criatura') {
        flyin.innerHTML = `<span>🌟</span><span>${msg}</span>`;
        flyin.classList.add('show');
        setTimeout(() => flyin.classList.remove('show'), 2200);
    }

    // ============================================================
    // Initial load + SSE
    // ============================================================
    async function loadInitial() {
        try {
            const res = await fetch('/api/creatures');
            const data = await res.json();
            for (const c of data.creatures) addCreature(c, false);
            setConnected(true);
        } catch {
            setConnected(false);
        }
    }

    function setConnected(ok) {
        statusLine.classList.toggle('connected', ok);
        statusMsg.textContent = ok ? 'Conectado en tiempo real' : 'Sin conexión · reintentando…';
    }

    function connectSSE() {
        const es = new EventSource('/api/events');
        es.addEventListener('hello', () => setConnected(true));
        es.addEventListener('creature:new', (e) => {
            try {
                const c = JSON.parse(e.data);
                addCreature(c, true);
                showFlyin(`${c.species === 'tortuga' ? '🐢' : '🐟'} nueva criatura`);
            } catch {}
        });
        es.addEventListener('creature:removed', (e) => {
            try {
                const { id } = JSON.parse(e.data);
                removeCreature(id);
            } catch {}
        });
        es.addEventListener('creature:cleared', () => {
            clearAllCreatures();
        });
        es.onerror = () => {
            setConnected(false);
            es.close();
            setTimeout(connectSSE, 2500);
        };
    }

    btnClearReef.addEventListener('click', async () => {
        if (!confirm('¿Vaciar el arrecife? Eliminará todas las criaturas.')) return;
        try {
            await fetch('/api/creatures', { method: 'DELETE' });
        } catch {
            alert('Error al limpiar');
        }
    });

    hudToggle.addEventListener('click', () => {
        hud.classList.toggle('minimized');
        hudToggle.textContent = hud.classList.contains('minimized') ? '+' : '—';
    });

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeInspector();
    });

    // Boot
    loadInitial().then(connectSSE);
})();
