# Badi Visitor Intelligence

A small Node.js app that tracks and visualizes how busy public swimming pools ("Badis") in the Zürich area are over time. It polls a public occupancy feed, stores the readings in PostgreSQL, and serves a web dashboard with a seven-day forecast heatmap and a live "today vs. forecast" chart.

## How it works

The project has three parts that share a single PostgreSQL database:

### 1. Data logger — [badi.js](badi.js)
A long-running collector. Once a minute it:
- Opens a WebSocket to the public feed `wss://badi-public.crowdmonitor.ch:9591/api` and sends `all`.
- Receives a JSON array of all locations with their current occupancy.
- Upserts each location into the `pool` table and appends a timestamped reading to the `occup` table (within a transaction).

On startup it ensures the schema exists, retrying with backoff (`DB_RETRY_ATTEMPTS`/`DB_RETRY_DELAY_MS`) until the database is reachable.

### 2. Web server — [server.js](server.js)
An Express app serving the dashboard and three JSON endpoints:

| Endpoint | Purpose |
|----------|---------|
| `GET /api/badis` | Pool list (`uid`, `name`). |
| `GET /api/data/:badi` | Dated forecasts for today and the following six days, at 15-minute intervals from 06:00 to 22:45 Zurich time. |
| `GET /api/week/:badi?start=YYYY-MM-DD` | Monday–Sunday week containing `start` (default: this week), up to 4 weeks ahead. Each 15-minute slot has `actual` (recorded, up to now) and, from today on, the forecast `value`. |
| `GET /api/today/:badi` | Today's observed counts, forecast, and last observation timestamp. |

[forecast.js](forecast.js) uses each pool's previous four matching weekdays within
56 days. Observations are averaged into daily 15-minute slots first (at least five
readings), so days with more polls do not get extra weight. Recent days receive
more weight, with a 28-day half-life. For Zurich indoor pools (`SSD-*`, name contains
`Hallenbad`), examples with the same calendar status receive twice the weight:
regular days, school holidays, and public/bank holidays are separate categories.
This is a modest weighting of recent history, not a fitted causal holiday effect.
Fewer than two matching examples are marked as limited history. Missing slots
remain null; observed zeros remain zero. Negative sensor values are excluded.

