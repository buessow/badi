const fs = require('fs');
const { parse } = require('csv-parse');
const { parse: parseSync } = require('csv-parse/sync');
const { Pool } = require('pg');

const CSV_FILE = process.env.CSV_FILE || 'badi_stream.csv';
const batchSize = Number(process.env.BATCH_SIZE) || 2000;

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
});

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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

function parseHeaderValue(header) {
    if (!header || header === 'Timestamp') return null;
    const match = header.match(/^(.*)\s+\(([^)]+)\)\s*$/);
    if (!match) {
        return { name: header, uid: header };
    }
    return { name: match[1], uid: match[2] };
}

function toNumber(value) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
}

async function insertPoolEntries(client, columns) {
    if (!columns.length) return;
    const values = [];
    const placeholders = columns.map((col, index) => {
        const offset = index * 2;
        values.push(col.uid, col.name);
        return `($${offset + 1}, $${offset + 2})`;
    });

    await client.query(
        `INSERT INTO pool (uid, name) VALUES ${placeholders.join(', ')}
         ON CONFLICT (uid) DO UPDATE SET name = EXCLUDED.name`,
        values
    );
}

async function insertOccupBatch(client, batch) {
    if (!batch.length) return 0;
    const values = [];
    const placeholders = batch.map((row, index) => {
        const offset = index * 5;
        values.push(row.uid, row.time, row.maxspace, row.freespace, row.currentfill);
        return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`;
    });

    await client.query(
        `INSERT INTO occup (uid, time, maxspace, freespace, currentfill)
         VALUES ${placeholders.join(', ')}`,
        values
    );
    return batch.length;
}

async function loadCsv() {
    if (!fs.existsSync(CSV_FILE)) {
        throw new Error(`CSV file not found: ${CSV_FILE}`);
    }

    const headerLine = fs.readFileSync(CSV_FILE, 'utf8').split('\n')[0];
    const headers = parseSync(`${headerLine}\n`, { relax_quotes: true })[0];
    const timestampIndex = headers.indexOf('Timestamp');
    if (timestampIndex === -1) {
        throw new Error('CSV header is missing "Timestamp" column');
    }

    const columns = headers
        .map((header, index) => {
            const parsed = parseHeaderValue(header);
            if (!parsed) return null;
            return { ...parsed, index };
        })
        .filter(Boolean);

    const client = await pool.connect();
    let totalInserted = 0;
    let batch = [];

    try {
        await insertPoolEntries(client, columns);

        const parser = parse({
            from_line: 2,
            relax_quotes: true,
            trim: true
        });

        const stream = fs.createReadStream(CSV_FILE).pipe(parser);

        for await (const record of stream) {
            const timestampValue = record[timestampIndex];
            const time = timestampValue ? new Date(timestampValue) : null;
            if (!time || Number.isNaN(time.getTime())) {
                continue;
            }

            for (const col of columns) {
                const currentfill = toNumber(record[col.index]);
                batch.push({
                    uid: col.uid,
                    time,
                    maxspace: null,
                    freespace: null,
                    currentfill
                });
            }

            if (batch.length >= batchSize) {
                totalInserted += await insertOccupBatch(client, batch);
                batch = [];
                console.log(`Inserted ${totalInserted} occupancy rows...`);
                await sleep(10);
            }
        }

        if (batch.length) {
            totalInserted += await insertOccupBatch(client, batch);
        }

        console.log(`Done. Inserted ${totalInserted} occupancy rows.`);
    } finally {
        client.release();
    }
}

async function start() {
    try {
        await ensureSchema();
        await loadCsv();
        await pool.end();
    } catch (error) {
        console.error('CSV load failed:', error.message);
        process.exit(1);
    }
}

start();
