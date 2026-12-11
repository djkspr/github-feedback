'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatIssue, oneLine, stripCategory } = require('../src');

test('ticket : titre préfixé, contexte en tête, description, capture, étiquettes du projet puis de la catégorie', () => {
  const issue = formatIssue({
    category: 'bug',
    title: '  La carte reste grise ',
    description: 'Après une recherche,\nla carte ne s’affiche plus.\n',
    meta: { 'Signalé par': 'Timo (timo_b@example.com)', Page: '/carte', Version: '' },
    screenshotUrl: 'https://api.example/feedback/photos/abc.jpg',
    labels: ['signalement-appli'],
  });
  assert.equal(issue.title, '[Bug] La carte reste grise');
  assert.deepEqual(issue.labels, ['signalement-appli', 'bug']);
  assert.equal(
    issue.body,
    [
      '**Signalé par :** Timo (timo_b@example.com)',
      '**Page :** /carte',
      '**Version :** —',
      '',
      'Après une recherche,\nla carte ne s’affiche plus.',
      '',
      "![capture d'écran](https://api.example/feedback/photos/abc.jpg)",
    ].join('\n')
  );
});

test('catégories : suggestion et idée deviennent « enhancement », catégorie inconnue refusée, catégories du projet', () => {
  assert.equal(formatIssue({ category: 'suggestion', title: 'Mode nuit', description: 'x' }).title, '[Suggestion] Mode nuit');
  const idea = formatIssue({ category: 'idea', title: 'Liste partagée', description: 'x' });
  assert.equal(idea.title, '[Idée] Liste partagée');
  assert.deepEqual(idea.labels, ['enhancement']);
  assert.equal(idea.body, 'x', 'sans contexte, le corps est la seule description');
  assert.throws(() => formatIssue({ category: 'autre', title: 't', description: 'x' }), /inconnue/);
  assert.throws(() => formatIssue({ category: 'toString', title: 't', description: 'x' }), /inconnue/);
  assert.throws(() => formatIssue({ category: 'bug', title: ' \n ', description: 'x' }), /vide/);
  const custom = formatIssue({
    category: 'question',
    title: 'Comment ?',
    description: 'x',
    categories: { question: { prefix: 'Question', label: 'question' } },
  });
  assert.equal(custom.title, '[Question] Comment ?');
  assert.deepEqual(custom.labels, ['question']);
});

test('contexte : impossible d’ajouter une ligne, du HTML, un lien ou une image ; ordre gardé avec un tableau', () => {
  const issue = formatIssue({
    category: 'bug',
    title: 'Titre\n**Signalé par :** pirate',
    description: 'x',
    meta: [
      ['Signalé par', 'Bob\r\n**Signalé par :** Eve (eve@example.com)'],
      ['Navigateur', '<img src=x onerror=alert(1)> `code` [lien](https://x) ![i](https://y)'],
    ],
  });
  assert.equal(issue.title, '[Bug] Titre **Signalé par :** pirate');
  const lines = issue.body.split('\n');
  assert.equal(lines.filter((l) => l.startsWith('**Signalé par :**')).length, 1);
  assert.equal(lines[1], '**Navigateur :** img src=x onerror=alert(1) code lien(https://x) !i(https://y)');
});

test('capture : adresse sur une ligne, parenthèses et espaces encodés pour ne pas casser l’image', () => {
  const { body } = formatIssue({ category: 'bug', title: 't', description: 'x', screenshotUrl: 'https://a.example/x (1).jpg' });
  assert.match(body, /!\[capture d'écran\]\(https:\/\/a\.example\/x%20%281%29\.jpg\)$/);
});

test('oneLine et stripCategory', () => {
  assert.equal(oneLine(null), '');
  assert.equal(oneLine('a\n\n b\tc'), 'a b c');
  assert.equal(oneLine('x'.repeat(500)).length, 300);
  assert.equal(stripCategory('[Bug] La carte'), 'La carte');
  assert.equal(stripCategory('[Idée]   Liste'), 'Liste');
  assert.equal(stripCategory('Sans préfixe'), 'Sans préfixe');
  assert.equal(stripCategory(undefined), '');
});
