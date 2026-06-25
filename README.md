# Badi Visitor Intelligence

A small Node.js app that tracks and visualizes how busy public swimming pools ("Badis") in the Zürich area are over time. It polls a public occupancy feed, stores the readings in PostgreSQL, and serves a web dashboard with weekly average heatmaps and a live "today vs. typical day" chart.

## How it works

The project has three parts that share a single PostgreSQL database:

### 1. Data logger — [badi.js](badi.js)
A long-running collector. Once a minute it:
- Opens a WebSocket to the public feed `wss://badi-public.crowdmonitor.ch:9591/api` and sends `all`.
- Receives a JSON array of all locations with their current occupancy.
- Upserts each location into the `pool` table and appends a timestamped reading to the `occup` table (within a transaction).

On startup it ensures the schema exists, retrying with backoff (`DB_RETRY_ATTEMPTS`/`DB_RETRY_DELAY_MS`) until the database is reachable.

### 2. Web server — [server.js](server.js)
An Express app that serves the static dashboard from [public/](public/) and exposes three JSON endpoints:

| Endpoint | Purpose |
|----------|---------|
| `GET /api/badis` | List of all pools (`uid`, `name`), sorted by name. |
| `GET /api/data/:badi` | Weekday × hour matrix of **average** occupancy (the heatmap). Served from an in-memory cache. |
| `GET /api/today/:badi` | Today's readings in 15-minute buckets (06:00–23:00) alongside the historical average for the same weekday/time. |

Key details:
- All time bucketing is done in the **`Europe/Zurich`** timezone.
- The weekly-average heatmap is precomputed once at startup into an in-memory cache (`buildAverageCache`). Until it's ready, `/api/data/:badi` returns HTTP 503.
- The server starts as **HTTPS** if `SSL_KEY` and `SSL_CERT` point to existing files, otherwise plain **HTTP**.

### 3. Frontend — [public/index.html](public/index.html) + [public/script.js](public/script.js)
A dependency-free vanilla-JS dashboard:
- A dropdown to pick a Badi (the selection is reflected in the URL via `?badi=<uid>` so views are shareable/bookmarkable).
- An **Average Occupancy** heatmap (Monday–Sunday × 06:00–22:00), colored on a white→blue scale.
- A **Today** bar chart of 15-minute buckets, with the typical weekday average drawn as a smoothed area curve behind the bars, and the latest value shown in the title.
- The page auto-refreshes every 5 minutes.

### Database schema
Created automatically by any of the scripts (`ensureSchema`):
- **`pool`** — `uid TEXT PRIMARY KEY`, `name TEXT`. One row per location.
- **`occup`** — `uid`, `time TIMESTAMPTZ`, `maxspace`, `freespace`, `currentfill`, indexed on `(uid, time)`. One row per location per reading.

### Other files
- [load_csv_to_db.js](load_csv_to_db.js) — one-off importer for backfilling history from a CSV export (columns like `Name (uid)`, plus a `Timestamp` column). Batches inserts (`BATCH_SIZE`, default 2000).
- [weekly.sql](weekly.sql) — ad-hoc analysis queries used during development.
- [deploy_scp.sh](deploy_scp.sh) — copies the app files to the deployment host via `scp`.
- [systemd/](systemd/) — unit files to run the web server as a service and restart it daily.

## Requirements
- Node.js (18+ recommended, for native `fetch`/modern syntax)
- A reachable PostgreSQL database

## Configuration
All configuration is via environment variables — nothing is hardcoded:

| Variable | Used by | Default | Description |
|----------|---------|---------|-------------|
| `DATABASE_URL` | all | — | PostgreSQL connection string (**required**). |
| `PGSSL` | all | off | Set to `true` to enable SSL (with `rejectUnauthorized: false`). |
| `DB_RETRY_ATTEMPTS` | badi.js, server.js | `5` | Schema/cache init retry count. |
| `DB_RETRY_DELAY_MS` | badi.js, server.js | `2000` | Delay between retries. |
| `PORT` | server.js | `8080` | Web server port. |
| `HOST` / `HOSTNAME` | server.js | `0.0.0.0` | Bind address. |
| `SSL_KEY`, `SSL_CERT` | server.js | — | Paths to TLS key/cert; if both exist, server runs HTTPS. |
| `CSV_FILE` | load_csv_to_db.js | `badi_stream.csv` | CSV path to import. |
| `BATCH_SIZE` | load_csv_to_db.js | `2000` | Rows per insert batch. |

## Running locally

```bash
# 1. Install dependencies
npm install

# 2. Point at your database
export DATABASE_URL="postgres://user:pass@localhost:5432/badi"

# 3. Start the web server (creates tables on first run)
node server.js
# -> Server running at http://0.0.0.0:8080

# 4. In a second terminal, start the data logger to collect live readings
node badi.js
# -> polls the feed every 60 seconds
```

Then open <http://localhost:8080>. Note that the dashboard only has data once the logger ([badi.js](badi.js)) has been running for a while, or after backfilling with the CSV importer.

### Backfilling from a CSV export

```bash
export DATABASE_URL="postgres://user:pass@localhost:5432/badi"
export CSV_FILE=badi_stream.csv
node load_csv_to_db.js
```

## Deployment
The app is intended to run on a server under systemd:
- [systemd/badi-web.service](systemd/badi-web.service) runs the web server (reads env from `/etc/badi/badi.env`, runs `run.sh`).
- [systemd/badi-web-restart.service](systemd/badi-web-restart.service) + [systemd/badi-web-restart.timer](systemd/badi-web-restart.timer) restart it daily at 00:05.

Use [deploy_scp.sh](deploy_scp.sh) to upload the files, then enable the units with `systemctl`.

> Note: `.env`, `run.sh`, and `*.csv` are gitignored and must be provided on the server. `run.sh` is expected to export the environment and launch the app (e.g. both `badi.js` and `server.js`).
