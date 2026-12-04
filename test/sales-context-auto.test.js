'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createSalesContextAutoQueue, salesContextAutoStartAt } = require('../sales-context-auto');

test('accepts only a valid explicit start timestamp', () => {
  assert.equal(salesContextAutoStartAt('2026-12-04T10:42:00+03:00'), '2026-12-04T10:42:00+03:00');
  assert.equal(salesContextAutoStartAt('not-a-date'), '');
  assert.equal(salesContextAutoStartAt(''), '');
});

function fakeCrm(ids) {
  const pageStarts = [];
  return {
    pageStarts,
    listPage: async (afterId, pageSize) => {
      pageStarts.push(afterId);
      return ids.filter((id) => id > afterId).sort((a, b) => a - b)
        .slice(0, pageSize).map((id) => ({ ID: String(id) }));
    },
  };
}

test('reaches the 101st and later deals without rechecking completed ones', async () => {
  const crm = fakeCrm(Array.from({ length: 121 }, (_, i) => i + 1));
  const queue = createSalesContextAutoQueue();
  const attempted = [];
  const processDeal = async (id) => { attempted.push(Number(id)); };
  for (let i = 0; i < 22; i++) await queue.run({ listPage: crm.listPage, processDeal });
  assert.deepEqual(crm.pageStarts.slice(0, 3), [0, 50, 100]);
  assert.deepEqual(attempted, Array.from({ length: 121 }, (_, i) => i + 1));
});

test('a late sales link is retried after the cursor has passed the deal', async () => {
  const ids = Array.from({ length: 103 }, (_, i) => i + 1);
  const crm = fakeCrm(ids);
  const queue = createSalesContextAutoQueue();
  let time = 10_000;
  let linkAdded = false;
  const attempted = [];
  const saved = new Set();
  const processDeal = async (id) => {
    attempted.push(id);
    if (id === '2' && !linkAdded) return { retryMs: 900_000 };
    saved.add(id);
  };
  const run = () => queue.run({ listPage: crm.listPage, processDeal, now: () => time });
  for (let i = 0; i < 15; i++) await run();
  assert.ok(saved.has('101'));
  assert.ok(!saved.has('2'));
  assert.equal(attempted.filter((id) => id === '2').length, 1);
  linkAdded = true;
  time += 899_999;
  await run();
  assert.ok(!saved.has('2'));
  time++;
  await run();
  await run();
  assert.ok(saved.has('2'));
  assert.equal(attempted.filter((id) => id === '2').length, 2);
});

test('a later rescan catches a move to Production with an earlier ID', async () => {
  const ids = [12, 14];
  const crm = fakeCrm(ids);
  const queue = createSalesContextAutoQueue({ pageSize: 2, rescanMs: 60 });
  let time = 1;
  const attempted = [];
  const run = () => queue.run({ listPage: crm.listPage, processDeal: async (id) => { attempted.push(id); }, now: () => time });
  await run();
  ids.push(13, 15);
  await run();
  time = 61;
  await run();
  await run();
  await run();
  assert.deepEqual(attempted, ['12', '14', '15', '13']);
});

test('a failed page does not advance the cursor and does not block scheduled retries', async () => {
  const queue = createSalesContextAutoQueue();
  const cursors = [];
  const attempted = [];
  const errors = [];
  let time = 10;
  const run = () => queue.run({
    listPage: async (cursor) => {
      cursors.push(cursor);
      if (cursors.length === 2) throw new Error('Temporary CRM limit');
      return [{ ID: cursor + 1 }];
    },
    processDeal: async (id) => {
      attempted.push(id);
      if (attempted.length === 1) return { retryMs: 2 };
    },
    now: () => time,
    onScanError: (error) => { errors.push(error.message); },
  });
  await run();
  time += 2;
  await run();
  await run();
  assert.deepEqual(cursors, [0, 1, 1]);
  assert.deepEqual(attempted, ['1', '1', '2']);
  assert.deepEqual(errors, ['Temporary CRM limit']);
});