[calendar.js](calendar.js) uses the [Zurich school calendar](https://www.stadt-zuerich.ch/schulferien)
and [cantonal holiday dates](https://www.zh.ch/de/wirtschaft-arbeit/arbeitsbedingungen/arbeitsssicherheit-gesundheitsschutz/arbeits-ruhezeiten/feiertage.html).
School classification covers 2026–2027 and must be extended for later years;
unknown years fall back to recent weekday patterns. Berchtoldstag is included as
a bank holiday. Knabenschiessen and Sechseläuten do not receive public-holiday
status. Individual school training days, special closures and changing reservation
plans are not modeled. School-holiday ranges include the intervening weekends.

Forecasts use completed days only. Each selected pool gets a bounded indexed
history query, cached for one hour; concurrent requests share the same work.
The cache refreshes at Zurich midnight. The server starts without scanning history
for all pools. Today's observations are fetched separately using the `(uid,time)`
index. The forecast target is the whole-bath count, with no changing-room deduction,
weather adjustment or live trend extrapolation. Outdoor pools get the recent weekday
baseline only. Forecasts do not establish whether a facility is open.

The server starts as HTTPS when `SSL_KEY` and `SSL_CERT` exist, otherwise HTTP.

### 3. Frontend — [public/index.html](public/index.html) + [public/script.js](public/script.js)
A vanilla-JS dashboard with a shareable pool selection, a dated seven-day forecast
heatmap and today's observations alongside the forecast. Missing forecasts appear
as gaps, and live readings older than 15 minutes are flagged. The page refreshes
every five minutes.

### Validation
Run `npm test` for calendar, DST, past-only training, missing-data, holiday-weighting
and cache tests. `scripts/backtest.js` accepts a JSON array of `{bucket, value}`
where `bucket` is the Unix timestamp divided by 900 and `value` is the observed
15-minute mean. Run `node scripts/backtest.js observations.json 2026-10-01`.
It compares past-only predictions with a recent baseline without calendar weights
and an expanding same-weekday mean, reporting absolute visitor errors separately
for school holidays and term dates.

An exploratory City check used August–13 November 2026 observations and evaluated
572 hourly sampled slots (08:00–20:00) from 1 October onward. Mean absolute errors
were 24.6 visitors with calendar weighting, 26.2 for the recent baseline and 38.6
for the expanding mean starting in August. Holiday-only errors were 21.8, 22.6
and 22.4 respectively. This sample informed model selection; it is not an independent
accuracy guarantee, and August closure periods affect the expanding baseline.

A separate experiment, `node scripts/backtest-nowcast.js observations.json`, tests
same-day correction on complete 15-minute data (`uid` is also required in each row).
It adds half the mean residual from the preceding four completed buckets, halving
that adjustment each hour of lead and clipping predicted counts at zero. It never
uses the target bucket or later observations in the correction. It reports October
and 1–13 November separately; parameters are fixed, not fitted to either period.
On November City data, MAE changed from 16.7 to 11.2 for the next 15 minutes,
17.1 to 15.3 for the 15-minute interval starting an hour later, and 17.1 to 16.2
for the interval starting two hours later. All five reporting indoor pools improved
at all three horizons in both months. These samples use every quarter-hour, so they
differ from the hourly sampled check above. The correction is an experiment only;
the application still serves the calendar-weighted recent baseline.

### Database schema
Created automatically by any of the scripts (`ensureSchema`):
- **`pool`** — `uid TEXT PRIMARY KEY`, `name TEXT`. One row per location.
- **`occup`** — `uid`, `time TIMESTAMPTZ`, `maxspace`, `freespace`, `currentfill`, indexed on `(uid, time)`. One row per location per reading.

### Other files
- [load_csv_to_db.js](load_csv_to_db.js) — one-off importer for backfilling history from a CSV export (columns like `Name (uid)`, plus a `Timestamp` column). Batches inserts (`BATCH_SIZE`, default 2000).
- [weekly.sql](weekly.sql) — ad-hoc analysis queries used during development.

## Requirements
- Node.js (18+ recommended, for native `fetch`/modern syntax)
- A reachable PostgreSQL database

## Configuration
All configuration is via environment variables — nothing is hardcoded:

| Variable | Used by | Default | Description |
|----------|---------|---------|-------------|
| `DATABASE_URL` | all | — | PostgreSQL connection string (**required**). |
| `PGSSL` | all | off | Set to `true` to enable SSL (with `rejectUnauthorized: false`). |
| `DB_RETRY_ATTEMPTS` | badi.js, server.js | `5` | Schema init retry count. |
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
The app runs as a Docker image, built and pushed by [.github/workflows/deploy.yml](.github/workflows/deploy.yml) on every push to `main`:
- Builds a multi-arch (`linux/amd64`, `linux/arm64`) image via `docker buildx` and pushes it to `ghcr.io/buessow/badi` (tagged `latest` and by commit SHA).
- SSHes into the deployment host and runs `docker compose pull && docker compose up -d` to roll out the new image.

The actual `docker-compose.yml` (env vars, port mapping, the `badi-web` and `badi-logger` services) lives in the [outabout-infra](https://github.com/buessow/outabout-infra) repo alongside the reverse proxy config, not in this repo — this repo only owns the application image.

To build and run the image locally:
```bash
docker build -t badi .
docker run -p 8081:8081 --env-file .env badi                      # web server
docker run --env-file .env badi node badi.js                      # data logger
```

> Note: `.env` and `*.csv` are gitignored and must be provided wherever the container runs (`DATABASE_URL` at minimum).
