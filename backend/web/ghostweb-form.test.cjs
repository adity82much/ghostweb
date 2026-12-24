const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');

function fixture(fetch) {
  class Element {
    constructor(value = '') { this.value = value; this.textContent = ''; this.disabled = false; this.style = {}; this.listeners = {}; this.children = []; this.classes = new Set(); this.classList = { toggle: (k, yes) => yes ? this.classes.add(k) : this.classes.delete(k), add: k => this.classes.add(k), remove: k => this.classes.delete(k) }; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    cloneNode() { return new Element(); }
    replaceWith(other) { elements.sendBtn = other; }
    closest() { return card; }
    appendChild(child) { this.children.push(child); }
    setAttribute() {}
  }
  const card = new Element();
  const elements = Object.fromEntries(['sendBtn', 'sentMsg', 'fName', 'fEmail', 'fMsg', 'eName', 'eEmail', 'ePick'].map(id => [id, new Element()]));
  elements.fName.value = 'Ada Lovelace'; elements.fEmail.value = 'ada@example.com'; elements.fMsg.value = 'Writing sample';
  const document = { currentScript: { dataset: { api: 'https://api.example.com/' } }, getElementById: id => elements[id], createElement: () => new Element(), querySelectorAll: () => [{ value: 'Blogs' }] };
  vm.runInNewContext(fs.readFileSync(`${__dirname}/ghostweb-form.js`, 'utf8'), { document, console, fetch, crypto: { randomUUID }, AbortController, setTimeout, clearTimeout });
  return { elements, click: () => elements.sendBtn.listeners.click() };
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
});
