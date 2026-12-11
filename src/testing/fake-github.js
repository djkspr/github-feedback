#!/usr/bin/env node
'use strict';

// Faux GitHub pour les tests des signalements : garde les tickets créés et sert leurs commentaires.
// Dans un test : const { createFakeGithub } = require('@djkspr/github-feedback/testing') ; en ligne de commande (tests e2e) :
// `npx fake-github 3999`.
//
//   POST /repos/:owner/:repo/issues               crée un ticket (number, html_url)
//   GET  /repos/:owner/:repo/issues/:n/comments   commentaires du ticket
//   GET  /__issues                                les tickets reçus (pour les tests)
//   POST /__issues/:n/comments { body }           ajoute un commentaire (pour les tests)
//   GET  /health
const http = require('node:http');

/**
 * @param {{failWith?: number|null, firstNumber?: number}} [options] failWith : code HTTP renvoyé à chaque création de
 *   ticket (GitHub en panne) ; firstNumber : premier numéro (par défaut tiré de l'heure, pour ne jamais retomber sur
 *   un numéro déjà gardé en base par un lancement précédent)
 */
function createFakeGithub({ failWith = null, firstNumber = (Date.now() % 1_000_000_000) + 1 } = {}) {
  const state = { issues: [], failWith, next: firstNumber };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    let body = null;
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    } catch {
      return send(400, { message: 'Problems parsing JSON' });
    }
    const url = new URL(req.url, 'http://x');
    let m;
    if (url.pathname === '/health') return send(200, { ok: true });
    if (url.pathname === '/__issues' && req.method === 'GET') return send(200, state.issues);
    if ((m = /^\/__issues\/(\d+)\/comments$/.exec(url.pathname)) && req.method === 'POST') {
      const issue = state.issues.find((i) => i.number === Number(m[1]));
      if (!issue) return send(404, { message: 'Not Found' });
      issue.comments.push({ body: body?.body });
      return send(201, {});
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/issues$/.exec(url.pathname)) && req.method === 'POST') {
      if (state.failWith) return send(state.failWith, { message: 'simulated failure' });
      const number = state.next++;
      const issue = {
        number,
        repo: m[1],
        html_url: `https://github.com/${m[1]}/issues/${number}`,
        title: body?.title,
        body: body?.body,
        labels: body?.labels,
        authorization: req.headers.authorization,
        userAgent: req.headers['user-agent'],
        comments: [],
      };
      state.issues.push(issue);
      return send(201, { number, html_url: issue.html_url });
    }
    if ((m = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(url.pathname)) && req.method === 'GET') {
      const issue = state.issues.find((i) => i.number === Number(m[1]));
      return issue ? send(200, issue.comments) : send(404, { message: 'Not Found' });
    }
    send(404, { message: 'Not Found' });
  });

  return { server, state };
}

if (require.main === module) {
  const port = Number(process.argv[2] || 3999);
  createFakeGithub().server.listen(port, () => console.log(`Faux GitHub sur le port ${port}`));
}

module.exports = { createFakeGithub };
