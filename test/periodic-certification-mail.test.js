'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  attachmentCompanyHints,
  createPeriodicCertificationImporter,
  isPeriodicCertificationMail,
  mailRecipientAddresses,
  periodicCertificationDealTitle,
  periodicCertificationMarker,
} = require('../periodic-certification-mail');

test('recognizes only the BCCSM periodic-certification template', () => {
  assert.equal(isPeriodicCertificationMail({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
  }), true);
  assert.equal(isPeriodicCertificationMail({
    sender: 'other@example.com',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
  }), false);
  assert.equal(isPeriodicCertificationMail({
    sender: 'bscsm@mail.ru',
    subject: 'Документы',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
  }), false);
});

test('returns customer recipient addresses without sender addresses', () => {
  assert.deepEqual(mailRecipientAddresses({
    to: { value: [{ address: 'SK.Nars@mail.ru' }] },
    cc: { value: [{ address: 'mavis.group@mail.ru' }, { address: 'client@example.com' }] },
  }, 'mavis.group@mail.ru'), ['sk.nars@mail.ru', 'client@example.com']);
});

test('extracts only a filename company segment used by BCCSM', () => {
  assert.deepEqual(attachmentCompanyHints(['1877 - СК Нарс - о ПС.pdf']), ['СК Нарс']);
  assert.deepEqual(attachmentCompanyHints(['Сертификация СМК (9001).rar']), []);
});

test('uses the requested title and stable message marker', () => {
  assert.equal(periodicCertificationDealTitle('СК Нарс'), 'ВАЖНО периодика ИСО СУОТ с почты "СК Нарс"');
  assert.equal(periodicCertificationMarker('email:<one>'), '[MAVIS_PERIODIC_CERTIFICATION_MAIL] message=email:<one>');
});

test('creates one Sales deal for a uniquely matched recipient company', async () => {
  const calls = [];
  const importer = createPeriodicCertificationImporter({
    config: { categoryId: 0, stageId: 'NEW', sender: 'bscsm@mail.ru' },
    bitrixRestCall: async (method, params) => {
      calls.push({ method, params });
      if (method === 'crm.company.get') return { ID: '17', TITLE: 'СК Нарс' };
      if (method === 'crm.deal.add') return '42';
      throw new Error(`unexpected call ${method}`);
    },
    bitrixRestList: async (method) => {
      if (method === 'crm.contact.list') return [{ ID: '15', COMPANY_ID: '17', EMAIL: [{ VALUE: 'sk.nars@mail.ru' }] }];
      if (method === 'crm.company.list') return [];
      if (method === 'crm.deal.list') return [];
      throw new Error(`unexpected list ${method}`);
    },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    parsed: { to: { value: [{ address: 'sk.nars@mail.ru' }] } },
    attachments: [],
    externalId: 'email:<one>',
    mailboxAddress: 'mavis.group@mail.ru',
  });

  assert.deepEqual(result, { matched: true, processed: true, action: 'created', dealId: '42' });
  const created = calls.find((call) => call.method === 'crm.deal.add');
  assert.equal(created.params.fields.TITLE, 'ВАЖНО периодика ИСО СУОТ с почты "СК Нарс"');
  assert.equal(created.params.fields.CATEGORY_ID, 0);
  assert.equal(created.params.fields.STAGE_ID, 'NEW');
  assert.equal(created.params.fields.COMPANY_ID, '17');
  assert.equal(created.params.fields.CONTACT_ID, '15');
  assert.match(created.params.fields.COMMENTS, /MAVIS_PERIODIC_CERTIFICATION_MAIL/);
});

test('does not create a deal when recipient emails identify multiple companies even if an attachment has a company hint', async () => {
  let created = false;
  const importer = createPeriodicCertificationImporter({
    config: { categoryId: 0, stageId: 'NEW', sender: 'bscsm@mail.ru' },
    bitrixRestCall: async (method, params) => {
      if (method === 'crm.company.get') return { ID: params.id, TITLE: `Компания ${params.id}` };
      if (method === 'crm.deal.add') { created = true; return '42'; }
      throw new Error(`unexpected call ${method}`);
    },
    bitrixRestList: async (method, params) => {
      if (method === 'crm.contact.list') return [{ ID: params.filter.EMAIL === 'one@example.com' ? '1' : '2', COMPANY_ID: params.filter.EMAIL === 'one@example.com' ? '11' : '22' }];
      if (method === 'crm.company.list' && params.filter['~TITLE']) return [{ ID: '22', TITLE: 'Компания Два' }];
      if (method === 'crm.company.list' || method === 'crm.deal.list') return [];
      throw new Error(`unexpected list ${method}`);
    },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    parsed: { to: { value: [{ address: 'one@example.com' }] }, cc: { value: [{ address: 'two@example.com' }] } },
    attachments: [{ filename: '1877 - Компания Два - о ПС.pdf' }],
    externalId: 'email:<ambiguous>',
  });

  assert.deepEqual(result, { matched: true, processed: false, reason: 'company-not-unique' });
  assert.equal(created, false);
});

