const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');

function fixture(fetch, options = {}) {
  class Element {
    constructor(value = '') { this.value = value; this.textContent = ''; this.disabled = false; this.style = {}; this.listeners = {}; this.children = []; this.classes = new Set(); this.classList = { toggle: (k, yes) => yes ? this.classes.add(k) : this.classes.delete(k), add: k => this.classes.add(k), remove: k => this.classes.delete(k) }; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    cloneNode() { return new Element(); }
    replaceWith(other) { elements.sendBtn = other; }
    closest() { return card; }
    appendChild(child) { this.children.push(child); }
    setAttribute(name, value) { this[name] = value; }
  }
  const card = new Element();
  const elements = Object.fromEntries(['sendBtn', 'sentMsg', 'fName', 'fEmail', 'fMsg', 'eName', 'eEmail', 'ePick', 'eMsg'].map(id => [id, new Element()]));
  elements.sendBtn.disabled = true;
  elements.fName.value = 'Ada Lovelace'; elements.fEmail.value = 'ada@example.com'; elements.fMsg.value = 'Writing sample';
  const document = { currentScript: { dataset: { api: 'https://api.example.com/' } }, getElementById: id => elements[id], createElement: () => new Element(), querySelectorAll: () => options.services || [{ value: 'Blogs' }] };
  const timeouts = [];
  let readinessCalls = 0;
  const network = async (url, request) => {
    if (url.endsWith('/readyz')) {
      readinessCalls++;
      assert.equal(request.credentials, 'omit');
      return options.ready ? options.ready(readinessCalls) : { ok: true, json: async () => ({ status: 'ready' }) };
    }
    return fetch(url, request);
  };
  const timer = (fn, ms) => { timeouts.push(ms); return setTimeout(fn, ms <= 5000 ? 0 : ms); };
  vm.runInNewContext(fs.readFileSync(`${__dirname}/ghostweb-form.js`, 'utf8'), { document, console, fetch: network, crypto: { randomUUID }, AbortController, setTimeout: timer, clearTimeout });
  return { elements, card, timeouts, readinessCalls: () => readinessCalls, click: () => elements.sendBtn.listeners.click() };
}

test('only reports success after the API commits and blocks duplicate clicks', async () => {
  let calls = 0;
  const f = fixture(async (url, options) => { calls++; assert.equal(url, 'https://api.example.com/v1/sample-requests'); assert.equal(options.credentials, 'omit'); assert.match(options.headers['Idempotency-Key'], /^[a-f0-9-]{36}$/); const body = JSON.parse(options.body); assert.equal(body.name, 'Ada Lovelace'); return { ok: true, json: async () => ({ id: 'saved-reference' }) }; });
  await f.click(); assert.match(f.elements.sentMsg.textContent, /saved-reference/); assert.equal(f.elements.sendBtn.disabled, true); await f.click(); assert.equal(calls, 1);
});

test('network retries reuse the same idempotency key and do not show fake success', async () => {
  const keys = []; let calls = 0;
  const f = fixture(async (_url, options) => { keys.push(options.headers['Idempotency-Key']); if (++calls === 1) throw new Error('Network unavailable'); return { ok: true, json: async () => ({ id: 'saved-on-retry' }) }; });
  await f.click(); assert.equal(f.elements.sendBtn.disabled, false); assert.equal(f.elements.sendBtn.textContent, 'Try again'); assert.doesNotMatch(f.elements.sentMsg.textContent, /has been saved/);
  await f.click(); assert.equal(keys[0], keys[1]); assert.match(f.elements.sentMsg.textContent, /saved-on-retry/);
});

test('changed payload gets a fresh key and server validation errors stay errors', async () => {
  const keys = [];
  const f = fixture(async (_url, options) => { keys.push(options.headers['Idempotency-Key']); return { ok: false, json: async () => ({ error: { message: 'too many requests; try again later' } }) }; });
  await f.click(); f.elements.fMsg.value = 'Different sample'; await f.click(); assert.notEqual(keys[0], keys[1]); assert.match(f.elements.sentMsg.textContent, /too many requests/); assert.equal(f.elements.sendBtn.disabled, false);
});

test('invalid local form does not call the API', async () => {
  let calls = 0; const f = fixture(async () => { calls++; }); f.elements.fEmail.value = 'invalid'; await f.click(); assert.equal(calls, 0); assert.equal(f.elements.eEmail.classes.has('show'), true);
  assert.equal(f.readinessCalls(), 0);
});

test('does not warm the backend until a visitor submits a valid form', () => {
  const f = fixture(async () => { throw new Error('No submission expected'); });
  assert.equal(f.readinessCalls(), 0);
  assert.equal(f.elements.sendBtn.disabled, false);
});

test('a pending save never displays success, even while the backend is awake', async () => {
  let commit;
  const f = fixture(() => new Promise(resolve => { commit = resolve; }));
  const saving = f.click();
  await new Promise(setImmediate);
  assert.equal(f.elements.sendBtn.disabled, true);
  assert.equal(f.elements.sendBtn.textContent, 'Saving…');
  assert.doesNotMatch(f.elements.sentMsg.textContent, /has been saved/);
  assert.equal(f.card['aria-busy'], 'true');
  commit({ ok: true, json: async () => ({ id: 'committed-reference' }) });
  await saving;
  assert.match(f.elements.sentMsg.textContent, /committed-reference/);
  assert.equal(f.card['aria-busy'], 'false');
});

test('retries cold-start HTML and readiness failures before sending customer data', async () => {
  let posts = 0;
  const f = fixture(async () => { posts++; return { ok: true, json: async () => ({ id: 'cold-start-reference' }) }; }, {
    ready: async attempt => {
      assert.equal(posts, 0);
      if (attempt === 1) return { ok: true, json: async () => { throw new SyntaxError('HTML loading page'); } };
      if (attempt === 2) return { ok: false, json: async () => ({ error: 'database waking up' }) };
      return { ok: true, json: async () => ({ status: 'ready' }) };
    }
  });
  await f.click();
  assert.equal(f.readinessCalls(), 3);
  assert.equal(posts, 1);
  assert.match(f.elements.sentMsg.textContent, /cold-start-reference/);
  assert.ok(f.timeouts.includes(120000));
  assert.ok(f.timeouts.includes(60000));
});

test('unavailable backend does not receive a submission or produce fake success', async () => {
  let posts = 0;
  const f = fixture(async () => { posts++; }, { ready: async () => { throw new TypeError('Network unavailable'); } });
  await f.click();
  assert.equal(posts, 0);
  assert.equal(f.readinessCalls(), 3);
  assert.match(f.elements.sentMsg.textContent, /Nothing has been sent/);
  assert.equal(f.elements.sendBtn.disabled, false);
});

test('an HTML response or missing saved reference is not treated as success', async () => {
  for (const response of [
    { ok: true, json: async () => { throw new SyntaxError('HTML response'); } },
    { ok: true, json: async () => ({ message: 'No reference' }) }
  ]) {
    const f = fixture(async () => response);
    await f.click();
    assert.doesNotMatch(f.elements.sentMsg.textContent, /has been saved/);
    assert.equal(f.elements.sendBtn.textContent, 'Try again');
    assert.equal(f.elements.sendBtn.disabled, false);
  }
});

test('oversized writing samples and missing services are rejected before any network call', async () => {
  const f = fixture(async () => { throw new Error('No submission expected'); });
  f.elements.fMsg.value = 'x'.repeat(20001);
  await f.click();
  assert.equal(f.elements.eMsg.classes.has('show'), true);
  assert.equal(f.readinessCalls(), 0);
  const empty = fixture(async () => { throw new Error('No submission expected'); }, { services: [] });
  await empty.click();
  assert.equal(empty.elements.ePick.classes.has('show'), true);
  assert.equal(empty.readinessCalls(), 0);
});
