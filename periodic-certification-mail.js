'use strict';

const PERIODIC_CERTIFICATION_MARKER = 'MAVIS_PERIODIC_CERTIFICATION_MAIL';

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isPeriodicCertificationMail({ sender, subject, text, expectedSender = 'bscsm@mail.ru' } = {}) {
  const normalizedSubject = String(subject || '').replace(/\s+/g, ' ').toLowerCase();
  const normalizedText = String(text || '').replace(/\s+/g, ' ').toLowerCase();
  return normalizeEmail(sender) === normalizeEmail(expectedSender)
    && normalizedSubject.includes('о проведении повторной сертификации')
    && normalizedText.includes('срок действия')
    && normalizedText.includes('сертификата соответствия')
    && normalizedText.includes('систем')
    && normalizedText.includes('менеджмента');
}

function mailRecipientAddresses(parsed, mailboxAddress = '') {
  const mailbox = normalizeEmail(mailboxAddress);
  const recipients = [];
  for (const field of [parsed && parsed.to, parsed && parsed.cc]) {
    for (const item of (field && Array.isArray(field.value) ? field.value : [])) {
      const email = normalizeEmail(item && item.address);
      if (email && email !== mailbox && !recipients.includes(email)) recipients.push(email);
    }
  }
  return recipients;
}

function attachmentCompanyHints(fileNames = []) {
  const hints = new Set();
  for (const fileName of Array.isArray(fileNames) ? fileNames : []) {
    const baseName = String(fileName || '').replace(/\.[^.]+$/, '').trim();
    const match = baseName.match(/^\s*\d{2,}\s*[-–—]\s*([^\n–—-]{2,120}?)\s*[-–—]\s*(?:о\s*пс|о\s*повторн(?:ой|ую)\s*сертификац\w*).*$/iu);
    const name = match && String(match[1] || '').replace(/\s+/g, ' ').trim();
    if (name) hints.add(name);
  }
  return [...hints];
}

function periodicCertificationDealTitle(companyName) {
  return `ВАЖНО периодика ИСО СУОТ с почты "${String(companyName || '').trim()}"`;
}

function periodicCertificationMarker(externalId) {
  return `[${PERIODIC_CERTIFICATION_MARKER}] message=${String(externalId || '').trim()}`;
}

function normalizeCompanyName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\b(ооо|оао|зао|чтуп|чуп|уп|ип|общество с ограниченной ответственностью|частное предприятие)\b/giu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

function matchesEmail(values, email) {
  return (Array.isArray(values) ? values : []).some((value) =>
    normalizeEmail(value && value.VALUE) === normalizeEmail(email)
  );
}

