const { test } = require('node:test');
const assert = require('node:assert/strict');
const { correction } = require('../scripts/backtest-nowcast');

test('same-day residual is signed, damped and fades with forecast lead', () => {
    const recent = [10, 20, 30, 20].map(error => ({ actual: 100 + error, forecast: 100 }));
    assert.equal(correction(recent, 0), 10);
    assert.equal(correction(recent, 60), 5);
    assert.equal(correction(recent, 120), 2.5);
    assert.equal(correction(recent.map(r => ({actual: r.forecast, forecast: r.actual})), 0), -10);
});
test('incomplete recent history cannot supply a correction', () => {
    assert.equal(correction([], 0), 0);
    assert.equal(correction([{actual: 120, forecast: 100}], 0), 0);
    assert.equal(correction(Array.from({length: 4}, () => ({actual: null, forecast: 100})), 0), 0);
});
