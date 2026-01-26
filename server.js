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

    try {
        const { rows } = await pool.query(
            `
                SELECT
                    EXTRACT(DOW FROM (time AT TIME ZONE 'Europe/Zurich')) AS dow,
                    EXTRACT(HOUR FROM (time AT TIME ZONE 'Europe/Zurich')) AS hour,
                    AVG(currentfill) AS avg_fill
                FROM occup
                WHERE uid = $1
                GROUP BY dow, hour
            `,
            [uid]
        );

        const result = buildEmptyResult();

        rows.forEach((row) => {
            const weekdayIndex = Number(row.dow);
            const hour = Number(row.hour);
            const avg = row.avg_fill === null ? 0 : Number(row.avg_fill);

            if (Number.isFinite(weekdayIndex) && Number.isFinite(hour)) {
                const dayName = weekdays[weekdayIndex];
                if (dayName && hour >= 0 && hour < 24) {
                    result[dayName][hour] = Number.isFinite(avg) ? parseFloat(avg.toFixed(1)) : 0;
                }
            }
        });

        res.json(result);
    } catch (error) {
        console.error('DB error:', error.message);
        res.status(500).json({ error: 'Database error' });
    }
});

async function startServer() {
    try {
        await withRetry(ensureSchema, 'DB init', dbRetryAttempts, dbRetryDelayMs);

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
