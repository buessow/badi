// Zurich city school holidays: https://www.stadt-zuerich.ch/schulferien
// Canton public holidays: https://www.zh.ch/de/wirtschaft-arbeit/arbeitsbedingungen/arbeitsssicherheit-gesundheitsschutz/arbeits-ruhezeiten/feiertage.html
const DAY = 86400000;
const dateNumber = date => Date.parse(`${date}T12:00:00Z`);
const addDays = (date, days) => new Date(dateNumber(date) + days * DAY).toISOString().slice(0, 10);
const weekday = date => new Date(dateNumber(date)).getUTCDay();
const zurichDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(now);

function easter(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
    return `${year}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String(n % 31 + 1).padStart(2, '0')}`;
}
function weekMonday(year, week) {
    const jan4 = `${year}-01-04`;
    return addDays(jan4, -(weekday(jan4) + 6) % 7 + (week - 1) * 7);
}
function dayType(date) {
    const year = Number(date.slice(0, 4)), md = date.slice(5);
    const easterSunday = easter(year);
    // Berchtoldstag is included as a bank holiday; local city festivals are excluded.
    if (['01-01', '01-02', '05-01', '08-01', '12-25', '12-26'].includes(md)
        || [-2, 1, 39, 50].some(offset => addDays(easterSunday, offset) === date)) return 'public-holiday';
    if (year < 2026 || year > 2027) return 'unknown';
    const springWeek = addDays(easterSunday, 1) >= weekMonday(year, 16)
        && addDays(easterSunday, 1) < weekMonday(year, 17) ? 16 : 17;
    const ranges = [[7, 2], [springWeek, 2], [29, 5], [41, 2]]
        .map(([week, length]) => [weekMonday(year, week), addDays(weekMonday(year, week), length * 7 - 3)]);
    ranges.push(['2025-12-22', '2026-01-02'], ['2026-12-21', '2027-01-01'], ['2027-12-20', '2027-12-31']);
    return ranges.some(([start, end]) => date >= start && date <= end) ? 'school-holiday' : 'term';
}
// Forecast hours are 06:00–22:45, safely after DST transitions.
function slotTime(date, slot) {
    const noon = new Date(`${date}T12:00:00Z`);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).format(noon));
    return new Date(Date.parse(`${date}T00:00:00Z`) + (slot * 15 - (hour - 12) * 60) * 60000).toISOString();
}
// Current 15-minute slot of the day in Zurich (0–95).
function zurichSlot(now = new Date()) {
    const [hour, minute] = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(now).split(':').map(Number);
    return hour * 4 + Math.floor(minute / 15);
}
const mondayOf = date => addDays(date, -((weekday(date) + 6) % 7));
module.exports = { DAY, dateNumber, addDays, weekday, zurichDate, zurichSlot, mondayOf, dayType, slotTime };
