const express = require('express');
const fs = require('fs');
const https = require('https');
const http = require('http');
const { Pool } = require('pg');

const app = express();
const port = process.env.PORT || 8080;
const host = process.env.HOSTNAME || process.env.HOST || '0.0.0.0';

app.use(express.static('public'));

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
});
const dbRetryAttempts = Number(process.env.DB_RETRY_ATTEMPTS) || 5;
const dbRetryDelayMs = Number(process.env.DB_RETRY_DELAY_MS) || 2000;

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const avgCache = new Map();
let avgCacheReady = false;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(action, label, attempts, delayMs) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await action();
        } catch (error) {
            lastError = error;
            console.error(`${label} failed (attempt ${attempt}/${attempts}): ${error.message}`);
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

function buildEmptyResult() {
    const result = {};
    for (let d = 0; d < weekdays.length; d++) {
        const dayName = weekdays[d];
        result[dayName] = {};
        for (let h = 0; h < 24; h++) {
            result[dayName][h] = 0;
        }
    }
    return result;
}

function parseUid(param) {
    if (!param) return null;
    const match = param.match(/\(([^)]+)\)\s*$/);
    return match ? match[1] : param;
}

async function buildAverageCache() {
    const { rows } = await pool.query(
        `
            WITH bounds AS (
                SELECT
                    (date_trunc('day', now() AT TIME ZONE 'Europe/Zurich') AT TIME ZONE 'Europe/Zurich') AS day_start_utc
            )
            SELECT
                uid,
                EXTRACT(DOW FROM time AT TIME ZONE 'Europe/Zurich') AS dow,
                EXTRACT(HOUR FROM time AT TIME ZONE 'Europe/Zurich') AS hour,
                AVG(currentfill) AS avg_fill
            FROM occup, bounds
            WHERE time < bounds.day_start_utc
              AND currentfill IS NOT NULL
            GROUP BY uid, dow, hour
        `
    );

    avgCache.clear();

    rows.forEach((row) => {
        const uid = row.uid;
        const weekdayIndex = Number(row.dow);
        const hour = Number(row.hour);
        const avg = row.avg_fill === null ? 0 : Number(row.avg_fill);

        if (!avgCache.has(uid)) {
            avgCache.set(uid, buildEmptyResult());
        }

        if (Number.isFinite(weekdayIndex) && Number.isFinite(hour)) {
            const dayName = weekdays[weekdayIndex];
            if (dayName && hour >= 0 && hour < 24) {
                const value = Number.isFinite(avg) ? parseFloat(avg.toFixed(1)) : 0;
                avgCache.get(uid)[dayName][hour] = value;
            }
        }
    });

    avgCacheReady = true;
    console.log(`Loaded averages for ${avgCache.size} pools.`);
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

// Endpoint to get average data for a specific badi
app.get('/api/data/:badi', async (req, res) => {
    const uid = parseUid(req.params.badi);
    if (!uid) {
        return res.status(400).json({ error: 'Invalid badi' });
    }

    if (!avgCacheReady) {
        return res.status(503).json({ error: 'Average cache is still building' });
    }

    const result = avgCache.get(uid) || buildEmptyResult();
    res.json(result);
});

app.get('/api/today/:badi', async (req, res) => {
    const uid = parseUid(req.params.badi);
    if (!uid) {
        return res.status(400).json({ error: 'Invalid badi' });
    }

    try {
        const { rows } = await pool.query(
            `
                WITH bounds AS (
                    SELECT
                        (date_trunc('day', now() AT TIME ZONE 'Europe/Zurich') AT TIME ZONE 'Europe/Zurich') AS day_start_utc,
                        ((date_trunc('day', now() AT TIME ZONE 'Europe/Zurich') + interval '1 day') AT TIME ZONE 'Europe/Zurich') AS day_end_utc,
                        EXTRACT(DOW FROM now() AT TIME ZONE 'Europe/Zurich') AS today_dow
                ),
                windowed AS (
                    SELECT
                        day_start_utc + interval '6 hours' AS window_start_utc,
                        day_start_utc + interval '23 hours' AS window_end_utc,
                        today_dow
                    FROM bounds
                ),
                slots AS (
                    SELECT generate_series(
                        window_start_utc,
                        window_end_utc - interval '15 minutes',
                        interval '15 minutes'
                    ) AS slot_time
                    FROM windowed
                ),
                actual AS (
                    SELECT
                        (
                            date_trunc('hour', time AT TIME ZONE 'Europe/Zurich')
                            + floor(extract(minute from time AT TIME ZONE 'Europe/Zurich') / 15) * interval '15 minutes'
                        ) AT TIME ZONE 'Europe/Zurich' AS slot_time,
                        AVG(currentfill) AS avg_fill
                    FROM occup, windowed
                    WHERE uid = $1
                      AND time >= windowed.window_start_utc
                      AND time < windowed.window_end_utc
                      AND currentfill IS NOT NULL
                    GROUP BY slot_time
                ),
                historical AS (
                    SELECT
                        EXTRACT(HOUR FROM time AT TIME ZONE 'Europe/Zurich') AS hour,
                        floor(extract(minute from time AT TIME ZONE 'Europe/Zurich') / 15) AS quarter,
                        AVG(currentfill) AS avg_fill
                    FROM occup, windowed
                    WHERE uid = $1
                      AND time < windowed.window_start_utc
                      AND EXTRACT(DOW FROM time AT TIME ZONE 'Europe/Zurich') = windowed.today_dow
                      AND currentfill IS NOT NULL
                    GROUP BY hour, quarter
                )
                SELECT
                    slots.slot_time,
                    actual.avg_fill AS actual_fill,
                    historical.avg_fill AS avg_fill
                FROM slots
                LEFT JOIN actual ON actual.slot_time = slots.slot_time
                LEFT JOIN LATERAL (
                    SELECT
                        EXTRACT(HOUR FROM slots.slot_time AT TIME ZONE 'Europe/Zurich') AS hour,
                        floor(extract(minute from slots.slot_time AT TIME ZONE 'Europe/Zurich') / 15) AS quarter
                ) slot_parts ON true
                LEFT JOIN historical
                  ON historical.hour = slot_parts.hour
                 AND historical.quarter = slot_parts.quarter
                ORDER BY slots.slot_time
            `,
            [uid]
        );

        const today = rows.map((row) => ({
            time: row.slot_time,
            avg: row.actual_fill === null ? null : parseFloat(Number(row.actual_fill).toFixed(1))
        }));

        const average = rows.map((row) => ({
            time: row.slot_time,
            avg: row.avg_fill === null ? null : parseFloat(Number(row.avg_fill).toFixed(1))
        }));

        res.json({ today, average });
    } catch (error) {
        console.error('DB error:', error.message);
        res.status(500).json({ error: 'Database error' });
    }
});

async function startServer() {
    try {
        await withRetry(ensureSchema, 'DB init', dbRetryAttempts, dbRetryDelayMs);
        await withRetry(buildAverageCache, 'Average cache', dbRetryAttempts, dbRetryDelayMs);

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
        process.exit(1);
    }
}

startServer();
