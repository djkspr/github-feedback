'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { feedbackRateLimit, createMemoryStore } = require('../src');

/** Requête / réponse à la manière d'Express ; la réponse émet « finish » quand elle est envoyée. */
function fakeRes() {
  const res = new EventEmitter();
  Object.assign(res, {
    statusCode: 200,
    headers: {},
    sent: undefined,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.sent = data;
      this.emit('finish');
      return this;
    },
  });
  return res;
}

/** Passe une requête au middleware : 'next' si elle est laissée passer, sinon la réponse. */
async function run(mw, req = { ip: '1.2.3.4' }, { status = 201 } = {}) {
  const res = fakeRes();
  let passed = false;
  await mw(req, res, (err) => {
    if (err) throw err;
    passed = true;
  });
  if (passed) res.status(status).json({ ok: true });
  return { passed, res };
}

function clock(start = 1_000_000) {
  const c = () => c.t;
  c.t = start;
  return c;
}

test('par défaut : 5 signalements par heure et par adresse, le 6ᵉ refusé en 429 avec Retry-After', async () => {
  const now = clock();
  const mw = feedbackRateLimit({ now });
  for (let i = 1; i <= 5; i++) {
    const { passed, res } = await run(mw);
    assert.equal(passed, true, `envoi ${i}`);
    assert.equal(res.headers['ratelimit-remaining'], String(5 - i));
  }
  now.t += 10 * 60_000;
  const { passed, res } = await run(mw);
  assert.equal(passed, false);
  assert.equal(res.statusCode, 429);
  assert.equal(res.sent.error, 'Trop de signalements envoyés, réessaie plus tard.');
  assert.equal(res.sent.retryAfter, 50 * 60);
  assert.equal(res.headers['retry-after'], String(50 * 60));
  assert.equal(res.headers['ratelimit-limit'], '5');

  // Une autre adresse n'est pas concernée
  assert.equal((await run(mw, { ip: '5.6.7.8' })).passed, true);

  // Fin de la fenêtre : de nouveau permis
  now.t += 50 * 60_000;
  assert.equal((await run(mw)).passed, true);
});

test('limite, fenêtre, clé et message au choix du projet', async () => {
  const now = clock();
  const mw = feedbackRateLimit({
    limit: (req) => (req.user.staff ? 3 : 1),
    windowMs: 60_000,
    key: (req) => `compte-${req.user.id}`,
    message: (req, info) => `Max ${info.limit}, attends ${info.retryAfter} s`,
    now,
  });
  const client = { ip: '1.1.1.1', user: { id: 7 } };
  const staff = { ip: '1.1.1.1', user: { id: 8, staff: true } };
  assert.equal((await run(mw, client)).passed, true);
  const refused = await run(mw, client);
  assert.equal(refused.res.statusCode, 429);
  assert.equal(refused.res.sent.error, 'Max 1, attends 60 s');
  // Même adresse IP, autre compte : compté à part
  for (let i = 0; i < 3; i++) assert.equal((await run(mw, staff)).passed, true);
  assert.equal((await run(mw, staff)).passed, false);
});

test('clé absente (personne non identifiée) : retombe sur l’adresse IP', async () => {
  const mw = feedbackRateLimit({ limit: 1, key: (req) => req.user?.id, now: clock() });
  assert.equal((await run(mw, { ip: '9.9.9.9' })).passed, true);
  assert.equal((await run(mw, { ip: '9.9.9.9' })).passed, false);
});

test('insister pendant le blocage ne repousse pas la fin du blocage', async () => {
  const now = clock();
  const mw = feedbackRateLimit({ limit: 1, windowMs: 60_000, now });
  await run(mw);
  for (let i = 0; i < 20; i++) {
    now.t += 1000;
    assert.equal((await run(mw)).passed, false);
  }
  now.t += 40_001;
  assert.equal((await run(mw)).passed, true);
});

test('skip : pas de limite (tests automatisés)', async () => {
  const mw = feedbackRateLimit({ limit: 0, skip: () => true });
  assert.equal((await run(mw)).passed, true);
});

