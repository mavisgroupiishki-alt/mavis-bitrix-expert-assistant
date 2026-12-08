'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeNpsText(value) {
  return String(value || '')
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

function isExcludedNpsService(value) {
  const service = normalizeNpsText(value);
  return [
    'аттестация специалиста',
    'аттестация спеца',
    'аттестация спец',
    'подбор специалиста',
    'подбор спеца',
    'подбор совместителя',
  ].some((excluded) => service === excluded || (service.startsWith(excluded) && /^\s*[—,(-]/.test(service.slice(excluded.length))));
}

function npsDate(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const direct = new Date(text);
  if (!Number.isNaN(direct.getTime())) return direct;
  const parts = text.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/);
  if (!parts) return null;
  const year = Number(parts[3].length === 2 ? `20${parts[3]}` : parts[3]);
  const parsed = new Date(year, Number(parts[2]) - 1, Number(parts[1]));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isEarlyNpsStage(stageName) {
  const stage = normalizeNpsText(stageName).replace(/^\d+\.?\s*/, '');
  return [
    'на распределении',
    'не распределенные',
    'не распределенные сделки',
    'эксперт назначен',
    'сбор информации',
    'заявка подана',
    'подбор',
    'обучение',
  ].some((label) => stage === label || stage.startsWith(`${label} `));
}

function isSuccessfulNpsDeal(deal) {
  return String(deal && deal.STAGE_SEMANTIC_ID || '').toUpperCase() === 'S';
}

function shouldWaitForActiveDeal({ expectedCloseDate, stageName, now = new Date(), windowDays = 30 }) {
  const expected = npsDate(expectedCloseDate);
  if (expected) {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const lastWaitDay = new Date(today.getTime() + Number(windowDays) * DAY_MS);
    return expected.getTime() <= lastWaitDay.getTime();
  }
  return !isEarlyNpsStage(stageName);
}

function npsClosedBlock(deals, currentCloseDate, windowDays = 30) {
  const currentDate = npsDate(currentCloseDate);
  if (!currentDate) return [];
  const cutoff = currentDate.getTime() - Number(windowDays) * DAY_MS;
  return deals
    .filter((deal) => {
      const closed = npsDate(deal.closeDate || deal.CLOSEDATE || deal.DATE_MODIFY);
      return closed && closed.getTime() >= cutoff && closed.getTime() <= currentDate.getTime();
    })
    .sort((a, b) => npsDate(a.closeDate || a.CLOSEDATE || a.DATE_MODIFY) - npsDate(b.closeDate || b.CLOSEDATE || b.DATE_MODIFY));
}

function npsBlockMarker(companyId, expertId, deals) {
  const ids = deals.map((deal) => String(deal.ID || deal.id)).filter(Boolean).sort((a, b) => Number(a) - Number(b));
  return `[MAVIS_NPS_BLOCK] company=${companyId} expert=${expertId} deals=${ids.join(',')}`;
}

function npsTaskTitle(companyName, deals) {
  const services = [...new Set(deals.map((deal) => String(deal.service || deal.SERVICE || '').trim()).filter(Boolean))];
  return `NPS ${companyName || 'компания не указана'}${services.length ? ` — ${services.join(', ')}` : ''}`;
}

function npsBlockOverlaps(existingText, companyId, expertId, deals) {
  const ids = new Set(deals.map((deal) => String(deal.ID || deal.id)).filter(Boolean));
  const markers = String(existingText || '').matchAll(/\[MAVIS_NPS_BLOCK\]\s+company=(\S+)\s+expert=(\S+)\s+deals=([0-9,]+)/g);
  for (const marker of markers) {
    if (marker[1] !== String(companyId) || marker[2] !== String(expertId)) continue;
    if (marker[3].split(',').some((id) => ids.has(id))) return true;
  }
  return false;
}

module.exports = {
  DAY_MS,
  isEarlyNpsStage,
  isExcludedNpsService,
  isSuccessfulNpsDeal,
  npsBlockMarker,
  npsBlockOverlaps,
  npsClosedBlock,
  npsDate,
  npsTaskTitle,
  normalizeNpsText,
  shouldWaitForActiveDeal,
};
