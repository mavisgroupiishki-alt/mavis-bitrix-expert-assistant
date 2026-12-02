'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { actEmailSubject, canUseEmailFallbackAfterWazzupError, createInFlightLock, deliveryChannelPlan, isTechnicalProductionComment, isWazzupRepeatedCrmMessageError, shouldCreateAutopilotDeliveryFailureTask } = require('../acts-delivery');
const { bitrixEmailSenderSettings, bitrixOutgoingEmailActivityFields } = require('../bitrix-email');
const { MAIL_PROCESSED_FLAG, markMailProcessedAndUnread, unreadUnprocessedMailSearch } = require('../mail-processing');
const { authorizationMatchesToken, requestMatchesToken, requestToken, tokenMatches } = require('../request-auth');

test('sends acts only by email regardless of the preferred channel', () => {
  assert.deepEqual(deliveryChannelPlan('telegram'), ['email']);
  assert.deepEqual(deliveryChannelPlan('viber'), ['email']);
  assert.deepEqual(deliveryChannelPlan('email'), ['email']);
  assert.deepEqual(deliveryChannelPlan(''), ['email']);
  assert.deepEqual(deliveryChannelPlan('telegram', { telegramEnabled: false }), ['email']);
});

test('uses a neutral subject for client act emails', () => {
  assert.equal(actEmailSubject(), 'Акт выполненных работ');
  assert.equal(actEmailSubject().includes('сделк'), false);
});

test('treats a repeated Wazzup crmMessageId as an accepted idempotent delivery', () => {
  assert.equal(isWazzupRepeatedCrmMessageError({ error: 'REPEATED_CRM_MESSAGE_ID' }), true);
  assert.equal(isWazzupRepeatedCrmMessageError({}, 'Wazzup: REPEATED_CRM_MESSAGE_ID'), true);
  assert.equal(isWazzupRepeatedCrmMessageError({ error: 'POST_MESSAGE_ERROR' }), false);
});

test('uses Email after a confirmed Wazzup failure, but never after an uncertain delivery', () => {
  assert.equal(canUseEmailFallbackAfterWazzupError({ possiblyDelivered: false }), true);
  assert.equal(canUseEmailFallbackAfterWazzupError(new Error('POST_MESSAGE_ERROR')), true);
  assert.equal(canUseEmailFallbackAfterWazzupError({ possiblyDelivered: true }), false);
});

test('creates no technical delivery-failure tasks unless explicitly enabled', () => {
  assert.equal(shouldCreateAutopilotDeliveryFailureTask(false), false);
  assert.equal(shouldCreateAutopilotDeliveryFailureTask(true), true);
});

test('always supplies a Bitrix email sender from the configured mailbox or responsible user', () => {
  assert.deepEqual(bitrixEmailSenderSettings({
    staff: { NAME: 'Анна', LAST_NAME: 'Иванова', EMAIL: 'anna@example.com' },
    emailFrom: 'mavis.group@mail.ru',
    emailSenderName: 'MAVIS GROUP',
  }), { MESSAGE_FROM: 'MAVIS GROUP <mavis.group@mail.ru>' });
  assert.deepEqual(bitrixEmailSenderSettings({
    staff: { NAME: 'Анна', LAST_NAME: 'Иванова' },
    emailFrom: 'mavis.group@mail.ru',
    emailSenderName: 'MAVIS GROUP',
  }), { MESSAGE_FROM: 'MAVIS GROUP <mavis.group@mail.ru>' });
  assert.deepEqual(bitrixEmailSenderSettings({
    staff: { NAME: 'Анна', LAST_NAME: 'Иванова', EMAIL: 'anna@example.com' },
    emailFrom: '',
    emailSenderName: 'MAVIS GROUP',
  }), { MESSAGE_FROM: 'Анна Иванова <anna@example.com>' });
  assert.equal(bitrixEmailSenderSettings({ staff: null, emailFrom: '', emailSenderName: 'MAVIS GROUP' }), null);
});

test('builds an outgoing act email with the configured mailbox and an attachment reference', () => {
  const settings = bitrixEmailSenderSettings({
    staff: { NAME: 'Эксперт', LAST_NAME: 'Мависов', EMAIL: 'expert@example.test' },
    emailFrom: 'mavis.group@mail.ru',
    emailSenderName: 'MAVIS GROUP',
  });

  assert.deepEqual(bitrixOutgoingEmailActivityFields({
    ownerId: 38072,
    responsibleId: 2182,
    contactId: 440,
    toEmail: 'client@example.test',
    subject: 'Акт по сделке',
    description: 'Направляем акт.',
    settings,
    storageElementIds: ['n12345'],
  }), {
    TYPE_ID: 4,
    SUBJECT: 'Акт по сделке',
    DESCRIPTION: 'Направляем акт.',
    DESCRIPTION_TYPE: 1,
    DIRECTION: 2,
    OWNER_TYPE_ID: 2,
    OWNER_ID: 38072,
    RESPONSIBLE_ID: 2182,
    COMPLETED: 'Y',
    SETTINGS: { MESSAGE_FROM: 'MAVIS GROUP <mavis.group@mail.ru>' },
    COMMUNICATIONS: [{ VALUE: 'client@example.test', ENTITY_ID: 440, ENTITY_TYPE_ID: 3, TYPE: 'EMAIL' }],
    STORAGE_TYPE_ID: 3,
    STORAGE_ELEMENT_IDS: ['n12345'],
  });
});