test('onLimited : réponse entièrement au choix du projet', async () => {
  const mw = feedbackRateLimit({
    limit: 0,
    onLimited: (req, res, info) => res.status(429).json({ message: 'Too many', retry: info.retryAfter }),
    now: clock(),
  });
  const { res } = await run(mw);
  assert.deepEqual(res.sent, { message: 'Too many', retry: 3600 });
});

test('countFailed: false → un envoi refusé par l’appli (400, 502) est rendu ; par défaut il compte', async () => {
  const counting = feedbackRateLimit({ limit: 2, now: clock() });
  await run(counting, undefined, { status: 400 });
  await run(counting, undefined, { status: 502 });
  assert.equal((await run(counting)).passed, false);

  const lenient = feedbackRateLimit({ limit: 2, countFailed: false, now: clock() });
  await run(lenient, undefined, { status: 400 });
  await run(lenient, undefined, { status: 502 });
  assert.equal((await run(lenient)).passed, true);
  assert.equal((await run(lenient)).passed, true);
  assert.equal((await run(lenient)).passed, false);
});

test('headers: false → aucun en-tête RateLimit', async () => {
  const mw = feedbackRateLimit({ headers: false, limit: 0 });
  const { res } = await run(mw);
  assert.equal(res.statusCode, 429);
  assert.deepEqual(res.headers, {});
});

test('check / reset : utilisable hors Express', async () => {
  const mw = feedbackRateLimit({ limit: 2, now: clock() });
  assert.equal((await mw.check('appareil-1')).remaining, 1);
  assert.equal((await mw.check('appareil-1')).allowed, true);
  const third = await mw.check('appareil-1');
  assert.equal(third.allowed, false);
  assert.equal(third.retryAfter, 3600);
  mw.reset('appareil-1');
  assert.equal((await mw.check('appareil-1')).allowed, true);
});

test('stockage partagé asynchrone (ex. Redis) : même interface, en promesses', async () => {
  const memory = createMemoryStore();
  const calls = [];
  const store = {
    hit: async (k, w) => (calls.push('hit'), memory.hit(k, w)),
    decrement: async (k) => (calls.push('decrement'), memory.decrement(k)),
    reset: async (k) => memory.reset(k),
  };
  const a = feedbackRateLimit({ limit: 1, store });
  const b = feedbackRateLimit({ limit: 1, store }); // deux processus, un seul compteur
  assert.equal((await run(a)).passed, true);
  assert.equal((await run(b)).passed, false);
  assert.deepEqual(calls, ['hit', 'hit', 'decrement']);
});

test('stockage en panne : erreur passée à next, la requête n’est pas laissée passer en silence', async () => {
  const mw = feedbackRateLimit({ store: { hit: async () => { throw new Error('redis absent'); } } });
  const res = fakeRes();
  let error;
  await mw({ ip: '1.2.3.4' }, res, (err) => (error = err));
  assert.equal(error?.message, 'redis absent');
});

test('mémoire : les compteurs expirés sont nettoyés', () => {
  const now = clock();
  const store = createMemoryStore({ now });
  for (let i = 0; i < 100; i++) store.hit(`ip-${i}`, 1000);
  assert.equal(store.size, 100);
  now.t += 61_000;
  store.hit('nouvelle', 1000);
  assert.equal(store.size, 1);
});

test('options invalides refusées tout de suite', () => {
  assert.throws(() => feedbackRateLimit({ limit: -1 }), TypeError);
  assert.throws(() => feedbackRateLimit({ limit: 2.5 }), TypeError);
  assert.throws(() => feedbackRateLimit({ windowMs: 0 }), TypeError);
});

test('vrai serveur HTTP : en-têtes et 429 visibles par le client', async (t) => {
  const mw = feedbackRateLimit({ limit: 1, key: () => 'tous' });
  const server = http.createServer((req, res) => {
    res.status = (code) => ((res.statusCode = code), res);
    res.json = (data) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    };
    mw(req, res, () => res.status(201).json({ ok: true }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/feedback`;
  const first = await fetch(url, { method: 'POST' });
  assert.equal(first.status, 201);
  assert.equal(first.headers.get('ratelimit-remaining'), '0');
  const second = await fetch(url, { method: 'POST' });
  assert.equal(second.status, 429);
  assert.equal(second.headers.get('retry-after'), '3600');
  assert.equal((await second.json()).error, 'Trop de signalements envoyés, réessaie plus tard.');
});
