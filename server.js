const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

app.use('/uploads', express.static(UPLOADS_DIR));
app.use(express.static(path.join(__dirname, 'public')));

// Servir SVGs y QR originales desde la raíz por conveniencia
app.use('/raw', express.static(__dirname, {
    index: false,
    extensions: ['svg', 'png']
}));

// ============================================================
// Data store (memoria + persistencia JSON simple)
// ============================================================
const DATA_FILE = path.join(__dirname, 'creatures.json');
let creatures = [];
try {
    if (fs.existsSync(DATA_FILE)) {
        creatures = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        creatures = creatures.filter(c =>
            fs.existsSync(path.join(UPLOADS_DIR, path.basename(c.filename)))
        );
    }
} catch (e) {
    console.warn('No se pudo leer creatures.json:', e.message);
    creatures = [];
}

function persist() {
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(creatures, null, 2)); }
    catch (e) { console.error('Persist fail:', e.message); }
}

// ============================================================
// Server-Sent Events para notificar al Arrecife en tiempo real
// ============================================================
const sseClients = new Set();

app.get('/api/events', (req, res) => {
    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, count: creatures.length })}\n\n`);

    const client = { res };
    sseClients.add(client);

    const keepAlive = setInterval(() => {
        try { res.write(': keepalive\n\n'); } catch {}
    }, 25000);

    req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(client);
    });
});

function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
        try { client.res.write(payload); } catch {}
    }
}

// ============================================================
// Multer para captura de PNG
// ============================================================
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOADS_DIR),
    filename: (req, file, cb) => {
        const id = uuidv4();
        const species = (req.body.species || 'creature').replace(/[^a-z0-9]/gi, '');
        cb(null, `${species}_${id}.png`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'image/png') cb(null, true);
        else cb(new Error('Solo se aceptan PNG'));
    }
});

// ============================================================
// Rutas API
// ============================================================
app.get('/api/health', (req, res) => res.json({ ok: true, count: creatures.length }));

app.post('/api/capture',
    (req, res, next) => upload.single('image')(req, res, (err) => {
        if (err) {
            console.error('[capture] multer error:', err.message);
            return res.status(400).json({ error: err.message });
        }
        next();
    }),
    (req, res) => {
        if (!req.file) return res.status(400).json({ error: 'No file received' });

        const species = req.body.species === 'tortuga' ? 'tortuga' : 'pez';
        const creature = {
            id: req.file.filename.replace('.png', '').split('_').pop(),
            species,
            filename: req.file.filename,
            url: `/uploads/${req.file.filename}`,
            width: parseInt(req.body.width) || 0,
            height: parseInt(req.body.height) || 0,
            createdAt: new Date().toISOString()
        };
        creatures.push(creature);
        persist();
        broadcast('creature:new', creature);
        res.json({ ok: true, creature });
    }
);

// Error handler catch-all
app.use((err, req, res, next) => {
    console.error('[error]', err.message);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: err.message || 'Internal error' });
});

app.get('/api/creatures', (req, res) => {
    res.json({ creatures });
});

app.delete('/api/creatures/:id', (req, res) => {
    const idx = creatures.findIndex(c => c.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Not found' });
    const removed = creatures.splice(idx, 1)[0];
    try { fs.unlinkSync(path.join(UPLOADS_DIR, removed.filename)); } catch {}
    persist();
    broadcast('creature:removed', { id: removed.id });
    res.json({ ok: true, removed });
});

app.delete('/api/creatures', (req, res) => {
    const removed = creatures.splice(0, creatures.length);
    for (const c of removed) {
        try { fs.unlinkSync(path.join(UPLOADS_DIR, c.filename)); } catch {}
    }
    persist();
    broadcast('creature:cleared', {});
    res.json({ ok: true, count: removed.length });
});

// ============================================================
// Rutas de páginas
// ============================================================
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/reef', (req, res) => res.sendFile(path.join(__dirname, 'public', 'reef.html')));
app.get('/qr', (req, res) => res.sendFile(path.join(__dirname, 'public', 'qr.html')));

// ============================================================
// Boot
// ============================================================
function getLanIPs() {
    const ifs = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(ifs)) {
        for (const iface of ifs[name]) {
            if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
        }
    }
    return ips;
}

app.listen(PORT, '0.0.0.0', () => {
    const ips = getLanIPs();
    console.log('\n  ╭──────────────────────────────────────────────╮');
    console.log('  │   ARRECIFE · Scanner AR Dinámico             │');
    console.log('  ╰──────────────────────────────────────────────╯\n');
    console.log(`  Scanner :  http://localhost:${PORT}/`);
    console.log(`  Arrecife:  http://localhost:${PORT}/reef`);
    console.log(`  QR codes:  http://localhost:${PORT}/qr`);
    if (ips.length) {
        console.log('\n  Red local (mismo WiFi):');
        ips.forEach(ip => console.log(`    http://${ip}:${PORT}/`));
    }
    console.log('');
});
