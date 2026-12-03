'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  SALES_CONTEXT_TAG,
  callSource,
  findSalesContextSnapshot,
  isCallActivity,
  parseSalesContextMarker,
  serializeSalesContextMarker,
} = require('../sales-deal-context');

test('finds a built-in transcript in a Bitrix call activity without audio processing', () => {
  const source = callSource({
    ID: '45',
    TYPE_ID: '2',
    SUBJECT: 'Звонок клиенту',
    CREATED: '2026-12-03T10:00:00+03:00',
    PROVIDER_PARAMS: { TRANSCRIPT: 'Клиент подтвердил, что в штате есть два специалиста и документы пришлёт до пятницы.' },
  });

  assert.equal(isCallActivity({ TYPE_ID: '2' }), true);
  assert.equal(source.status, 'transcribed');
  assert.equal(source.transcriptPath, 'PROVIDER_PARAMS.TRANSCRIPT');
  assert.match(source.transcript, /два специалиста/);
});

test('keeps calls without an embedded transcript visible for manual review', () => {
  const source = callSource({ ID: '46', SUBJECT: 'Телефонный звонок', DESCRIPTION: 'Менеджер попросил клиента прислать диплом специалиста к пятнице.' });

  assert.equal(isCallActivity({ SUBJECT: 'Телефонный звонок' }), true);
  assert.equal(source.status, 'missing_transcript');
  assert.equal(source.transcript, '');
  assert.match(source.activityText, /прислать диплом/);
});

test('does not present a generic activity description as a built-in transcript', () => {
  const source = callSource({ ID: '47', TYPE_ID: '2', DESCRIPTION: 'В активности сохранена подробная заметка о разговоре с клиентом.' });

  assert.equal(source.status, 'missing_transcript');
  assert.equal(source.transcript, '');
  assert.match(source.activityText, /подробная заметка/);
});

test('reads only a valid structured snapshot from timeline comments', () => {
  const snapshot = { version: 1, salesDealId: '111', productionDealId: '222', status: 'ready' };
  const marker = serializeSalesContextMarker(snapshot);

  assert.match(marker, new RegExp(`^\\${SALES_CONTEXT_TAG}`));
  assert.deepEqual(parseSalesContextMarker(marker), snapshot);
  assert.deepEqual(findSalesContextSnapshot([
    { COMMENT: 'Обычный комментарий' },
    { COMMENT: marker },
  ], '111'), snapshot);
  assert.equal(findSalesContextSnapshot([{ COMMENT: marker }], '999'), null);
});
