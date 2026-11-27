const { test } = require('node:test');
const assert = require('node:assert/strict');
const { predictSlot, buildForecast, createForecastService } = require('../forecast');
const { dayType, slotTime, zurichDate } = require('../calendar');
const row = (date, value, slot = 48) => ({ date, value, slot });

test('uses four recent matching weekdays and no target/future observations', () => {
    const history = ['2026-10-30','2026-11-06','2026-11-13','2026-11-20'].map(date => row(date,100));
    history.push(row('2026-10-23',1000),row('2026-11-26',2000),row('2026-11-27',3000));
    assert.equal(predictSlot(history,'2026-11-27',48,false).value,100);
    assert.equal(predictSlot(history,'2026-11-27',49,false).value,null);
});
test('calendar separates school and public holidays, excludes local festivals', () => {
    assert.equal(dayType('2026-10-12'),'school-holiday');
    assert.equal(dayType('2026-05-01'),'public-holiday');
    assert.equal(dayType('2026-04-03'),'public-holiday');
    assert.equal(dayType('2026-04-20'),'school-holiday'); // spring vacation, not Sechseläuten
    assert.equal(dayType('2026-09-14'),'term');
    assert.equal(dayType('2027-02-15'),'school-holiday');
    assert.equal(dayType('2027-05-06'),'public-holiday');
    assert.equal(dayType('2028-02-15'),'unknown');
});
test('holiday matches change prediction and sparse history flags a fallback', () => {
    const history = [row('2026-10-05',50),row('2026-09-28',100),row('2026-09-21',100)];
    const adjusted = predictSlot(history,'2026-10-12',48,true);
    const baseline = predictSlot(history,'2026-10-12',48,false);
    assert.ok(adjusted.value < baseline.value);
    assert.ok(adjusted.value > 50);
    const sparse = predictSlot([row('2026-10-19',100)],'2026-10-26',48,true);
    assert.equal(sparse.value,100);
    assert.equal(sparse.fallback,true);
});
test('old data is unavailable, real zeros remain zeros', () => {
    assert.equal(predictSlot([row('2026-09-04',100)],'2026-11-27',48,false).value,null);
    assert.equal(predictSlot([row('2026-11-20',0)],'2026-11-27',48,false).value,0);
});
test('Zurich dates and slot timestamps survive midnight and both DST changes', () => {
    assert.equal(zurichDate(new Date('2026-11-26T23:30:00Z')),'2026-11-27');
    assert.equal(slotTime('2026-03-29',24),'2026-03-29T04:00:00.000Z');
    assert.equal(slotTime('2026-10-25',24),'2026-10-25T05:00:00.000Z');
    const days = buildForecast([], '2026-12-29', true);
    assert.equal(days[6].date,'2027-01-04');
    assert.equal(days[0].slots.length,68);
});
test('cache coalesces requests, refreshes after an hour and retries failures', async () => {
    let calls = 0, now = new Date('2026-11-27T12:00Z'), fail = false;
    const pool = { query: async sql => { calls++; if (fail) throw new Error('offline'); return {rows: sql.startsWith('SELECT name') ? [{name:'Hallenbad City'}] : []}; } };
    const service = createForecastService(pool, () => now);
    await Promise.all([service.get('SSD-4'),service.get('SSD-4')]);
    assert.equal(calls,2);
    await service.get('SSD-4'); assert.equal(calls,2);
    now = new Date('2026-11-27T13:01Z'); fail = true;
    await assert.rejects(service.get('SSD-4'));
    fail = false;
    await service.get('SSD-4'); assert.equal(calls,5);
    now = new Date('2026-11-27T23:01Z');
    const next = await service.get('SSD-4');
    assert.equal(next.days[0].date,'2026-11-28');
});
test('week view runs Monday to Sunday with recorded values up to today and forecasts from today', async () => {
    const queries = [];
    const pool = { query: async (sql, params) => {
        queries.push(params);
        if (/FROM pool/.test(sql)) return { rows: [{ name: 'Freibad' }] };
        if (/- 98/.test(sql)) return { rows: [row('2026-11-20', 100)] };
        return { rows: [{ date: '2026-11-23', slot: 48, value: 40 }, { date: '2026-11-27', slot: 48, value: 60 }] };
    } };
    const service = createForecastService(pool, () => new Date('2026-11-27T13:00Z')); // Friday 14:00 Zurich
    const week = await service.getWeek('X-1');
    assert.equal(week.weekStart, '2026-11-23');
    assert.equal(week.thisWeek, '2026-11-23');
    assert.equal(week.today, '2026-11-27');
    assert.equal(week.nowSlot, 56);
    assert.deepEqual(week.days.map(day => day.date), ['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-29']);
    assert.deepEqual(queries.at(-1), ['X-1', '2026-11-23', '2026-11-28']);
    const slot = (d, s) => week.days[d].slots.find(x => x.slot === s);
    assert.equal(slot(0, 48).actual, 40);
    assert.equal(slot(0, 48).value, undefined); // no forecast for past days
    assert.equal(slot(4, 48).actual, 60);
    assert.equal(slot(4, 48).value, 100);       // today has both
    assert.equal(slot(5, 48).actual, null);

    const later = await service.getWeek('X-1', '2026-12-09'); // any day normalizes to its Monday
    assert.equal(later.weekStart, '2026-12-07');
    assert.equal(later.days[4].slots.find(x => x.slot === 48).value, 100);
    await assert.rejects(service.getWeek('X-1', '2027-01-01'), { status: 400 });
});
