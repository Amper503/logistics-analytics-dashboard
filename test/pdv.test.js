'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeOrderPdv } = require('../lib/pdv');
const { calcSeries, shift } = require('../assets/metrics');
test('synthetic scoring handles absent and positive quantities', () => {
  assert.equal(computeOrderPdv({}).pdv, 10);
  assert.equal(computeOrderPdv({teus: 3}).pdv, 30);
  assert.equal(computeOrderPdv({teus: -2}).pdv, 10);
});
test('calendar comparison handles leap years and current versus prior period', () => {
  assert.equal(shift('2024-02-29', -12), '2023-02-28');
  const rows = [{fch_registro:'2025-01-01',pdv:10},{fch_registro:'2026-01-01',pdv:20}];
  assert.deepEqual(calcSeries(rows,{from:'2026-01-01',to:'2026-01-01'},true)[0],
    {key:'2026-01-01',current:20,previous:10,yoy:100});
});
