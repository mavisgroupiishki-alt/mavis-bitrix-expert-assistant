'use strict';

function salesContextAutoStartAt(value) {
  const raw = String(value || '').trim();
  return raw && Number.isFinite(Date.parse(raw)) ? raw : '';
}

function salesContextAutoDealIds(deals, deferredUntil, now = Date.now()) {
  const seen = new Set();
  return (Array.isArray(deals) ? deals : []).map((deal) => String(deal && deal.ID || '').trim())
    .filter((id) => /^\d+$/.test(id))
    .filter((id) => !seen.has(id) && seen.add(id))
    .filter((id) => Number(deferredUntil && deferredUntil.get(id) || 0) <= now);
}

module.exports = { salesContextAutoDealIds, salesContextAutoStartAt };
