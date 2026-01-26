CREATE TABLE IF NOT EXISTS pool (
    uid TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS occup (
    uid TEXT NOT NULL REFERENCES pool(uid),
    time TIMESTAMPTZ NOT NULL,
    maxspace INTEGER,
    freespace INTEGER,
    currentfill INTEGER
);

CREATE INDEX IF NOT EXISTS occup_uid_time_idx
ON occup (uid, time);
