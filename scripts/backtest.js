// Input: JSON array of {bucket: Unix timestamp / 900, value: 15-minute mean}.
// Use one pool per file; export past observations through the read-only database MCP.
const fs = require('node:fs');
const { predictSlot } = require('../forecast');
const { zurichDate, weekday, dayType } = require('../calendar');
const [file, from] = process.argv.slice(2);
if (!file || !from) throw new Error('Usage: node scripts/backtest.js observations.json YYYY-MM-DD');
const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const history = JSON.parse(fs.readFileSync(file)).map(row => {
    const time = new Date(row.bucket * 900000);
    const [h, m] = hour.format(time).split(':').map(Number);
    return { date: zurichDate(time), slot: h * 4 + Math.floor(m / 15), value: row.value };
});
for (const kind of ['all', 'school-holiday', 'term']) {
    let n = 0, forecast = 0, recent = 0, baseline = 0;
    for (const row of history.filter(row => row.date >= from && row.slot >= 32 && row.slot < 84)) {
        if (kind !== 'all' && dayType(row.date) !== kind) continue;
        const prediction = predictSlot(history, row.date, row.slot, true);
        const recentPrediction = predictSlot(history, row.date, row.slot, false);
        const previous = history.filter(r => r.date < row.date && r.slot === row.slot && weekday(r.date) === weekday(row.date));
        if (prediction.value === null || !previous.length) continue;
        forecast += Math.abs(row.value - prediction.value);
        recent += Math.abs(row.value - recentPrediction.value);
        baseline += Math.abs(row.value - previous.reduce((sum, r) => sum + r.value, 0) / previous.length);
        n++;
    }
    console.log({ kind, n, forecastMAE: forecast / n, recentMAE: recent / n, expandingWeekdayMeanMAE: baseline / n });
}
