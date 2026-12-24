(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let token = '', selected = null, offset = 0;
  const limit = 25;
  const fields = ['seo', 'readability', 'user_friendliness', 'aeo', 'keyword_coverage', 'originality'];
  const el = (tag, text) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; return e; };
  function notice(text, error = false) { $('notice').textContent = text; $('notice').classList.toggle('error', error); }
  function signedOut() { token = ''; selected = null; $('login').hidden = false; $('desk').hidden = true; $('logout').hidden = true; for (const id of ['requests', 'drafts', 'sample', 'jobs', 'requestTitle', 'requestMeta']) $(id).replaceChildren(); $('notes').value = ''; $('detail').hidden = true; $('draftForm').reset(); }
  async function api(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(path, { ...options, signal: controller.signal, credentials: 'omit', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      const data = response.status === 204 ? null : await response.json();
      if (response.status === 401 && token) signedOut();
      if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
      return data;
    } finally { clearTimeout(timer); }
  }
  // All user-supplied content is rendered using textContent, never HTML.
  async function action(fn, event) {
    if (event) event.preventDefault();
    const button = event?.submitter || (event?.currentTarget?.tagName === 'BUTTON' ? event.currentTarget : null);
    if (button) button.disabled = true;
    try { await fn(); } catch (e) { notice(e.name === 'AbortError' ? 'Request timed out. Refresh before retrying changes.' : e.message, true); }
    finally { if (button && button.id !== 'prev' && button.id !== 'next') button.disabled = false; }
  }
  for (const field of fields) { const label = el('label', field.replaceAll('_', ' ')); const input = el('input'); input.type = 'number'; input.min = '0'; input.max = '100'; input.step = '0.1'; input.id = `score-${field}`; label.append(input); $('scores').append(label); }
  async function loadRequests() {
    const data = await api(`/v1/admin/requests?limit=${limit}&offset=${offset}&status=${encodeURIComponent($('filter').value)}`);
    $('requests').replaceChildren();
    for (const request of data.items) {
      const card = el('article'); card.append(el('h3', request.name), el('p', `${request.email} · ${request.status} · ${new Date(request.created_at).toLocaleString()}`), el('p', request.services.join(', ')));
      const open = el('button', 'Open request'); open.addEventListener('click', e => action(() => openRequest(request.id), e)); card.append(open); $('requests').append(card);
    }
    if (!data.items.length) $('requests').append(el('p', 'No requests on this page.'));
    $('prev').disabled = offset === 0; $('next').disabled = data.items.length < limit; $('page').textContent = `Page ${offset / limit + 1}`;
  }
  async function openRequest(id) {
    selected = await api(`/v1/admin/requests/${id}`);
    $('detail').hidden = false; $('requestTitle').textContent = selected.name;
    $('requestMeta').textContent = `${selected.email} · ${selected.services.join(', ')} · ${selected.id}`;
    $('sample').textContent = selected.writing_sample || '(No writing sample provided)'; $('status').value = selected.status; $('notes').value = selected.internal_notes;
    $('draftForm').reset(); await loadDrafts(); $('detail').scrollIntoView({ behavior: 'smooth' });
  }
  async function loadDrafts() {
    const data = await api(`/v1/admin/requests/${selected.id}/drafts?limit=100`); $('drafts').replaceChildren();
    for (const draft of data.items) {
      const card = el('article'); card.append(el('h3', `v${draft.version}: ${draft.title}`), el('pre', draft.content), el('pre', JSON.stringify(draft.scorecard, null, 2))); $('drafts').append(card);
    }
    if (!data.items.length) $('drafts').append(el('p', 'No drafts yet.'));
  }
  async function loadJobs() {
    const data = await api('/v1/admin/jobs?limit=100'); $('jobsPanel').hidden = false; $('jobs').replaceChildren();
    for (const job of data.items) {
      const card = el('article'); card.append(el('p', `${job.id} · ${job.state} · attempts ${job.attempts}`), el('p', job.last_error));
      if (job.state === 'failed') { const retry = el('button', 'Retry'); retry.addEventListener('click', e => action(async () => { await api(`/v1/admin/jobs/${job.id}/retry`, { method: 'POST' }); await loadJobs(); }, e)); card.append(retry); }
      $('jobs').append(card);
    }
    if (!data.items.length) $('jobs').append(el('p', 'No notification jobs.'));
  }
  $('login').addEventListener('submit', e => action(async () => {
    const password = $('password').value; $('password').value = '';
    const data = await api('/v1/admin/login', { method: 'POST', body: JSON.stringify({ email: $('email').value, password }) });
    token = data.access_token; $('login').hidden = true; $('desk').hidden = false; $('logout').hidden = false; notice('Signed in.'); await loadRequests();
  }, e));
  $('logout').addEventListener('click', e => action(async () => { try { await api('/v1/admin/logout', { method: 'POST' }); } finally { signedOut(); notice('Signed out.'); } }, e));
  $('refresh').addEventListener('click', e => action(loadRequests, e));
  $('filter').addEventListener('change', e => action(async () => { offset = 0; await loadRequests(); }, e));
  $('prev').addEventListener('click', e => action(async () => { offset = Math.max(0, offset - limit); await loadRequests(); }, e));
  $('next').addEventListener('click', e => action(async () => { offset += limit; await loadRequests(); }, e));
  $('jobsButton').addEventListener('click', e => action(loadJobs, e));
  $('edit').addEventListener('submit', e => action(async () => {
    selected = await api(`/v1/admin/requests/${selected.id}`, { method: 'PATCH', body: JSON.stringify({ status: $('status').value, internal_notes: $('notes').value, updated_at: selected.updated_at }) });
    notice('Request saved.'); await loadRequests();
  }, e));
  $('draftForm').addEventListener('submit', e => action(async () => {
    const scorecard = { methodology: $('methodology').value };
    for (const field of fields) scorecard[field] = $(`score-${field}`).value === '' ? null : Number($(`score-${field}`).value);
    await api(`/v1/admin/requests/${selected.id}/drafts`, { method: 'POST', body: JSON.stringify({ title: $('draftTitle').value, content: $('content').value, scorecard }) });
    $('draftForm').reset(); await loadDrafts(); notice('New draft version saved.');
  }, e));
  $('delete').addEventListener('click', e => action(async () => {
    if (window.prompt('Type DELETE to permanently remove this request and all its drafts.') !== 'DELETE') return;
    await api(`/v1/admin/requests/${selected.id}`, { method: 'DELETE' }); selected = null; $('detail').hidden = true; $('drafts').replaceChildren(); $('sample').textContent = ''; $('notes').value = ''; $('draftForm').reset(); await loadRequests(); notice('Request deleted.');
  }, e));
})();
