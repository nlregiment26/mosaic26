const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { v4: uuidv4 } = require('uuid');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// ── In-memory store (persists for process lifetime on Railway)
// For permanent persistence across deploys, swap with a DB (see README)
let photos = []; // { id, name, timestamp, status, dataUrl }

// ── Middleware
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── WebSocket broadcast
function broadcast(event, data) {
  const msg = JSON.stringify({ event, data });
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) client.send(msg);
  });
}

wss.on('connection', ws => {
  // Send current state to new connection
  ws.send(JSON.stringify({ event: 'init', data: photos }));
});

// ── API routes ────────────────────────────────────────────────────────────────

// Upload a photo (fan-facing)
app.post('/api/photos', express.json({ limit: '15mb' }), async (req, res) => {
  try {
    const { name, dataUrl } = req.body;
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Invalid image data' });
    }

    // Compress image via sharp to keep memory footprint small
    const base64Data = dataUrl.split(',')[1];
    const buffer = Buffer.from(base64Data, 'base64');
    const compressed = await sharp(buffer)
      .resize({ width: 800, height: 1000, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer();
    const compressedDataUrl = `data:image/jpeg;base64,${compressed.toString('base64')}`;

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

// Get all photos (director)
app.get('/api/photos', (req, res) => {
  res.json(photos);
});

// Get approved photos only (mosaic display)
app.get('/api/photos/approved', (req, res) => {
  res.json(photos.filter(p => p.status === 'approved'));
});

// Update photo status (director)
app.patch('/api/photos/:id', (req, res) => {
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

// Delete a photo (director)
app.delete('/api/photos/:id', (req, res) => {
  const idx = photos.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  photos.splice(idx, 1);
  broadcast('photo_deleted', { id: req.params.id });
  res.json({ success: true });
});

// Clear all photos (director)
app.delete('/api/photos', (req, res) => {
  photos = [];
  broadcast('all_cleared', {});
  res.json({ success: true });
});

// Approve all pending (director)
app.post('/api/photos/approve-all', (req, res) => {
  let count = 0;
  photos.forEach(p => {
    if (p.status === 'pending') { p.status = 'approved'; count++; }
  });
  broadcast('all_approved', { count });
  res.json({ success: true, count });
});

// Health check for Railway
app.get('/health', (req, res) => res.json({ ok: true, photos: photos.length }));

// ── Serve pages
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'upload.html')));
app.get('/director', (req, res) => res.sendFile(path.join(__dirname, 'public', 'director.html')));
app.get('/mosaic', (req, res) => res.sendFile(path.join(__dirname, 'public', 'mosaic.html')));

// ── Start
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Regiment Mosaic running on port ${PORT}`);
  console.log(`  Upload:   http://localhost:${PORT}/`);
  console.log(`  Director: http://localhost:${PORT}/director`);
  console.log(`  Mosaic:   http://localhost:${PORT}/mosaic`);
});
