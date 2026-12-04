'use strict';

function salesContextAutoStartAt(value) {
  const raw = String(value || '').trim();
  return raw && Number.isFinite(Date.parse(raw)) ? raw : '';
}

// The cursor and retry queue are process-local. A restart safely replays from
// the configured start date: existing Bitrix timeline snapshots are the durable
// record and createSalesContextSnapshot checks them before generating anything.
function createSalesContextAutoQueue({ pageSize = 50, batchSize = 8, rescanMs = 30 * 60_000 } = {}) {
  let afterId = 0;
  let lastRescanAt = null;
  let freshCount = 0;
  const complete = new Set();
  const pending = new Map();

  async function run({ listPage, processDeal, now = Date.now, onScanError = () => {} }) {
    const startedAt = now();
    if (lastRescanAt === null) lastRescanAt = startedAt;
    // Do not let a large import enqueue work faster than we can drain it.
    if (freshCount < pageSize * 2) {
      try {
        const deals = await listPage(afterId, pageSize);
        if (!Array.isArray(deals)) throw new Error('Bitrix returned an invalid sales context page');
        const ids = [...new Set(deals.map((deal) => Number(deal?.ID)))].sort((a, b) => a - b);
        if (ids.some((id) => !Number.isSafeInteger(id) || id <= afterId)) {
          throw new Error('Bitrix returned an invalid ID or ignored the sales context cursor');
        }
        for (const id of ids) {
          if (complete.has(id) || pending.has(id)) continue;
          pending.set(id, { retryAt: 0, fresh: true });
          freshCount++;
        }
        if (ids.length) afterId = ids[ids.length - 1];
        // Catch deals moved into Production after their ID was passed. A wrap
        // does not retry completed deals or reset the timers for late links.
        if (deals.length < pageSize && startedAt - lastRescanAt >= rescanMs) {
          afterId = 0;
          lastRescanAt = startedAt;
        }
      } catch (error) {
        onScanError(error);
      }
    }

    let attempts = 0;
    for (const [id, entry] of [...pending]) {
      if (attempts === batchSize) break;
      if (entry.retryAt > now()) continue;
      attempts++;
      // The adapter converts CRM failures and in-flight locks into a retry.
      const result = await processDeal(String(id));
      pending.delete(id);
      if (entry.fresh) freshCount--;
      if (result?.retryMs > 0) {
        pending.set(id, { retryAt: now() + result.retryMs, fresh: false });
      } else {
        complete.add(id);
      }
    }
  }

  return { run };
}

module.exports = { createSalesContextAutoQueue, salesContextAutoStartAt };
