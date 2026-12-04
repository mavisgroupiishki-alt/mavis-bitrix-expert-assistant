/* global BX24 */

const SALES_CONTEXT_TAG = '[MAVIS_SALES_CONTEXT]';
const state = { productionDealId: '', snapshot: null };

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function normalizeText(value) {
  return String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeOptions(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch (_) { return {}; }
}

function placementDealId() {
  let info = {};
  try { info = BX24.placement && BX24.placement.info ? BX24.placement.info() || {} : {}; } catch (_) {}
  const options = normalizeOptions(info.options);
  const posted = normalizeOptions(window.BITRIX_PLACEMENT_OPTIONS);
  const query = new URLSearchParams(window.location.search);
  const candidates = [options.ID, options.id, options.ENTITY_ID, options.DEAL_ID, posted.ID, posted.id, posted.ENTITY_ID, posted.DEAL_ID, query.get('deal_id'), query.get('id')];
  const id = candidates.find((candidate) => /^\d+$/.test(String(candidate || '')));
  return id ? String(id) : '';
}

function bxCall(method, params = {}) {
  return new Promise((resolve, reject) => {
    BX24.callMethod(method, params, (result) => {
      if (result.error()) return reject(new Error(result.error().ex || result.error().description || 'Bitrix API error'));
      resolve(result.data());
    });
  });
}

async function bxList(method, params = {}, limit = 200) {
  const rows = [];
  let start = 0;
  while (rows.length < limit) {
    const page = await bxCall(method, { ...params, start });
    const data = Array.isArray(page) ? page : (page && (page.items || page.result)) || [];
    if (!Array.isArray(data) || !data.length) break;
    rows.push(...data);
    if (data.length < 50) break;
    start += data.length;
  }
  return rows.slice(0, limit);
}

function parseSnapshot(comment) {
  const raw = String(comment && (comment.COMMENT || comment.TEXT || '') || '');
  const index = raw.indexOf(`${SALES_CONTEXT_TAG}:`);
  if (index < 0) return null;
  try {
    const snapshot = JSON.parse(raw.slice(index + SALES_CONTEXT_TAG.length + 1).trim());
    return snapshot && typeof snapshot === 'object' ? snapshot : null;
  } catch (_) { return null; }
}

async function loadSnapshot(productionDealId) {
  const comments = await bxList('crm.timeline.comment.list', {
    filter: { ENTITY_ID: productionDealId, ENTITY_TYPE: 'deal' },
    select: ['ID', 'COMMENT', 'CREATED'],
    order: { ID: 'DESC' },
  });
  return comments.map(parseSnapshot).find(Boolean) || null;
}

function renderList(items, empty = 'Нет') {
  return Array.isArray(items) && items.length
    ? `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
    : `<p class="muted">${escapeHtml(empty)}</p>`;
}

function renderNarrative(paragraphs) {
  const text = Array.isArray(paragraphs) ? paragraphs.filter(Boolean) : [];
  return text.length
    ? text.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')
    : '<p class="muted">ИИ не сформировал текст передачи.</p>';
}

function renderSnapshot(snapshot) {
  const analysis = snapshot.analysis || {};
  const counts = snapshot.sourceCounts || {};
  const cards = (analysis.sections || []).map((section) => `<article class="result-card card-found"><h3>${escapeHtml(section.title)}</h3>${renderList(section.items)}</article>`).join('');
  document.getElementById('caption').textContent = `Снимок передачи создан ${snapshot.createdAt ? new Date(snapshot.createdAt).toLocaleString('ru-RU') : 'без даты'} · сделка продаж ID ${snapshot.salesDealId || '—'}`;
  document.getElementById('context').innerHTML = `
    <section class="result-header">
      <div class="result-header-title"><h3>${escapeHtml(snapshot.salesDealTitle || 'Контекст продажной сделки')}</h3><span class="result-status ${analysis.status === 'ready' ? 'ok' : 'partial'}">${escapeHtml(analysis.status === 'ready' ? 'структурирован' : 'нужна проверка источников')}</span></div>
      <div class="result-grid">
        <div class="result-field"><span>Комментарии продаж</span>${escapeHtml(counts.comments || 0)}</div>
        <div class="result-field"><span>Звонки продаж</span>${escapeHtml(counts.calls || 0)}</div>
        <div class="result-field"><span>Проверено ИИ</span>${escapeHtml(counts.processedCalls || counts.transcribedCalls || 0)}</div>
        <div class="result-field"><span>С распознанной речью</span>${escapeHtml(counts.transcribedCalls || 0)}</div>
      </div>
    </section>
    <article class="result-card card-action"><h3>Краткий контекст</h3>${renderNarrative(analysis.narrative || analysis.summary)}</article>
    ${cards}
    <article class="result-card card-risk"><h3>Риски и расхождения</h3>${renderList(analysis.risks, 'Риски в источниках не выделены.')}</article>
    <article class="result-card card-uncertain"><h3>Что уточнить</h3>${renderList(analysis.openQuestions, 'Открытые вопросы не выделены.')}</article>
    <article class="result-card card-action"><h3>Первый следующий шаг</h3>${renderList(analysis.nextSteps, 'Открыть исходные материалы и подтвердить договорённости.')}</article>
    ${analysis.error ? `<p class="warn">ИИ-анализ сформирован, но требует ручной проверки: ${escapeHtml(analysis.error)}. Первоисточники доступны ниже.</p>` : ''}`;
  document.getElementById('context').classList.remove('hidden');
}

function isCall(activity) {
  const type = String(activity.TYPE_ID || '');
  const provider = String(activity.PROVIDER_ID || '').toLowerCase();
  const text = String([activity.SUBJECT, activity.DESCRIPTION, activity.PROVIDER_TYPE_ID].join(' ')).toLowerCase();
  return type === '2' || /call|voximplant|asterisk|zruchna|telephony/.test(provider) || /звон|call|телеф/.test(text);
}

function embeddedTranscript(activity) {
  let found = '';
  const walk = (value) => {
    if (found || !value || typeof value !== 'object') return;
    Object.entries(value).forEach(([key, nested]) => {
      if (found) return;
      if (typeof nested === 'string' && /(transcript|speech|recogn)/i.test(key)) {
        const text = normalizeText(nested);
        if (text.length >= 30 && !/^https?:\/\//i.test(text)) found = text;
      } else if (nested && typeof nested === 'object') walk(nested);
    });
  };
  walk(activity);
  return found;
}

function activityText(activity) {
  return [activity.DESCRIPTION, activity.COMMENT, activity.TEXT]
    .map(normalizeText)
    .find((text) => text.length >= 30 && !/^https?:\/\//i.test(text)) || '';
}

async function loadSources(snapshot) {
  const salesDealId = String(snapshot.salesDealId || '');
  if (!salesDealId) return;
  const [comments, activities] = await Promise.all([
    bxList('crm.timeline.comment.list', { filter: { ENTITY_ID: salesDealId, ENTITY_TYPE: 'deal' }, select: ['ID', 'COMMENT', 'CREATED'], order: { ID: 'ASC' } }, Number.MAX_SAFE_INTEGER),
    bxList('crm.activity.list', { filter: { OWNER_ID: salesDealId, OWNER_TYPE_ID: 2 }, select: ['*', 'FILES'], order: { ID: 'ASC' } }, Number.MAX_SAFE_INTEGER),
  ]);
  const commentHtml = comments.length ? comments.map((comment) => `<details class="result-card"><summary><strong>${escapeHtml(comment.CREATED || '')} · комментарий #${escapeHtml(comment.ID || '')}</strong></summary><div class="message-draft">${escapeHtml(normalizeText(comment.COMMENT || comment.TEXT || ''))}</div></details>`).join('') : '<p class="muted">Комментарии продаж не найдены.</p>';
  const calls = activities.filter(isCall);
  const savedTranscripts = new Map((snapshot.callTranscripts || []).map((call) => [String(call.id || ''), call]));
  const callHtml = calls.length ? calls.map((call) => {
    const savedTranscript = savedTranscripts.get(String(call.ID || call.id || ''));
    const transcript = embeddedTranscript(call) || (savedTranscript && savedTranscript.text) || '';
    const note = activityText(call);
    const fallback = note
      ? `<p class="warn">Встроенная расшифровка не найдена. Ниже — текст активности, он не выдан за расшифровку.</p><div class="message-draft">${escapeHtml(note)}</div>`
      : '<p class="warn">Встроенная расшифровка не найдена. Прослушайте запись в карточке исходной сделки.</p>';
    const transcriptNote = savedTranscript && savedTranscript.source === 'audio:no-speech'
      ? '<p class="muted">ИИ обработал все доступные копии записи: разборчивая речь не распознана.</p>'
      : savedTranscript ? '<p class="muted">Расшифровка получена ИИ из записи звонка.</p>' : '';
    return `<details class="result-card ${transcript ? 'card-found' : 'card-uncertain'}"><summary><strong>${escapeHtml(call.CREATED || call.DATE_CREATE || '')} · ${escapeHtml(call.SUBJECT || `Звонок #${call.ID || ''}`)}</strong></summary>${transcript ? `${transcriptNote}<div class="message-draft">${escapeHtml(transcript)}</div>` : fallback}</details>`;
  }).join('') : '<p class="muted">Звонки продаж не найдены.</p>';
  const sources = document.getElementById('sources');
  sources.innerHTML = `<article class="result-header"><h3>Первоисточники продаж</h3><p class="muted">Снимок выше не меняется. Ниже — доступные сейчас комментарии и расшифровки исходной сделки.</p></article><h3>Комментарии</h3>${commentHtml}<h3>Звонки и расшифровки</h3>${callHtml}`;
  sources.classList.remove('hidden');
}

function showError(message) {
  const error = document.getElementById('error');
  error.textContent = message;
  error.classList.remove('hidden');
}

function currentBitrixAuth() {
  const raw = BX24.getAuth && BX24.getAuth();
  const accessToken = raw && (raw.access_token || raw.ACCESS_TOKEN);
  const domain = raw && (raw.domain || raw.DOMAIN);
  if (!accessToken) throw new Error('Не удалось подтвердить сессию Bitrix. Обновите карточку и повторите.');
  return { access_token: accessToken, domain: domain || 'mavisgroup.bitrix24.by' };
}

async function refreshSnapshot() {
  const button = document.getElementById('reload');
  button.disabled = true;
  button.textContent = 'Формируем контекст…';
  document.getElementById('error').classList.add('hidden');
  try {
    const response = await fetch('/api/sales-context/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productionDealId: state.productionDealId, auth: currentBitrixAuth() }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
    window.location.reload();
  } catch (error) {
    showError(error.message || String(error));
    button.disabled = false;
    button.textContent = 'Обновить';
  }
}

async function init() {
  await new Promise((resolve) => BX24.init(resolve));
  state.productionDealId = placementDealId();
  if (!state.productionDealId) throw new Error('Не удалось определить ID производственной сделки. Откройте вкладку внутри карточки сделки.');
  const snapshot = await loadSnapshot(state.productionDealId);
  if (!snapshot) {
    document.getElementById('caption').textContent = 'Контекст ещё не сформирован.';
    showError('В ленте сделки нет сохранённого контекста продаж. Проверьте, что робот передачи вызвал /api/sales-context/robot после создания сделки Производства.');
    return;
  }
  state.snapshot = snapshot;
  renderSnapshot(snapshot);
  const openSales = document.getElementById('open-sales');
  openSales.classList.remove('hidden');
  openSales.addEventListener('click', () => {
    const path = `/crm/deal/details/${encodeURIComponent(String(snapshot.salesDealId))}/`;
    if (BX24.openPath) BX24.openPath(path); else window.open(path, '_blank', 'noopener');
  });
  await loadSources(snapshot);
}

document.getElementById('reload').addEventListener('click', refreshSnapshot);
init().catch((error) => {
  document.getElementById('caption').textContent = 'Контекст не загружен.';
  showError(error.message || String(error));
});