test('does not create a deal from conflicting attachment company hints', async () => {
  let created = false;
  const importer = createPeriodicCertificationImporter({
    bitrixRestCall: async (method) => {
      if (method === 'crm.deal.add') { created = true; return '42'; }
      throw new Error(`unexpected call ${method}`);
    },
    bitrixRestList: async (method, params) => {
      if (method === 'crm.contact.list') return [];
      if (method === 'crm.company.list' && params.filter['~TITLE'] === 'альфа') return [{ ID: '1', TITLE: 'Альфа' }];
      if (method === 'crm.company.list' && params.filter['~TITLE'] === 'бета') return [{ ID: '2', TITLE: 'Бета' }];
      if (method === 'crm.company.list' || method === 'crm.deal.list') return [];
      throw new Error(`unexpected list ${method}`);
    },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    parsed: { to: { value: [{ address: 'unknown@example.com' }] } },
    attachments: [{ filename: '1877 - Альфа - о ПС.pdf' }, { filename: '1878 - Бета - о ПС.pdf' }],
    externalId: 'email:<conflict>',
  });

  assert.deepEqual(result, { matched: true, processed: false, reason: 'company-not-unique' });
  assert.equal(created, false);
});

test('uses Bitrix origin fields to find a duplicate without scanning company deals', async () => {
  let created = false;
  const calls = [];
  const importer = createPeriodicCertificationImporter({
    bitrixRestCall: async (method, params) => {
      calls.push({ method, params });
      if (method === 'crm.company.get') return { ID: '17', TITLE: 'СК Нарс' };
      if (method === 'crm.deal.add') { created = true; return '42'; }
      throw new Error(`unexpected call ${method}`);
    },
    bitrixRestList: async (method) => {
      if (method === 'crm.contact.list') return [{ ID: '15', COMPANY_ID: '17', EMAIL: [{ VALUE: 'sk.nars@mail.ru' }] }];
      if (method === 'crm.company.list') return [];
      if (method === 'crm.deal.list') return [{ ID: '99' }];
      throw new Error(`unexpected list ${method}`);
    },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    parsed: { to: { value: [{ address: 'sk.nars@mail.ru' }] } },
    attachments: [],
    externalId: 'email:<duplicate>',
  });

  assert.deepEqual(result, { matched: true, processed: true, action: 'duplicate', dealId: '99' });
  assert.equal(created, false);
  assert.deepEqual(calls.find((call) => call.method === 'crm.deal.add'), undefined);
});

test('does not create a deal from conflicting company names extracted from attachments', async () => {
  let created = false;
  const importer = createPeriodicCertificationImporter({
    analyzeAttachmentCompany: async (attachment) => ({ company: attachment.company, confidence: 'high' }),
    bitrixRestCall: async (method) => {
      if (method === 'crm.deal.add') { created = true; return '42'; }
      throw new Error(`unexpected call ${method}`);
    },
    bitrixRestList: async (method, params) => {
      if (method === 'crm.contact.list' || (method === 'crm.company.list' && params.filter.EMAIL)) return [];
      if (method === 'crm.company.list' && params.filter['~TITLE'] === 'альфа') return [{ ID: '1', TITLE: 'Альфа' }];
      if (method === 'crm.company.list' && params.filter['~TITLE'] === 'бета') return [{ ID: '2', TITLE: 'Бета' }];
      if (method === 'crm.deal.list') return [];
      throw new Error(`unexpected list ${method}`);
    },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    parsed: { to: { value: [{ address: 'unknown@example.com' }] } },
    attachments: [{ filename: 'first.pdf', company: 'Альфа' }, { filename: 'second.pdf', company: 'Бета' }],
    externalId: 'email:<content-conflict>',
  });

  assert.deepEqual(result, { matched: true, processed: false, reason: 'company-not-unique' });
  assert.equal(created, false);
});

test('does not create a deal when recipient and attachment content identify different companies', async () => {
  let created = false;
  const importer = createPeriodicCertificationImporter({
    analyzeAttachmentCompany: async () => ({ company: 'Бета', confidence: 'high' }),
    bitrixRestCall: async (method, params) => {
      if (method === 'crm.company.get') return { ID: params.id, TITLE: 'Альфа' };
      if (method === 'crm.deal.add') { created = true; return '42'; }
      throw new Error(`unexpected call ${method}`);
    },
    bitrixRestList: async (method, params) => {
      if (method === 'crm.contact.list') return [{ ID: '15', COMPANY_ID: '1', EMAIL: [{ VALUE: 'alpha@example.com' }] }];
      if (method === 'crm.company.list' && params.filter.EMAIL) return [];
      if (method === 'crm.company.list' && params.filter['~TITLE'] === 'бета') return [{ ID: '2', TITLE: 'Бета' }];
      if (method === 'crm.deal.list') return [];
      throw new Error(`unexpected list ${method}`);
    },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    parsed: { to: { value: [{ address: 'alpha@example.com' }] } },
    attachments: [{ filename: 'generic.pdf' }],
    externalId: 'email:<recipient-content-conflict>',
  });

  assert.deepEqual(result, { matched: true, processed: false, reason: 'company-not-unique' });
  assert.equal(created, false);
});

test('leaves a templated email without Message-ID for manual handling', async () => {
  const importer = createPeriodicCertificationImporter({
    bitrixRestCall: async () => { throw new Error('must not call Bitrix'); },
    bitrixRestList: async () => { throw new Error('must not call Bitrix'); },
  });

  const result = await importer.process({
    sender: 'bscsm@mail.ru',
    subject: 'О проведении повторной сертификации системы менеджмента!',
    text: 'Срок действия Вашего сертификата соответствия на систему менеджмента истекает.',
    externalId: '',
  });

  assert.deepEqual(result, { matched: true, processed: false, reason: 'missing-message-id' });
});
