'use strict';

const SALES_CONTEXT_TAG = '[MAVIS_SALES_CONTEXT]';

function normalizeText(value) {
  return String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function transcriptLooksUnusable(value) {
  const text = normalizeText(value).toLowerCase().replace(/ё/g, 'е');
  if (text.length < 30) return true;
  if (/^(продолжение следует|спасибо за просмотр|субтитры|конец записи)[.!…\s-]*$/i.test(text)) return true;
  if (/продолжение следует/i.test(text) && text.length < 120) return true;
  const words = text.split(/\s+/).filter(Boolean);
  return words.length >= 6 && new Set(words).size <= 2;
}

function isCallActivity(activity = {}) {
  const typeId = String(activity.TYPE_ID || activity.typeId || '');
  const provider = String(activity.PROVIDER_ID || activity.providerId || '').toLowerCase();
  const text = String([activity.SUBJECT, activity.DESCRIPTION, activity.PROVIDER_TYPE_ID].filter(Boolean).join(' ')).toLowerCase();
  return typeId === '2' || provider.includes('call') || provider.includes('voximplant') ||
    provider.includes('asterisk') || provider.includes('zruchna') || provider.includes('telephony') || /звон|call|телеф/.test(text);
}

function builtInTranscriptCandidates(activity = {}) {
  const candidates = [];
  const seen = new Set();
  const push = (value, path) => {
    if (typeof value !== 'string') return;
    const text = normalizeText(value);
    if (transcriptLooksUnusable(text) || /^https?:\/\//i.test(text)) return;
    const key = text.slice(0, 500);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ text, path, truncated: false });
  };
  const walk = (value, path = '') => {
    if (!value || typeof value !== 'object') return;
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = path ? `${path}.${key}` : key;
      if (typeof nested === 'string' && /(transcript|speech|recogn)/i.test(key)) push(nested, nextPath);
      else if (nested && typeof nested === 'object') walk(nested, nextPath);
    }
  };
  walk(activity);
  return candidates;
}

function activityTextCandidate(activity = {}) {
  const values = [activity.DESCRIPTION, activity.COMMENT, activity.TEXT, activity.description, activity.comment, activity.text];
  return values.map(normalizeText).find((text) => !transcriptLooksUnusable(text) && !/^https?:\/\//i.test(text)) || '';
}

function callSource(activity = {}) {
  const candidates = builtInTranscriptCandidates(activity);
  const best = candidates[0] || null;
  const activityText = activityTextCandidate(activity);
  return {
    id: String(activity.ID || activity.id || ''),
    subject: normalizeText(activity.SUBJECT || activity.subject || '') || 'Звонок без темы',
    date: String(activity.END_TIME || activity.START_TIME || activity.CREATED || activity.DATE_CREATE || activity.DEADLINE || ''),
    transcript: best ? best.text : '',
    transcriptPath: best ? best.path : '',
    transcriptTruncated: Boolean(best && best.truncated),
    status: best ? 'transcribed' : 'missing_transcript',
    activityText: best ? '' : activityText,
    activityTextTruncated: false,
  };
}

function serializeSalesContextMarker(snapshot) {
  return `${SALES_CONTEXT_TAG}:${JSON.stringify(snapshot)}`;
}

function parseSalesContextMarker(value) {
  const text = String(value || '');
  const start = text.indexOf(`${SALES_CONTEXT_TAG}:`);
  if (start < 0) return null;
  const json = text.slice(start + SALES_CONTEXT_TAG.length + 1).trim();
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function findSalesContextSnapshot(comments = [], salesDealId = '') {
  const expected = String(salesDealId || '');
  for (const comment of comments) {
    const snapshot = parseSalesContextMarker(comment && (comment.COMMENT || comment.TEXT || comment.comment || ''));
    if (!snapshot) continue;
    if (!expected || String(snapshot.salesDealId || '') === expected) return snapshot;
  }
  return null;
}

module.exports = {
  SALES_CONTEXT_TAG,
  activityTextCandidate,
  builtInTranscriptCandidates,
  callSource,
  findSalesContextSnapshot,
  isCallActivity,
  normalizeText,
  parseSalesContextMarker,
  serializeSalesContextMarker,
  transcriptLooksUnusable,
};
