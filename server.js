const express = require('express');
const fs = require('fs');
const https = require('https');
const http = require('http');
const { Pool } = require('pg');

const app = express();
const port = process.env.PORT || 8080;
const host = process.env.HOST || process.env.HOSTNAME || '0.0.0.0';
const readOnly = process.env.READ_ONLY === 'true';

app.use(express.static('public'));

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    options: readOnly ? '-c default_transaction_read_only=on' : undefined,
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
});
const dbRetryAttempts = Number(process.env.DB_RETRY_ATTEMPTS) || 5;
const dbRetryDelayMs = Number(process.env.DB_RETRY_DELAY_MS) || 2000;

const { createForecastService } = require('./forecast');
const forecasts = createForecastService(pool);
pool.on('error', error => console.error('Idle database connection:', error.message));

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

const INSUFFICIENT_PRIVILEGE = '42501';

async function withRetry(action, label, attempts, delayMs) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await action();
        } catch (error) {
            lastError = error;
            console.error(`${label} failed (attempt ${attempt}/${attempts}): ${error.message}`);
            if (error.code === INSUFFICIENT_PRIVILEGE) {
                break;
            }
            if (attempt < attempts) {
                await sleep(delayMs);
            }
        }
    }
    throw lastError;
}

async function ensureSchema() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS pool (
            uid TEXT PRIMARY KEY,
            name TEXT NOT NULL
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS occup (
            uid TEXT NOT NULL REFERENCES pool(uid),
            time TIMESTAMPTZ NOT NULL,
            maxspace INTEGER,
            freespace INTEGER,
            currentfill INTEGER
        );
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS occup_uid_time_idx
        ON occup (uid, time);
    `);
}

function parseUid(param) {
    if (!param) return null;
    const match = param.match(/\(([^)]+)\)\s*$/);
    return match ? match[1] : param;
}

// Endpoint to get list of badis
app.get('/api/badis', async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT uid, name FROM pool ORDER BY name');
        res.json(rows);
    } catch (error) {
        console.error('DB error:', error.message);
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/api/data/:badi', async (req, res) => {
    try {
        res.json(await forecasts.get(parseUid(req.params.badi)));
    } catch (error) {
        console.error('Forecast error:', error.message);
        res.status(error.status || 503).json({ error: 'Forecast unavailable' });
    }
});

app.get('/api/week/:badi', async (req, res) => {
    const start = req.query.start;
    if (start !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start)))) {
        return res.status(400).json({ error: 'start must be a date (YYYY-MM-DD)' });
    }
    try {
        res.json(await forecasts.getWeek(parseUid(req.params.badi), start));
    } catch (error) {
        console.error('Week error:', error.message);
        res.status(error.status || 503).json({ error: error.status === 400 ? error.message : 'Forecast unavailable' });
    }
});

app.get('/api/today/:badi', async (req, res) => {
    try {
        const uid = parseUid(req.params.badi);
        const forecast = await forecasts.get(uid);
        const { rows } = await pool.query(`
            SELECT floor(extract(hour from time AT TIME ZONE 'Europe/Zurich') * 4
                + extract(minute from time AT TIME ZONE 'Europe/Zurich') / 15)::int AS slot,
                avg(currentfill)::float AS value, max(time) AS last_seen
            FROM occup WHERE uid = $1
              AND time >= ($2::date::timestamp AT TIME ZONE 'Europe/Zurich')
              AND time < (($2::date + 1)::timestamp AT TIME ZONE 'Europe/Zurich')
              AND currentfill >= 0
            GROUP BY 1`, [uid, forecast.days[0].date]);
        const actual = new Map(rows.map(row => [row.slot, row.value]));
        res.json({
            today: forecast.days[0].slots.map(row => ({ time: row.time, avg: actual.get(row.slot) ?? null })),
            forecast: forecast.days[0].slots.map(row => ({ time: row.time, avg: row.value, lower: row.lower, upper: row.upper, intervalSamples: row.intervalSamples })),
            lastSeen: rows.reduce((latest, row) => !latest || row.last_seen > latest ? row.last_seen : latest, null)
        });
    } catch (error) {
        console.error('Forecast error:', error.message);
        res.status(error.status || 503).json({ error: 'Forecast unavailable' });
    }
});

async function startServer() {
    try {
        await withRetry(readOnly ? () => pool.query('SELECT 1') : ensureSchema, 'DB init', dbRetryAttempts, dbRetryDelayMs);

        let server;
        const sslKey = process.env.SSL_KEY;
        const sslCert = process.env.SSL_CERT;

        if (sslKey && sslCert && fs.existsSync(sslKey) && fs.existsSync(sslCert)) {
            const options = {
                key: fs.readFileSync(sslKey),
                cert: fs.readFileSync(sslCert)
            };
            server = https.createServer(options, app);
            console.log('Starting HTTPS server...');
        } else {
            server = http.createServer(app);
            console.log('Starting HTTP server...');
        }

        server.listen(port, host, () => {
            const protocol = (server instanceof https.Server) ? 'https' : 'http';
            console.log(`Server running at ${protocol}://${host}:${port}`);
        });
    } catch (error) {
        console.error('Failed to start server:', error.message);
        if (error.code === INSUFFICIENT_PRIVILEGE && !readOnly) {
            console.error('The database user cannot create or modify the schema. '
                + 'If this is a read-only user, set READ_ONLY=true to skip schema setup and run without writes.');
        }
        process.exit(1);
    }
}

startServer();