test('allows only one concurrent delivery for the same task and deal', () => {
  const lock = createInFlightLock();
  const release = lock.acquire('48052:38072');
  assert.equal(typeof release, 'function');
  assert.equal(lock.acquire('48052:38072'), null);
  release();
  assert.equal(typeof lock.acquire('48052:38072'), 'function');
});

test('targets only explicitly known technical CRM comments for cleanup', () => {
  assert.equal(isTechnicalProductionComment('[WAZZUP_AI_INBOUND] action=resend_act confidence=0.98\n{"task":48052}'), true);
  assert.equal(isTechnicalProductionComment('[MAVIS_AUTOPILOT_SEND_PENDING]\nНе удалось отправить ход работы клиенту.'), true);
  assert.equal(isTechnicalProductionComment('⚠️ ИИгорь не смог отправить ход работы клиенту: HTTP 500'), true);
  assert.equal(isTechnicalProductionComment('Игорь не смог отправить ход работы клиенту: timeout'), true);
  assert.equal(isTechnicalProductionComment('Клиент попросил повторно отправить акт. Акт отправлен повторно.'), false);
  assert.equal(isTechnicalProductionComment('[MAVIS_ACTS_SENT] task=48052\nКлиенту отправлен акт.'), false);
});

test('requires an exact non-empty token for protected routes', () => {
  const bearerRequest = { get: () => 'Bearer secret' };
  assert.equal(requestToken(bearerRequest), 'secret');
  assert.equal(requestMatchesToken(bearerRequest, 'secret'), true);
  assert.equal(requestMatchesToken({ body: { token: 'secret' }, get: () => '' }, 'secret'), true);
  assert.equal(authorizationMatchesToken(bearerRequest, 'secret'), true);
  assert.equal(authorizationMatchesToken({ body: { token: 'secret' }, get: () => '' }, 'secret'), false);
  assert.equal(tokenMatches('', ''), false);
  assert.equal(tokenMatches('secret', 'wrong'), false);
});

test('keeps processed client emails unread while persisting a separate processing marker', async () => {
  const calls = [];
  const client = {
    async messageFlagsAdd(uid, flags) { calls.push(['add', uid, flags]); },
    async messageFlagsRemove(uid, flags) { calls.push(['remove', uid, flags]); },
  };

  assert.deepEqual(unreadUnprocessedMailSearch(), { seen: false, answered: false });
  await markMailProcessedAndUnread(client, 125);
  assert.deepEqual(calls, [
    ['add', 125, [MAIL_PROCESSED_FLAG]],
    ['remove', 125, ['\\Seen']],
  ]);
});

test('falls back to seen when an IMAP server rejects the standard processing flag', async () => {
  const calls = [];
  const client = {
    async messageFlagsAdd(uid, flags) {
      calls.push(['add', uid, flags]);
      if (flags.includes(MAIL_PROCESSED_FLAG)) throw new Error('flag unsupported');
    },
    async messageFlagsRemove() { throw new Error('must not remove seen'); },
  };

  const result = await markMailProcessedAndUnread(client, 126);
  assert.equal(result.keptUnread, false);
  assert.deepEqual(calls, [
    ['add', 126, [MAIL_PROCESSED_FLAG]],
    ['add', 126, ['\\Seen']],
  ]);
});

test('keeps an email unread when CRM already has a durable processing marker', async () => {
  const calls = [];
  const client = {
    async messageFlagsAdd(uid, flags) {
      calls.push(['add', uid, flags]);
      if (flags.includes(MAIL_PROCESSED_FLAG)) throw new Error('flag unsupported');
    },
    async messageFlagsRemove(uid, flags) { calls.push(['remove', uid, flags]); },
  };

  const result = await markMailProcessedAndUnread(client, 127, { durableProcessedMarker: true });
  assert.equal(result.keptUnread, true);
  assert.deepEqual(calls, [
    ['add', 127, [MAIL_PROCESSED_FLAG]],
    ['remove', 127, ['\\Seen']],
  ]);
});

test('never marks strict unread mail as seen when the IMAP marker cannot be persisted', async () => {
  const calls = [];
  const client = {
    async messageFlagsAdd(uid, flags) {
      calls.push(['add', uid, flags]);
      if (flags.includes(MAIL_PROCESSED_FLAG)) throw new Error('flag unsupported');
    },
    async messageFlagsRemove(uid, flags) {
      calls.push(['remove', uid, flags]);
      throw new Error('remove failed');
    },
  };

  const result = await markMailProcessedAndUnread(client, 128, { durableProcessedMarker: true, neverMarkSeen: true });
  assert.equal(result.keptUnread, true);
  assert.deepEqual(calls, [
    ['add', 128, [MAIL_PROCESSED_FLAG]],
    ['remove', 128, ['\\Seen']],
  ]);
});
