/* Load this AFTER the site's existing inline script. data-api must be your HTTPS API origin.
 * <script src="/ghostweb-form.js" data-api="https://api.your-domain.com" defer></script>
 * No cookies, secrets or admin tokens belong in this frontend file.
 */
(() => {
  'use strict';
  const api = document.currentScript?.dataset.api?.replace(/\/$/, '');
  const original = document.getElementById('sendBtn');
  if (!original || !api) { console.error('GhostWeb: configure data-api'); return; }
  // Removes the existing anonymous listener that falsely reports success.
  const button = original.cloneNode(true);
  original.replaceWith(button);
  const card = button.closest('.form-card');
  const trap = document.createElement('input');
  trap.name = 'website'; trap.autocomplete = 'off'; trap.tabIndex = -1;
  trap.setAttribute('aria-hidden', 'true');
  trap.style.cssText = 'position:absolute;left:-10000px;width:1px;height:1px';
  card.appendChild(trap);
  const status = document.getElementById('sentMsg');
  // Keep a retry key for this payload only. No personal data is persisted in browser storage.
  let lastPayload = '', retryKey = '', complete = false;
  button.addEventListener('click', async () => {
    if (button.disabled || complete) return;
    const name = document.getElementById('fName').value.trim();
    const email = document.getElementById('fEmail').value.trim();
    const services = [...document.querySelectorAll('#pickWrap input:checked')].map(x => x.value);
    const flags = { eName: name.length < 2 || name.length > 100, eEmail: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), ePick: services.length === 0 };
    for (const [id, bad] of Object.entries(flags)) document.getElementById(id).classList.toggle('show', bad);
    if (Object.values(flags).some(Boolean)) { status.classList.remove('show'); return; }
    const payload = JSON.stringify({name, email, services, writing_sample: document.getElementById('fMsg').value, website: trap.value});
    if (payload !== lastPayload) { retryKey = crypto.randomUUID(); lastPayload = payload; }
    button.disabled = true; button.textContent = 'Saving…';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`${api}/v1/sample-requests`, {
        method: 'POST', headers: {'Content-Type': 'application/json', 'Idempotency-Key': retryKey},
        body: payload, signal: controller.signal, credentials: 'omit'
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'Unable to save your request. Please retry.');
      status.textContent = `Thanks ${name.split(/\s+/)[0]}. Your request has been saved. Reference: ${data.id}. The studio will follow up by email.`;
      complete = true; button.textContent = 'Sent';
    } catch (error) {
      status.textContent = error.name === 'AbortError' ? 'The request timed out. Please retry; your request will not be duplicated.' : error.message;
      button.disabled = false; button.textContent = 'Try again';
    } finally { clearTimeout(timeout); status.classList.add('show'); }
  });
})();
