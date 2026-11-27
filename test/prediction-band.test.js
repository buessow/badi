const { test } = require('node:test');
const assert = require('node:assert/strict');
const { errorRadius, addPredictionBands } = require('../prediction-band');
const { addDays } = require('../calendar');

test('requires 20 calibration errors and uses a conservative 95th percentile', () => {
    assert.equal(errorRadius(Array(19).fill(10)), null);
    assert.equal(errorRadius(Array.from({length: 20}, (_,i) => i)), 19);
    assert.equal(errorRadius(Array.from({length: 42}, (_,i) => i)), 40);
});
test('bands use past-only errors, are time-specific, and never extend below zero', () => {
    const history = Array.from({length: 110}, (_,i) => [
        {date: addDays('2026-07-01',i),slot:32,value:i%3*10},
        {date: addDays('2026-07-01',i),slot:40,value:i%3*100}
    ]).flat();
    const day = () => ({date:'2026-10-19',slots:[{slot:32,value:5},{slot:40,value:100},{slot:48,value:null}]});
    const expected = addPredictionBands(history,day(),true);
    assert.equal(expected.slots[0].intervalSamples,42);
    assert.equal(expected.slots[0].lower,0);
    assert.ok(expected.slots[1].upper-expected.slots[1].lower > expected.slots[0].upper);
    assert.equal(expected.slots[2].upper,null);
    const polluted = [...history,{date:'2026-10-19',slot:32,value:100000},{date:'2026-10-20',slot:32,value:100000}];
    assert.deepEqual(addPredictionBands(polluted,day(),true),expected);
});
test('sparse history yields no range instead of a zero-width confidence claim', () => {
    const day = addPredictionBands([{date:'2026-10-18',slot:32,value:100}],{date:'2026-10-19',slots:[{slot:32,value:100}]},true);
    assert.equal(day.slots[0].lower,null);
    assert.equal(day.slots[0].upper,null);
});
