# Periodic Certification Mail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create one Sales deal in the New stage for each verified periodic ISO/SUOT certification email from BCCSM, while keeping all mail unread.

**Architecture:** Add a small pure module that recognizes the fixed mail template, extracts customer recipient addresses and conservative company-name hints from attachment names. The IMAP loop will invoke an isolated CRM importer before existing generic document processing; it will resolve exactly one company by recipient email, then by a unique attachment/PDF hint, create a deduplicated deal, and mark only the matched message processed while leaving it unread.

**Tech Stack:** Node.js 18, node:test, ImapFlow, mailparser, Bitrix24 REST.

## Global Constraints

- Match only mail from `bscsm@mail.ru` with the periodic-certification subject and body markers.
- Create deals only in category `0`, stage `NEW`.
- Deal title must be `ВАЖНО периодика ИСО СУОТ с почты "<компания>"`.
- Do not set `\\Seen` on a matching or non-matching email; use the existing Answered marker only after a successful/duplicate match.
- Do not create a deal if the company cannot be uniquely resolved.

---

### Task 1: Define and test deterministic recognition

**Files:**
- Create: `periodic-certification-mail.js`
- Create: `test/periodic-certification-mail.test.js`

**Interfaces:**
- Produces: `isPeriodicCertificationMail`, `mailRecipientAddresses`, `attachmentCompanyHints`, `periodicCertificationDealTitle`, and `periodicCertificationMarker`.
- Consumes: parsed Mailparser fields (`from`, `to`, `cc`, `subject`, `text`, `attachments`, `messageId`).

- [ ] **Step 1: Write failing tests**

```js
assert.equal(isPeriodicCertificationMail({
  sender: 'bscsm@mail.ru',
  subject: 'О проведении повторной сертификации системы менеджмента!',
  text: 'срок действия Вашего сертификата соответствия на систему менеджмента истекает',
}), true);
assert.equal(isPeriodicCertificationMail({ sender: 'other@example.com', subject: 'О проведении повторной сертификации', text: 'срок действия сертификата' }), false);
assert.deepEqual(attachmentCompanyHints(['1877 - СК Нарс - о ПС.pdf']), ['СК Нарс']);
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `node --test test/periodic-certification-mail.test.js`

Expected: failure because the module is absent.

- [ ] **Step 3: Implement the pure helpers**

```js
function periodicCertificationDealTitle(companyName) {
  return `ВАЖНО периодика ИСО СУОТ с почты "${String(companyName || '').trim()}"`;
}
```

Require exact sender plus both subject/body markers, normalize recipient addresses, and extract only the middle segment of attachment names that have a numeric prefix and dash-delimited company name.

- [ ] **Step 4: Run the focused test and verify it passes**

Run: `node --test test/periodic-certification-mail.test.js`

Expected: PASS.

### Task 2: Import matching emails into Sales safely

**Files:**
- Modify: `server.js: imports, config, processIncomingEmails`
- Modify: `test/periodic-certification-mail.test.js`

**Interfaces:**
- Consumes: helpers from `periodic-certification-mail.js`, `bitrixRestCall`, `bitrixRestList`, existing `analyzeDocumentWithVisionForCompany`, and `markMailProcessedAndUnread`.
- Produces: `processPeriodicCertificationMail` returning `{ matched, processed, dealId?, reason? }`.

- [ ] **Step 1: Write failing CRM-flow tests**

```js
assert.equal(await processPeriodicCertificationMail({
  sender: 'bscsm@mail.ru', subject, text, recipientEmails: ['sk.nars@mail.ru'], externalId: 'email:<one>', attachments: [],
}), { matched: true, processed: true, dealId: '42', action: 'created' });
assert.equal(created.fields.TITLE, 'ВАЖНО периодика ИСО СУОТ с почты "СК Нарс"');
assert.equal(created.fields.CATEGORY_ID, 0);
assert.equal(created.fields.STAGE_ID, 'NEW');
```

Also cover ambiguous and unresolved companies: both must return `processed: false` and must not call `crm.deal.add`.

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `node --test test/periodic-certification-mail.test.js`

Expected: failure because the CRM importer is absent.

- [ ] **Step 3: Implement minimal CRM resolution and deduplication**

Use exact recipient-email matches in `crm.contact.list` and `crm.company.list`; accept only one company ID. If absent, use a unique attachment-name hint, then the existing attachment company analysis. Store `[MAVIS_PERIODIC_CERTIFICATION_MAIL] message=<id>` in the deal `COMMENTS` and reject a matching existing marker before creating a deal.

- [ ] **Step 4: Put the importer before generic email handling**

```js
const periodic = await processPeriodicCertificationMail({ /* parsed mail */ });
if (periodic.matched) {
  if (periodic.processed) await markMailProcessedAndUnread(client, uid, { durableProcessedMarker: true });
  continue;
}
```

This short-circuit prevents the generic document route from changing the matched email. Non-matching emails continue unchanged and are never explicitly marked read by this feature.

- [ ] **Step 5: Run focused tests and the full suite**

Run: `node --test test/periodic-certification-mail.test.js && npm test`

Expected: PASS.

### Task 3: Document deployment knobs

**Files:**
- Modify: `README.md`

**Interfaces:**
- Documents: `PERIODIC_CERTIFICATION_MAIL_ENABLED`.

- [ ] **Step 1: Add a compact operations section**

State the fixed sender, CRM destination, matching criteria, duplicate marker, and the rule that unresolved emails remain unread and produce no deal.

- [ ] **Step 2: Verify the documented variables against `server.js`**

Run: `rg -n "PERIODIC_CERTIFICATION" README.md server.js`

Expected: each documented variable has one server implementation.