function createPeriodicCertificationImporter({
  bitrixRestCall,
  bitrixRestList,
  analyzeAttachmentCompany,
  config = {},
} = {}) {
  if (typeof bitrixRestCall !== 'function' || typeof bitrixRestList !== 'function') {
    throw new Error('Для импорта периодики нужны Bitrix REST-обёртки.');
  }
  const categoryId = Number(config.categoryId ?? 0);
  const stageId = String(config.stageId || 'NEW');
  const expectedSender = String(config.sender || 'bscsm@mail.ru');

  async function companyById(companyId) {
    const company = await bitrixRestCall('crm.company.get', { id: companyId });
    return company && company.ID ? company : null;
  }

  async function companyCandidatesForEmail(email) {
    const candidates = [];
    const contacts = await bitrixRestList('crm.contact.list', {
      filter: { EMAIL: email },
      select: ['ID', 'COMPANY_ID', 'EMAIL'],
    }, 20);
    for (const contact of contacts) {
      if (!contact || !contact.COMPANY_ID || (Array.isArray(contact.EMAIL) && !matchesEmail(contact.EMAIL, email))) continue;
      candidates.push({ companyId: String(contact.COMPANY_ID), contactId: String(contact.ID || '') });
    }

    const companies = await bitrixRestList('crm.company.list', {
      filter: { EMAIL: email },
      select: ['ID', 'TITLE', 'EMAIL'],
    }, 20);
    for (const company of companies) {
      if (!company || !company.ID || (Array.isArray(company.EMAIL) && !matchesEmail(company.EMAIL, email))) continue;
      candidates.push({ companyId: String(company.ID), contactId: '' });
    }
    return candidates;
  }

  async function resolveCompanyByRecipients(recipientEmails) {
    const candidates = [];
    for (const email of recipientEmails) candidates.push(...await companyCandidatesForEmail(email));
    const companyIds = [...new Set(candidates.map((candidate) => candidate.companyId).filter(Boolean))];
    if (!companyIds.length) return { status: 'unresolved' };
    if (companyIds.length > 1) return { status: 'ambiguous' };
    const company = await companyById(companyIds[0]);
    if (!company) return { status: 'unresolved' };
    const candidate = candidates.find((item) => item.companyId === companyIds[0] && item.contactId) || candidates[0];
    return { status: 'resolved', company, contactId: candidate.contactId || '' };
  }

  async function resolveCompanyByName(companyName) {
    const normalized = normalizeCompanyName(companyName);
    if (!normalized) return { status: 'unresolved' };
    const companies = await bitrixRestList('crm.company.list', {
      filter: { '~TITLE': normalized },
      select: ['ID', 'TITLE'],
    }, 50);
    const exact = companies.filter((company) => normalizeCompanyName(company && company.TITLE) === normalized);
    if (!exact.length) return { status: 'unresolved' };
    if (exact.length > 1) return { status: 'ambiguous' };
    return { status: 'resolved', company: exact[0], contactId: '' };
  }

  async function resolveCompany({ parsed, mailboxAddress, attachments }) {
    const recipients = await resolveCompanyByRecipients(mailRecipientAddresses(parsed, mailboxAddress));
    if (recipients.status === 'ambiguous') return recipients;

    const filenameMatches = [];
    for (const hint of attachmentCompanyHints((attachments || []).map((attachment) => attachment && attachment.filename))) {
      const resolved = await resolveCompanyByName(hint);
      if (resolved.status === 'ambiguous') return resolved;
      if (resolved.status === 'resolved') filenameMatches.push(resolved);
    }
    const filenameCompanyIds = [...new Set(filenameMatches.map((item) => String(item.company.ID)))];
    if (filenameCompanyIds.length > 1) return { status: 'ambiguous' };

    const deterministicMatches = [recipients, ...filenameMatches].filter((item) => item.status === 'resolved');
    const deterministicCompanyIds = [...new Set(deterministicMatches.map((item) => String(item.company.ID)))];
    if (deterministicCompanyIds.length > 1) return { status: 'ambiguous' };

    const contentMatches = [];
    if (typeof analyzeAttachmentCompany === 'function') {
      for (const attachment of attachments || []) {
        const analysis = await analyzeAttachmentCompany(attachment);
        if (!analysis || !analysis.company || analysis.confidence === 'low') continue;
        const resolved = await resolveCompanyByName(analysis.company);
        if (resolved.status === 'ambiguous') return resolved;
        if (resolved.status === 'resolved') contentMatches.push(resolved);
      }
    }
    const contentCompanyIds = [...new Set(contentMatches.map((item) => String(item.company.ID)))];
    if (contentCompanyIds.length > 1) return { status: 'ambiguous' };
    const allMatches = [...deterministicMatches, ...contentMatches];
    const allCompanyIds = [...new Set(allMatches.map((item) => String(item.company.ID)))];
    if (allCompanyIds.length > 1) return { status: 'ambiguous' };
    return allMatches[0] || { status: 'unresolved' };
  }

  async function process({ sender, subject, text, parsed, attachments, externalId, mailboxAddress } = {}) {
    if (!isPeriodicCertificationMail({ sender, subject, text, expectedSender })) return { matched: false, processed: false };
    const marker = periodicCertificationMarker(externalId);
    if (!String(externalId || '').trim()) return { matched: true, processed: false, reason: 'missing-message-id' };

    const resolved = await resolveCompany({ parsed, mailboxAddress, attachments });
    if (resolved.status !== 'resolved' || !resolved.company || !resolved.company.ID) {
      return { matched: true, processed: false, reason: 'company-not-unique' };
    }

    const existing = await bitrixRestList('crm.deal.list', {
      filter: { ORIGINATOR_ID: PERIODIC_CERTIFICATION_MARKER, ORIGIN_ID: String(externalId) },
      select: ['ID'],
      order: { ID: 'ASC' },
    }, 2);
    const duplicate = existing[0];
    if (duplicate) return { matched: true, processed: true, action: 'duplicate', dealId: String(duplicate.ID) };

    const companyName = String(resolved.company.TITLE || '').trim();
    if (!companyName) return { matched: true, processed: false, reason: 'company-without-title' };
    const created = await bitrixRestCall('crm.deal.add', { fields: {
      TITLE: periodicCertificationDealTitle(companyName),
      CATEGORY_ID: categoryId,
      STAGE_ID: stageId,
      COMPANY_ID: String(resolved.company.ID),
      ...(resolved.contactId ? { CONTACT_ID: resolved.contactId } : {}),
      ORIGINATOR_ID: PERIODIC_CERTIFICATION_MARKER,
      ORIGIN_ID: String(externalId),
      COMMENTS: `${marker}\nИсточник: письмо БГЦСМ о повторной сертификации.\nОтправитель: ${normalizeEmail(sender)}.\nТема: ${String(subject || '').trim()}`,
    } });
    const dealId = String(created && (created.ID || created.id) || created || '');
    if (!dealId) throw new Error('Bitrix24 не вернул ID созданной сделки по периодике.');
    return { matched: true, processed: true, action: 'created', dealId };
  }

  return { process };
}

module.exports = {
  PERIODIC_CERTIFICATION_MARKER,
  attachmentCompanyHints,
  createPeriodicCertificationImporter,
  isPeriodicCertificationMail,
  mailRecipientAddresses,
  periodicCertificationDealTitle,
  periodicCertificationMarker,
};
