const WebSocket = require('ws');
const { Pool } = require('pg');

const WS_URL = 'wss://badi-public.crowdmonitor.ch:9591/api';
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
});
const dbRetryAttempts = Number(process.env.DB_RETRY_ATTEMPTS) || 5;
const dbRetryDelayMs = Number(process.env.DB_RETRY_DELAY_MS) || 2000;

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

function toNumber(value) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
}

async function saveToDb(data) {
    const timestamp = new Date();
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        for (const item of data) {
            if (!item || !item.uid || !item.name) {
                continue;
            }

            await client.query(
                'INSERT INTO pool (uid, name) VALUES ($1, $2) ON CONFLICT (uid) DO UPDATE SET name = EXCLUDED.name',
                [item.uid, item.name]
            );

            const maxspace = toNumber(item.maxspace ?? item.maxSpace);
            const freespace = toNumber(item.freespace ?? item.freeSpace);
            const currentfill = toNumber(item.currentfill);

            await client.query(
                'INSERT INTO occup (uid, time, maxspace, freespace, currentfill) VALUES ($1, $2, $3, $4, $5)',
                [item.uid, timestamp, maxspace, freespace, currentfill]
            );
        }

        await client.query('COMMIT');
        console.log(`[${timestamp.toISOString()}] Data saved for ${data.length} locations.`);
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('DB insert error:', error.message);
    } finally {
        client.release();
    }
}

function fetchData() {
    const ws = new WebSocket(WS_URL);

    ws.on('open', () => {
        ws.send('all');
    });

    ws.on('message', async (message) => {
        try {
            const data = JSON.parse(message);
            await saveToDb(data);
        } catch (error) {
            console.error('JSON Parse Error:', error.message);
        } finally {
            ws.close();
        }
    });

    ws.on('error', (err) => {
        console.error('Connection Error:', err.message);
    });
}

async function start() {
    try {
        await withRetry(ensureSchema, 'DB init', dbRetryAttempts, dbRetryDelayMs);
        console.log('Badi DB Logger started. Checking every 60 seconds...');
        fetchData();
        setInterval(fetchData, 60000);
    } catch (error) {
        console.error('Failed to initialize database:', error.message);
        process.exit(1);
    }
}

start();
