/* Public form client, copied into dist/ by the frontend builder.
 * Only the public API origin belongs in data-api. Never add secrets here.
 */
(() => {
  'use strict';
  const api = document.currentScript?.dataset.api?.replace(/\/$/, '');
  const button = document.getElementById('sendBtn');
  const status = document.getElementById('sentMsg');
  if (!button || !status || !api) { console.error('GhostWeb: configure data-api'); return; }
  const card = button.closest('.form-card');
  const trap = document.createElement('input');
  trap.name = 'website'; trap.autocomplete = 'off'; trap.tabIndex = -1;
  trap.setAttribute('aria-hidden', 'true');
  trap.style.cssText = 'position:absolute;left:-10000px;width:1px;height:1px';
  card.appendChild(trap);
  // Retry keys and personal data remain in memory only, never browser storage.
  let lastPayload = '', retryKey = '', complete = false;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function request(path, options, timeoutMs) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${api}${path}`, { ...options, signal: controller.signal, credentials: 'omit' });
      let data = null;
      try { data = await response.json(); }
      catch (error) { if (error.name === 'AbortError') throw error; }
      return { response, data };
    } finally { clearTimeout(timeout); }
  }
  async function ready() {
    // Wake Render and Neon before sending any customer data. A cold service can
    // return an HTML loading page or a transient 503, not the API's JSON.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { response, data } = await request('/readyz', { cache: 'no-store' }, attempt === 0 ? 120000 : 20000);
        if (response.ok && data?.status === 'ready') return;
      } catch { /* Cold starts and temporary network failures can be retried. */ }
      if (attempt < 2) await wait(1500 * (attempt + 1));
    }
    throw new Error('The request service is unavailable. Nothing has been sent yet. Keep this page open and try again.');
  }
  button.addEventListener('click', async () => {
    if (button.disabled || complete) return;
    const name = document.getElementById('fName').value.trim();
    const email = document.getElementById('fEmail').value.trim();
    const sample = document.getElementById('fMsg').value;
    const services = [...document.querySelectorAll('#pickWrap input:checked')].map(x => x.value);
    const flags = {
      eName: [...name].length < 2 || [...name].length > 100,
      eEmail: email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      ePick: services.length === 0,
      eMsg: [...sample].length > 20000
    };
    for (const [id, bad] of Object.entries(flags)) document.getElementById(id).classList.toggle('show', bad);
    if (Object.values(flags).some(Boolean)) { status.classList.remove('show'); return; }
    const payload = JSON.stringify({name, email, services, writing_sample: sample, website: trap.value || ''});
    if (payload !== lastPayload) { retryKey = crypto.randomUUID(); lastPayload = payload; }
    button.disabled = true; button.textContent = 'Connecting…';
    status.textContent = 'Connecting to the request desk. It may take a minute to wake up. Keep this page open until you receive a saved reference.';
    status.classList.add('show');
    card.setAttribute('aria-busy', 'true');
    try {
      await ready();
      button.textContent = 'Saving…';
      const { response, data } = await request('/v1/sample-requests', {
        method: 'POST', headers: {'Content-Type': 'application/json', 'Idempotency-Key': retryKey},
        body: payload
      }, 60000);
      if (!data) throw new Error('We could not confirm the save. Keep this page open and retry; the same request reference will be reused.');
      if (!response.ok) throw new Error(data.error?.message || 'Unable to save your request. Please retry.');
      if (typeof data.id !== 'string' || !data.id) throw new Error('The server did not confirm a saved reference. Please retry on this page.');
      status.textContent = `Thanks ${name.split(/\s+/)[0]}. Your request has been saved. Reference: ${data.id}. The studio will follow up by email.`;
      complete = true; button.textContent = 'Sent';
    } catch (error) {
      status.textContent = error.name === 'AbortError'
        ? 'The save timed out and is not confirmed. Keep this page open and retry; the same request reference will be reused.'
        : error.message || 'The connection failed. Keep this page open and try again.';
      button.disabled = false; button.textContent = 'Try again';
    } finally { card.setAttribute('aria-busy', 'false'); status.classList.add('show'); }
  });
  // The HTML starts disabled: a blocked or missing script must never fake a save.
  button.disabled = false;
})();
