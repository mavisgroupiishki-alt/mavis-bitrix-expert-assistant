'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isExcludedNpsService,
  isSuccessfulNpsDeal,
  npsBlockMarker,
  npsBlockOverlaps,
  npsClosedBlock,
  npsTaskTitle,
  shouldWaitForActiveDeal,
} = require('../nps-block');

const now = new Date('2026-10-05T12:00:00+03:00');

test('date takes priority over early and late stages', () => {
  assert.equal(shouldWaitForActiveDeal({ expectedCloseDate: '2026-10-15', stageName: 'Сбор информации', now }), true);
  assert.equal(shouldWaitForActiveDeal({ expectedCloseDate: '2026-11-14', stageName: 'На финальном этапе', now }), false);
});

test('stage decides only when expected close date is absent', () => {
  assert.equal(shouldWaitForActiveDeal({ expectedCloseDate: '', stageName: 'Эксперт назначен', now }), false);
  assert.equal(shouldWaitForActiveDeal({ expectedCloseDate: '', stageName: 'Проверка документов', now }), true);
});

test('excluded services never start an NPS block', () => {
  assert.equal(isExcludedNpsService('Подбор спеца'), true);
  assert.equal(isExcludedNpsService('Аттестация специалиста'), true);
  assert.equal(isExcludedNpsService('Подбор специалиста — срочно'), true);
  assert.equal(isExcludedNpsService('ISO 9001'), false);
});

test('excluded active service does not delay an NPS task at any agreed stage', () => {
  const service = 'Подбор специалиста';
  const delaysNps = !isExcludedNpsService(service) && shouldWaitForActiveDeal({
    expectedCloseDate: '2026-10-10', stageName: '10. Проверка документов', now,
  });
  assert.equal(delaysNps, false);
});

test('only successful production closes are eligible for NPS', () => {
  assert.equal(isSuccessfulNpsDeal({ CLOSED: 'Y', STAGE_SEMANTIC_ID: 'S' }), true);
  assert.equal(isSuccessfulNpsDeal({ CLOSED: 'Y', STAGE_SEMANTIC_ID: 'F' }), false);
});

test('closed services within 30 days form one task block', () => {
  const block = npsClosedBlock([
    { ID: '1', service: 'СПК', CLOSEDATE: '2026-10-05' },
    { ID: '2', service: 'ISO', CLOSEDATE: '2026-10-15' },
    { ID: '3', service: 'СУОТ', CLOSEDATE: '2026-10-24' },
    { ID: '4', service: 'Старый блок', CLOSEDATE: '2026-09-23' },
  ], '2026-10-24');
  assert.deepEqual(block.map((deal) => deal.ID), ['1', '2', '3']);
  assert.equal(npsBlockMarker('10', '20', block), '[MAVIS_NPS_BLOCK] company=10 expert=20 deals=1,2,3');
  assert.equal(npsTaskTitle('Ромашка', block), 'NPS Ромашка — СПК, ISO, СУОТ');
});

test('an existing overlapping NPS block prevents a second task, but an old block does not', () => {
  const currentBlock = [{ ID: '1' }, { ID: '2' }];
  assert.equal(npsBlockOverlaps('[MAVIS_NPS_BLOCK] company=10 expert=20 deals=1', '10', '20', currentBlock), true);
  assert.equal(npsBlockOverlaps('[MAVIS_NPS_BLOCK] company=10 expert=20 deals=9', '10', '20', currentBlock), false);
});
