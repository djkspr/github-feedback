'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { githubWebhook, verifySignature } = require('../src');

const SECRET = 'secret-de-test';
const sign = (raw, secret = SECRET) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

/** Requête comme celle d'Express derrière express.raw(), et réponse qui note ce qui est renvoyé. */
function call(handler, payload, { event = 'issues', secret = SECRET, raw } = {}) {
  const body = raw ?? Buffer.from(JSON.stringify(payload));
  const req = { body, headers: { 'x-github-event': event, 'x-hub-signature-256': sign(body, secret) } };
  const res = {
    statusCode: 200,
    sent: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    end() {
      this.sent ??= null;
      return this;
    },
    json(data) {
      this.sent = data;
      return this;
    },
  };
  return Promise.resolve(handler(req, res)).then(() => res);
}

const closed = (extra = {}) => ({
  action: 'closed',
  issue: { number: 12, title: '[Bug] Le minuteur', comments: 2, labels: [{ name: 'bug' }, { name: 'signalement-famille' }], ...extra },
});

test('fermeture d’un ticket de l’appli : gestionnaire appelé avec le titre et le dernier commentaire', async () => {
  const events = [];
  const client = { lastComment: async (issue) => (issue.comments ? 'Corrigé' : null) };
  const handler = githubWebhook({
    secret: SECRET,
    labels: ['signalement-famille'],
    client,
    onClosed: (e) => (events.push(e), { notified: 1 }),
    onReopened: (e) => void events.push(e),
  });

  const res = await call(handler, closed());
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.sent, { notified: 1 });
  assert.equal(events[0].title, 'Le minuteur');
  assert.equal(events[0].comment, 'Corrigé');
  assert.deepEqual(events[0].labels, ['bug', 'signalement-famille']);

  const reopened = await call(handler, { ...closed(), action: 'reopened' });
  assert.equal(reopened.statusCode, 204);
  assert.equal(events[1].comment, null, 'pas de commentaire lu à la réouverture');
});

test('ignorés (204) : autres tickets, autres actions, autres événements ; refusés : signature, corps illisible', async () => {
  let calls = 0;
  const handler = githubWebhook({ secret: SECRET, labels: ['signalement-famille'], onClosed: () => void calls++ });
  assert.equal((await call(handler, closed({ labels: [{ name: 'bug' }] }))).statusCode, 204);
  assert.equal((await call(handler, { ...closed(), action: 'reopened' })).statusCode, 204, 'pas de gestionnaire');
  assert.equal((await call(handler, { ...closed(), action: 'labeled' })).statusCode, 204);
  assert.equal((await call(handler, closed(), { event: 'issue_comment' })).statusCode, 204);
  assert.equal((await call(handler, { zen: 'ping' }, { event: 'ping' })).statusCode, 204);
  assert.equal((await call(handler, closed(), { secret: 'mauvais' })).statusCode, 401);
  assert.equal((await call(handler, null, { raw: Buffer.from('{pas du json') })).statusCode, 400);
  assert.equal(calls, 0);
  assert.equal((await call(handler, closed({ labels: ['signalement-famille'] }))).statusCode, 204, 'étiquettes en texte');
  assert.equal(calls, 1);
});

test('respondFirst : 200 tout de suite, traitement ensuite, erreur journalisée sans planter', async () => {
  const logs = [];
  const handler = githubWebhook({
    secret: SECRET,
    labels: ['signalement-client'],
    respondFirst: true,
    log: (m) => logs.push(m),
    onClosed: async () => {
      throw new Error('SMTP en panne');
    },
  });
  const res = await call(handler, closed({ labels: [{ name: 'signalement-client' }] }));
  assert.equal(res.statusCode, 200);
  assert.match(logs[0], /#12 .*SMTP en panne/);
  assert.equal((await call(handler, closed())).statusCode, 200, 'même ignoré, GitHub a déjà sa réponse');

  const failing = githubWebhook({ secret: SECRET, labels: ['bug'], log: () => {}, onClosed: () => Promise.reject(new Error('x')) });
  assert.equal((await call(failing, closed())).statusCode, 500);
});

test('verifySignature : secret absent, corps déjà converti ou signature d’une autre longueur → refusé', () => {
  const raw = Buffer.from('{}');
  assert.equal(verifySignature(raw, sign(raw), SECRET), true);
  assert.equal(verifySignature(raw, sign(raw), ''), false);
  assert.equal(verifySignature({}, sign(raw), SECRET), false);
  assert.equal(verifySignature(raw, 'sha256=abc', SECRET), false);
  assert.equal(verifySignature(raw, undefined, SECRET), false);
  assert.throws(() => githubWebhook({ secret: SECRET, labels: [] }), /étiquettes/);
});
