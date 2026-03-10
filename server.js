const express = require('express');
const sharp = require('sharp');
const { v4: uuidv4 } = require('uuid');
const http = require('http');
const WebSocket = require('ws');
const cookieParser = require('cookie-parser');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// ── Config ────────────────────────────────────────────────────────────────────
// Set DIRECTOR_PASSWORD in Railway environment variables.
// Falls back to 'regiment' for local dev — change before going live!
const DIRECTOR_PASSWORD = process.env.DIRECTOR_PASSWORD || 'regiment';

// Sessions: token → expiry timestamp (24h)
const sessions = new Map();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function isValidSession(token) {
  if (!token || !sessions.has(token)) return false;
  const expiry = sessions.get(token);
  if (Date.now() > expiry) { sessions.delete(token); return false; }
  return true;
}

// ── In-memory photo store ─────────────────────────────────────────────────────
let photos = [];

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '20mb' }));
app.use(cookieParser());

function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies.director_session;
  if (isValidSession(token)) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

// ── Static assets ─────────────────────────────────────────────────────────────
app.use('/regiment.otf', express.static(path.join(__dirname, 'public', 'regiment.otf')));
app.use('/logo.svg',     express.static(path.join(__dirname, 'public', 'logo.svg')));

// ── Auth routes ───────────────────────────────────────────────────────────────

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body;
  if (password === DIRECTOR_PASSWORD) {
    const token = createSession();
    res.cookie('director_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: SESSION_TTL_MS
    });
    return res.json({ success: true });
  }
  setTimeout(() => res.status(401).json({ error: 'Incorrect password' }), 500);
});

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies && req.cookies.director_session;
  if (token) sessions.delete(token);
  res.clearCookie('director_session');
  res.json({ success: true });
});

app.get('/api/auth/status', (req, res) => {
  const token = req.cookies && req.cookies.director_session;
  res.json({ authenticated: isValidSession(token) });
});

// ── Public API routes ─────────────────────────────────────────────────────────

app.post('/api/photos', async (req, res) => {
  try {
    const { name, dataUrl } = req.body;
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Invalid image data' });
    }
    const base64Data = dataUrl.split(',')[1];
    const buffer = Buffer.from(base64Data, 'base64');
    const compressed = await sharp(buffer)
      .rotate()  // auto-rotate based on EXIF orientation, then strip EXIF
      .resize({ width: 800, height: 1000, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer();
    const compressedDataUrl = 'data:image/jpeg;base64,' + compressed.toString('base64');
    const photo = {
      id: uuidv4(),
      name: (name || 'Anonymous Fan').slice(0, 60),
      timestamp: new Date().toISOString(),
      status: 'pending',
      dataUrl: compressedDataUrl
    };
    photos.push(photo);
    broadcast('new_photo', photo);
    res.json({ success: true, id: photo.id });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

app.get('/api/photos/approved', (req, res) => {
  res.json(photos.filter(p => p.status === 'approved'));
});

// ── Protected director API routes ─────────────────────────────────────────────

app.get('/api/photos', requireAuth, (req, res) => {
  res.json(photos);
});

app.patch('/api/photos/:id', requireAuth, (req, res) => {
  const photo = photos.find(p => p.id === req.params.id);
  if (!photo) return res.status(404).json({ error: 'Not found' });
  const { status } = req.body;
  if (!['pending', 'approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  photo.status = status;
  broadcast('photo_updated', { id: photo.id, status });
  res.json({ success: true });
});

app.delete('/api/photos/:id', requireAuth, (req, res) => {
  const idx = photos.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  photos.splice(idx, 1);
  broadcast('photo_deleted', { id: req.params.id });
  res.json({ success: true });
});

app.delete('/api/photos', requireAuth, (req, res) => {
  photos = [];
  broadcast('all_cleared', {});
  res.json({ success: true });
});

app.post('/api/photos/approve-all', requireAuth, (req, res) => {
  let count = 0;
  photos.forEach(p => { if (p.status === 'pending') { p.status = 'approved'; count++; } });
  broadcast('all_approved', { count });
  res.json({ success: true, count });
});

// ── WebSocket ─────────────────────────────────────────────────────────────────
function broadcast(event, data) {
  const msg = JSON.stringify({ event, data });
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) client.send(msg);
  });
}

wss.on('connection', ws => {
  ws.send(JSON.stringify({ event: 'init', data: photos }));
});

// ── Pages ─────────────────────────────────────────────────────────────────────
app.get('/health',   (req, res) => res.json({ ok: true, photos: photos.length }));
app.get('/',         (req, res) => res.sendFile(path.join(__dirname, 'public', 'upload.html')));
app.get('/mosaic',   (req, res) => res.sendFile(path.join(__dirname, 'public', 'mosaic.html')));
app.get('/director', (req, res) => res.sendFile(path.join(__dirname, 'public', 'director.html')));

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Regiment Mosaic running on port ' + PORT);
  if (!process.env.DIRECTOR_PASSWORD) {
    console.warn('WARNING: DIRECTOR_PASSWORD not set — using default "regiment". Set this in Railway!');
  }
});
