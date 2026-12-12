const $ = (selector) => document.querySelector(selector);
const ui = {
  newRun: $('#newRun'), pause: $('#pause'), seed: $('#seed'), resume: $('#resume'), late: $('#late'), refresh: $('#refresh'), copy: $('#copyRun'),
  runId: $('#runId'), receiver: $('#receiverState'), runStatus: $('#runStatus'), timeline: $('#timeline'), rows: $('#attemptRows'), notice: $('#notice')
};
let run = null;
let busy = false;
let previous = null;
let timelineItems = [];
let pollTimer;

const number = (value) => Number.isFinite(value) ? value.toLocaleString() : '—';
const time = (ms) => ms ? new Date(ms).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'}) : '—';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const setBusy = (value) => { busy = value; updateControls(); };
function showError(message) { ui.notice.textContent = message; ui.notice.hidden = false; }
function clearError() { ui.notice.hidden = true; ui.notice.textContent = ''; }
async function request(body) {
  const options = body ? {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)} : {};
  const response = await fetch(body || !run ? '/api/runs' : `/api/runs?id=${encodeURIComponent(run.id)}`, options);
  let result;
  try { result = await response.json(); } catch { throw new Error('The server returned an unreadable response. Try again.'); }
  if (!response.ok) throw new Error(result?.error || `Request failed (${response.status}).`);
  return result;
}
function updateControls() {
  const exists = Boolean(run);
  ui.newRun.disabled = busy;
  ui.pause.disabled = !exists || busy || !run.online;
  ui.seed.disabled = !exists || busy || run.seeded || run.online === false;
  ui.resume.disabled = !exists || busy || run.online || !run.seeded;
  ui.late.disabled = !exists || busy || !run.seeded || run.online !== true || run.modes.latest.receiverVersion == null;
  ui.refresh.disabled = !exists || busy;
  ui.copy.disabled = !exists;
  ui.receiver.classList.toggle('offline', exists && !run.online);
  ui.receiver.innerHTML = `<i></i> Receiver ${exists && !run.online ? 'offline' : 'online'}`;
  ui.runStatus.textContent = !exists ? 'NO RUN' : run.modes.every.pending + run.modes.latest.pending > 0 ? 'PROCESSING' : run.seeded && run.online ? 'RECOVERED' : run.seeded ? 'QUEUED' : 'READY';
  ui.runStatus.className = `status-tag${exists ? ' active' : ''}`;
}
function addTimeline(title, detail, kind='neutral', at=Date.now()) {
  timelineItems.unshift({title,detail,kind,at});
  timelineItems = timelineItems.slice(0,8);
  drawTimeline();
}
function drawTimeline() {
  if (!timelineItems.length) {
    ui.timeline.innerHTML = '<div class="empty-timeline"><span>◷</span><strong>Ready when you are</strong><p>Create a run to start collecting delivery evidence.</p></div>';
    return;
  }
  ui.timeline.innerHTML = timelineItems.map(item => `<div class="timeline-item"><span class="timeline-mark ${item.kind}"></span><div class="timeline-copy"><strong>${esc(item.title)}</strong><span>${esc(item.detail)}</span></div><time class="timeline-time">${time(item.at)}</time></div>`).join('');
}
function drawStats() {
  if (!run) return;
  for (const mode of ['every','latest']) {
    const card = document.querySelector(`[data-mode="${mode}"]`);
    const stats = run.modes[mode];
    for (const key of ['accepted','delivered','attempts','superseded','receiverVersion','receiverQuantity']) {
      const node = card.querySelector(`[data-stat="${key}"]`);
      node.textContent = stats[key] == null ? '—' : number(stats[key]);
    }
    const percent = stats.accepted ? Math.min(100, 100 * (stats.delivered + stats.superseded + stats.exhausted) / stats.accepted) : 0;
    card.querySelector('[data-progress]').style.width = `${percent}%`;
  }
  const attempts = [...(run.attempts || [])].sort((a,b) => (b.startedMs||0) - (a.startedMs||0)).slice(0,7);
  if (!attempts.length) {
    ui.rows.innerHTML = '<tr><td colspan="4" class="table-empty">No attempts yet · delivery evidence appears here</td></tr>';
    $('#attemptSummary').textContent = run.deliveries?.length ? `${number(run.deliveries.length)} accepted deliveries · waiting to attempt` : 'Waiting for events';
  } else {
    ui.rows.innerHTML = attempts.map(attempt => {
      const state = attempt.result || 'in flight';
      const css = state === 'success' ? '' : state === 'in flight' ? 'pending' : 'failed';
      const result = state === 'success' ? 'Delivered' : state === 'in flight' ? 'In flight' : `${state}${attempt.statusCode ? ` · ${attempt.statusCode}` : ''}`;
      return `<tr><td><span class="mode-chip ${attempt.mode === 'latest' ? 'latest' : ''}">${attempt.mode === 'latest' ? 'LATEST' : 'EVERY'}</span><span class="version-cell">v${number(attempt.version)}</span></td><td><span class="state-chip ${css}">${esc(state.replace('_',' '))}</span></td><td>${time(attempt.startedMs)}</td><td>${esc(result)}</td></tr>`;
    }).join('');
    $('#attemptSummary').textContent = `${number(run.attempts.length)} recorded attempt${run.attempts.length === 1 ? '' : 's'} · newest first`;
  }
}
function detectChanges(next) {
  if (!previous) {
    if (next.seeded) addTimeline('Run loaded', 'Persisted delivery state restored', 'neutral', next.recoveredMs || Date.now());
    previous = next; return;
  }
  if (previous.online !== next.online) addTimeline(next.online ? 'Receiver back online' : 'Receiver paused', next.online ? 'Recovery delivery enabled' : 'New deliveries will wait', next.online ? 'good' : 'warn');
  if (!previous.seeded && next.seeded) addTimeline('100 snapshots queued', 'Both delivery modes are paused at the receiver', 'neutral');
  for (const mode of ['every','latest']) {
    for (const key of ['delivered','superseded','exhausted']) {
      const delta = next.modes[mode][key] - previous.modes[mode][key];
      if (delta > 0) addTimeline(`${number(delta)} ${mode} ${key}`, key === 'delivered' ? `Receiver now at v${next.modes[mode].receiverVersion ?? '—'}` : 'Queue state updated', key === 'exhausted' ? 'warn' : key === 'superseded' ? 'neutral' : 'good');
    }
  }
  previous = next;
}
function render(next, detect=true) {
  run = next;
  ui.runId.textContent = next.id;
  if (detect) detectChanges(next);
  updateControls(); drawStats();
}
async function load({quiet=false}={}) {
  if (!run || busy) return;
  try {
    const next = await request(null);
    render(next);
    if (!quiet) clearError();
  } catch (error) { if (!quiet) showError(error.message); }
}
async function act(action, extra={}) {
  if (busy) return;
  clearError(); setBusy(true);
  try {
    const result = await request({id:run.id,action,...extra});
    render(result);
    if (result.wakePending) showError('The change was saved, but the worker wake-up is pending. The run will refresh automatically.');
  } catch (error) { showError(error.message); }
  finally { setBusy(false); }
}
ui.newRun.addEventListener('click', async () => {
  if (busy) return;
  clearError(); setBusy(true);
  try {
    const result = await request({});
    previous = null; timelineItems = [];
    render(result, false); addTimeline('Demo run created', 'Ready to pause the receiver and queue snapshots', 'good');
    history.replaceState(null,'',`/?id=${encodeURIComponent(result.id)}`);
  } catch(error) { showError(error.message); }
  finally { setBusy(false); }
});
ui.pause.addEventListener('click', () => act('pause'));
ui.seed.addEventListener('click', () => act('seed'));
ui.resume.addEventListener('click', () => act('resume'));
ui.late.addEventListener('click', () => act('late'));
ui.refresh.addEventListener('click', () => load());
ui.copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(run.id); ui.copy.textContent='✓'; setTimeout(()=>ui.copy.textContent='⧉',1000); } catch { showError('Could not access clipboard. Select and copy the run ID.'); } });

async function init() {
  const id = new URLSearchParams(location.search).get('id');
  if (id) {
    setBusy(true);
    try { const response = await fetch(`/api/runs?id=${encodeURIComponent(id)}`); const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Could not load this run.'); render(value); }
    catch(error) { showError(error.message); }
    finally { setBusy(false); }
  }
  pollTimer = setInterval(() => load({quiet:true}), 1800);
}
init();
