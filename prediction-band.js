const { predictSlot } = require('./forecast');
const { addDays } = require('./calendar');

// Pointwise prediction interval: the finite-sample 95th percentile of absolute
// errors from forecasts made using only days before each historical target.
// It describes visitor-count uncertainty, not uncertainty in the mean forecast.
function errorRadius(errors) {
    if (errors.length < 20) return null;
    const sorted = [...errors].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length + 1) * 0.95) - 1)];
}
function addPredictionBands(history, day, calendar) {
    const bySlot = new Map();
    for (const row of history) {
        if (!bySlot.has(row.slot)) bySlot.set(row.slot, []);
        bySlot.get(row.slot).push(row);
    }
    for (const slot of day.slots) {
        const rows = bySlot.get(slot.slot) || [];
        const errors = [];
        const usedDates = new Set();
        for (const row of rows) {
            if (row.date >= day.date || row.date < addDays(day.date, -42) || usedDates.has(row.date)) continue;
            const forecast = predictSlot(rows, row.date, row.slot, calendar);
            if (forecast.samples < 3 || !Number.isFinite(row.value) || !Number.isFinite(forecast.value)) continue;
            usedDates.add(row.date);
            errors.push(Math.abs(row.value - forecast.value));
        }
        const radius = errorRadius(errors);
        slot.lower = radius === null || slot.value === null ? null : Math.max(0, Math.floor((slot.value - radius) * 10) / 10);
        slot.upper = radius === null || slot.value === null ? null : Math.ceil((slot.value + radius) * 10) / 10;
        slot.intervalSamples = errors.length;
    }
    return day;
}
module.exports = { errorRadius, addPredictionBands };
