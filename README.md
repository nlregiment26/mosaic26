# Newfoundland Regiment Fan Mosaic

A real-time fan photo mosaic system for live events and jumbotrons.

## Pages

| URL | Purpose |
|-----|---------|
| `/` | Fan upload page (share QR code to this) |
| `/director` | Staff moderation panel |
| `/mosaic` | Jumbotron/videoboard display |

---

## Deploy to Railway

### Option A — GitHub (recommended)

1. Push this folder to a GitHub repo
2. Go to [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo**
3. Select your repo — Railway auto-detects Node.js and deploys
4. Go to **Settings → Networking → Generate Domain** to get your public URL
5. Done ✅

### Option B — Railway CLI

```bash
npm install -g @railway/cli
railway login
railway init
railway up
railway domain
```

---

## How It Works

- **Upload page** (`/`) — Fans scan QR code, take or upload a photo, enter optional name
- **Director panel** (`/director`) — Staff see incoming photos in real-time, approve or reject
- **Mosaic display** (`/mosaic`) — Shows 4×2 grid of approved photos on the jumbotron, cycles through all approved photos, QR code in sidebar

All three pages stay in sync via **WebSockets** — no page refresh needed.

---

## ⚠️ Important: Photos are stored in memory

Photos are stored in the Node.js process memory. They will be lost if the server restarts or redeploys.

**For persistent storage across restarts**, add a database. Railway makes this easy:

### Add a PostgreSQL database on Railway

1. In your Railway project, click **+ New** → **Database** → **PostgreSQL**
2. Railway automatically sets `DATABASE_URL` in your environment
3. Install the pg driver: `npm install pg`
4. Replace the in-memory `photos` array in `server.js` with DB queries (see example below)

```js
// Example DB setup in server.js
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Create table (run once)
await pool.query(`
  CREATE TABLE IF NOT EXISTS photos (
    id UUID PRIMARY KEY,
    name TEXT,
    timestamp TIMESTAMPTZ,
    status TEXT DEFAULT 'pending',
    data_url TEXT
  )
`);
```

---

## Local Development

```bash
npm install
npm run dev    # uses nodemon for auto-reload
```

Open `http://localhost:3000`

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Server port (Railway sets this automatically) |
| `DIRECTOR_PASSWORD` | `regiment` | Password for the director panel login |

### Setting the Director Password on Railway

1. Open your Railway project → **Variables** tab
2. Click **New Variable**
3. Set `DIRECTOR_PASSWORD` to your chosen password
4. Railway will automatically redeploy with the new password

> ⚠️ The default password is `regiment`. Always set `DIRECTOR_PASSWORD` before going live at an event.

---

## Tech Stack

- **Node.js + Express** — HTTP server
- **ws** — WebSocket server for real-time updates
- **sharp** — Server-side image compression (reduces upload size ~70%)
- **uuid** — Unique photo IDs
