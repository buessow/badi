const { DAY, dateNumber, addDays, weekday, zurichDate, zurichSlot, mondayOf, dayType, slotTime } = require('./calendar');

function predictSlot(history, date, slot, calendar = true, cutoff = date) {
    const kind = calendar ? dayType(date) : 'unknown';
    const candidates = history.filter(row => row.slot === slot && row.date < cutoff
        && row.date >= addDays(cutoff, -56) && Number.isFinite(row.value)
        && weekday(row.date) === weekday(date))
        .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
    if (!candidates.length) return { value: null, samples: 0, fallback: true };
    const matching = candidates.filter(row => !calendar || kind === 'unknown' || dayType(row.date) === kind);
    const fallback = matching.length < 2 || kind === 'unknown';
    // Modest weighting, rather than substituting distant holiday/seasonal examples.
    const weights = candidates.map(row => {
        const age = (dateNumber(cutoff) - dateNumber(row.date)) / DAY;
        const match = calendar && kind !== 'unknown' && dayType(row.date) === kind;
        return 2 ** (-age / 28) * (match ? 2 : 1);
    });
    const value = candidates.reduce((sum, row, i) => sum + row.value * weights[i], 0) / weights.reduce((a, b) => a + b, 0);
    return { value: Math.round(value * 10) / 10, samples: candidates.length, fallback: fallback || candidates.length < 2 };
}

// Forecasts for `target`, using only history before `cutoff` (normally today).
function forecastDay(history, target, calendar, cutoff) {
    const slots = Array.from({ length: 68 }, (_, index) => {
        const slot = index + 24;
        return { slot, time: slotTime(target, slot), ...predictSlot(history, target, slot, calendar, cutoff) };
    });
    return { date: target, dayType: calendar ? dayType(target) : 'unknown', slots };
}

function buildForecast(history, date, calendar) {
    return Array.from({ length: 7 }, (_, offset) => forecastDay(history, addDays(date, offset), calendar, date));
}

const MAX_WEEKS_AHEAD = 4;

function createForecastService(pool, clock = () => new Date()) {
    const cache = new Map(), pending = new Map();
    async function get(uid) {
        return (await load(uid)).payload;
    }

    // Monday-to-Sunday week: recorded values for every slot up to now, forecasts from today on.
    async function getWeek(uid, requestedStart) {
        const { rows: history, calendar } = await load(uid);
        const now = clock(), today = zurichDate(now);
        const thisWeek = mondayOf(today);
        const maxWeekStart = addDays(thisWeek, MAX_WEEKS_AHEAD * 7);
        const weekStart = requestedStart ? mondayOf(requestedStart) : thisWeek;
        if (weekStart > maxWeekStart) throw Object.assign(new Error('Week too far ahead'), { status: 400 });
        const weekEnd = addDays(weekStart, 7);
        const actualEnd = weekEnd < addDays(today, 1) ? weekEnd : addDays(today, 1);
        const actual = new Map();
        if (weekStart < actualEnd) {
            const { rows } = await pool.query(`
                SELECT to_char(time AT TIME ZONE 'Europe/Zurich', 'YYYY-MM-DD') AS date,
                    floor(extract(hour from time AT TIME ZONE 'Europe/Zurich') * 4
                        + extract(minute from time AT TIME ZONE 'Europe/Zurich') / 15)::int AS slot,
                    avg(currentfill)::float AS value
                FROM occup WHERE uid = $1
                  AND time >= ($2::date::timestamp AT TIME ZONE 'Europe/Zurich')
                  AND time < ($3::date::timestamp AT TIME ZONE 'Europe/Zurich')
                  AND currentfill >= 0
                GROUP BY 1, 2`, [uid, weekStart, actualEnd]);
            for (const row of rows) actual.set(`${row.date}:${row.slot}`, row.value);
        }
        const days = Array.from({ length: 7 }, (_, offset) => {
            const date = addDays(weekStart, offset);
            const day = date >= today
                ? forecastDay(history, date, calendar, today)
                : { date, dayType: calendar ? dayType(date) : 'unknown',
                    slots: Array.from({ length: 68 }, (_, index) => ({ slot: index + 24, time: slotTime(date, index + 24) })) };
            for (const slot of day.slots) slot.actual = actual.get(`${date}:${slot.slot}`) ?? null;
            return day;
        });
        return { weekStart, today, nowSlot: zurichSlot(now), thisWeek, maxWeekStart, calendarApplied: calendar, days };
    }

    async function load(uid) {
        const now = clock(), date = zurichDate(now);
        const existing = cache.get(uid);
        if (existing && existing.date === date && now - existing.created < 3600000) return existing;
        const key = `${uid}:${date}`;
        if (pending.has(key)) return pending.get(key);
        const task = (async () => {
            const { rows: pools } = await pool.query('SELECT name FROM pool WHERE uid = $1', [uid]);
            if (!pools.length) throw Object.assign(new Error('Unknown pool'), { status: 404 });
            // One bounded, indexed history scan per selected pool per hour. Each day gets equal representation.
            const { rows } = await pool.query(`
                SELECT to_char(time AT TIME ZONE 'Europe/Zurich', 'YYYY-MM-DD') AS date,
                    floor(extract(hour from time AT TIME ZONE 'Europe/Zurich') * 4
                        + extract(minute from time AT TIME ZONE 'Europe/Zurich') / 15)::int AS slot,
                    avg(currentfill)::float AS value
                FROM occup WHERE uid = $1
                  AND time >= (($2::date - 98)::timestamp AT TIME ZONE 'Europe/Zurich')
                  AND time < ($2::date::timestamp AT TIME ZONE 'Europe/Zurich')
                  AND currentfill >= 0
                GROUP BY 1, 2 HAVING count(*) >= 5`, [uid, date]);
            const calendar = uid.startsWith('SSD-') && /hallenbad/i.test(pools[0].name);
            const days = buildForecast(rows, date, calendar);
            // Lazy import avoids a module cycle: calibration uses predictSlot.
            require('./prediction-band').addPredictionBands(rows, days[0], calendar);
            const payload = { generatedAt: now.toISOString(), calendarApplied: calendar, days };
            const entry = { date, created: now, rows, calendar, payload };
            cache.set(uid, entry);
            return entry;
        })();
        pending.set(key, task);
        try { return await task; } finally { pending.delete(key); }
    }
    return { get, getWeek };
}
module.exports = { predictSlot, buildForecast, createForecastService };
