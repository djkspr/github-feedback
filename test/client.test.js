'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createGithubIssues, GithubError } = require('../src');
const { createFakeGithub } = require('../src/testing/fake-github');

let fake;
let apiUrl;

before(async () => {
  fake = createFakeGithub({ firstNumber: 1 });
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  apiUrl = `http://127.0.0.1:${fake.server.address().port}/`;
});
after(() => fake.server.close());
beforeEach(() => {
  fake.state.failWith = null;
});

test('création du ticket avec le jeton, puis dernier commentaire', async () => {
  const github = createGithubIssues({ token: 'jeton', repo: 'moi/appli', apiUrl, userAgent: 'appli-test' });
  const created = await github.createIssue({ title: '[Bug] t', body: 'b', labels: ['bug'] });
  assert.deepEqual(created, { number: 1, html_url: 'https://github.com/moi/appli/issues/1' });
  const [issue] = fake.state.issues;
  assert.equal(issue.repo, 'moi/appli');
  assert.equal(issue.authorization, 'Bearer jeton');
  assert.equal(issue.userAgent, 'appli-test');
  assert.deepEqual(issue.labels, ['bug']);

  assert.equal(await github.lastComment({ number: 1, comments: 0 }), null, 'sans commentaire : rien à lire');
  issue.comments.push({ body: 'Premier échange' }, { body: '  Corrigé dans la 1.2.\n' });
  assert.equal(await github.lastComment({ number: 1, comments: 2 }), 'Corrigé dans la 1.2.');
  assert.equal(await github.lastComment(1), 'Corrigé dans la 1.2.');
  assert.equal(await github.lastComment(1, { maxLength: 7 }), 'Corrigé');
  assert.equal(await github.lastComment(999), null, 'ticket inconnu : null, pas d’erreur');
});

test('GitHub refuse ou ne répond pas : GithubError avec le code', async () => {
  const github = createGithubIssues({ token: 'jeton', repo: 'moi/appli', apiUrl });
  fake.state.failWith = 422;
  await assert.rejects(github.createIssue({ title: 't', body: 'b' }), (err) => {
    assert.ok(err instanceof GithubError);
    assert.equal(err.status, 422);
    assert.match(err.details, /simulated failure/);
    return true;
  });
  const down = createGithubIssues({ token: 'jeton', repo: 'moi/appli', apiUrl: 'http://127.0.0.1:1' });
  await assert.rejects(down.createIssue({ title: 't', body: 'b' }), (err) => err instanceof GithubError && err.status === 0);
  assert.equal(await down.lastComment({ number: 1, comments: 3 }), null);
});

test('fetch global lu à chaque appel (remplaçable dans les tests des projets)', async () => {
  const github = createGithubIssues({ token: 'jeton', repo: 'moi/appli' });
  const real = globalThis.fetch;
  let asked;
  globalThis.fetch = async (url, init) => {
    asked = { url, init };
    return { ok: true, json: async () => ({ number: 7, html_url: 'h', extra: 'ignoré' }) };
  };
  try {
    assert.deepEqual(await github.createIssue({ title: 't', body: 'b' }), { number: 7, html_url: 'h' });
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(asked.url, 'https://api.github.com/repos/moi/appli/issues');
  assert.equal(asked.init.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(asked.init.headers['Content-Type'], 'application/json');
});

test('réglages invalides refusés dès la création', () => {
  assert.throws(() => createGithubIssues({ repo: 'moi/appli' }), /Jeton/);
  assert.throws(() => createGithubIssues({ token: 't', repo: 'appli' }), /Dépôt/);
  assert.throws(() => createGithubIssues({ token: 't', repo: 'moi/appli/../x' }), /Dépôt/);
});
