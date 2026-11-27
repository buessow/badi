// Usage: node scripts/backtest-nowcast.js observations.json
// Input: [{uid, bucket: Unix timestamp / 900, value: 15-minute mean}].
// Fixed rule (no parameter fitting): half the previous hour's mean residual,
// halving again for each hour of forecast lead. Only completed buckets are used.
const fs = require('node:fs');
const { predictSlot } = require('../forecast');
const { zurichDate } = require('../calendar');

const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
function correction(previous, leadMinutes) {
    if (previous.length !== 4 || previous.some(row => !Number.isFinite(row.actual) || !Number.isFinite(row.forecast))) return 0;
    return average(previous.map(row => row.actual - row.forecast)) * 0.5 * 2 ** (-leadMinutes / 60);
}
function run(rows) {
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const results = [];
    for (const uid of [...new Set(rows.map(row => row.uid))]) {
        const history = rows.filter(row => row.uid === uid).map(row => {
            const time = new Date(row.bucket * 900000);
            const [hour, minute] = formatter.format(time).split(':').map(Number);
            return { date: zurichDate(time), slot: hour * 4 + Math.floor(minute / 15), value: row.value };
        });
        const bySlot = new Map();
        for (const row of history) {
            if (!bySlot.has(row.slot)) bySlot.set(row.slot, []);
            bySlot.get(row.slot).push(row);
        }
        const evaluated = history.filter(row => row.date >= '2026-10-01' && row.date < '2026-11-14');
        const forecasts = new Map(evaluated.map(row => [`${row.date}:${row.slot}`, {
            actual: row.value, forecast: predictSlot(bySlot.get(row.slot), row.date, row.slot, true).value
        }]));
        for (const [period, from, until] of [['October', '2026-10-01', '2026-11-01'], ['November', '2026-11-01', '2026-11-14']]) {
            for (const leadMinutes of [0, 60, 120]) {
                const samples = [];
                for (const row of evaluated.filter(row => row.date >= from && row.date < until && row.slot >= 32 && row.slot < 84)) {
                    const origin = row.slot - leadMinutes / 15;
                    if (origin < 32) continue;
                    const previous = [4, 3, 2, 1].map(offset => forecasts.get(`${row.date}:${origin - offset}`));
                    const target = forecasts.get(`${row.date}:${row.slot}`);
                    if (!Number.isFinite(target.forecast) || previous.some(row => !row || !Number.isFinite(row.forecast))) continue;
                    const adjusted = Math.max(0, target.forecast + correction(previous, leadMinutes));
                    samples.push({ date: row.date, baseline: Math.abs(target.actual - target.forecast),
                        adjusted: Math.abs(target.actual - adjusted), persistence: Math.abs(target.actual - previous[3].actual) });
                }
                const baseline = average(samples.map(row => row.baseline)), adjusted = average(samples.map(row => row.adjusted));
                const days = [...new Set(samples.map(row => row.date))];
                results.push({ uid, period, leadMinutes, samples: samples.length, days: days.length,
                    baseline, adjusted, improvementPercent: (baseline - adjusted) / baseline * 100,
                    persistence: average(samples.map(row => row.persistence)),
                    daysImproved: days.filter(date => average(samples.filter(row => row.date === date).map(row => row.baseline - row.adjusted)) > 0).length });
            }
        }
    }
    return results;
}
if (require.main === module) {
    const rows = JSON.parse(fs.readFileSync(process.argv[2]));
    console.log(JSON.stringify(run(rows), null, 2));
}
module.exports = { correction, run };
