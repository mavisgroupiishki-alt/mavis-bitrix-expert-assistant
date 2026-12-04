'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { salesContextAutoDealIds, salesContextAutoStartAt } = require('../sales-context-auto');

test('accepts only a valid explicit start timestamp', () => {
  assert.equal(salesContextAutoStartAt('2026-12-04T10:42:00+03:00'), '2026-12-04T10:42:00+03:00');
  assert.equal(salesContextAutoStartAt('not-a-date'), '');
  assert.equal(salesContextAutoStartAt(''), '');
});

test('selects unique production deals and honors deferred retries', () => {
  const deferred = new Map([['102', 2_000]]);
  assert.deepEqual(
    salesContextAutoDealIds([{ ID: '101' }, { ID: '102' }, { ID: '101' }, { ID: 'bad' }], deferred, 1_000),
    ['101']
  );
  assert.deepEqual(salesContextAutoDealIds([{ ID: '102' }], deferred, 2_000), ['102']);
});
