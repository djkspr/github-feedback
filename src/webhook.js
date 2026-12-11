'use strict';

const crypto = require('node:crypto');
const { stripCategory } = require('./format');

/**
 * Signature d'un webhook GitHub (en-tête X-Hub-Signature-256) : calculée sur les octets reçus, avant tout
 * express.json(). Sans secret configuré, tout est refusé.
 */
function verifySignature(rawBody, signature, secret) {
  if (!secret || typeof signature !== 'string' || !Buffer.isBuffer(rawBody)) return false;
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/**
 * Gestionnaire Express du webhook « Issues » du dépôt : GitHub prévient de la fermeture (ou réouverture) d'un ticket,
 * le projet prévient la personne qui l'avait signalé.
 *
 * À monter AVANT express.json(), derrière express.raw() : `req.body` doit être le corps brut (Buffer).
 *
 *     app.post('/feedback/github-webhook', express.raw({ type: () => true, limit: '2mb' }), githubWebhook({ … }));
 *
 * Réponses : 401 signature invalide, 400 corps illisible, 204 événement ignoré (autre ticket, autre action, ping),
 * sinon ce que renvoie le gestionnaire (objet → JSON, rien → 204). Avec `respondFirst`, 200 tout de suite puis
 * traitement (GitHub n'attend pas l'envoi d'un e-mail).
 *
 * @param {object} options
 * @param {string} options.secret GITHUB_WEBHOOK_SECRET, le même que dans les réglages du webhook sur GitHub
 * @param {string[]} options.labels étiquettes des tickets venus de l'appli ; les autres tickets du dépôt sont ignorés
 * @param {{lastComment: Function}} [options.client] createGithubIssues(…) : pour lire le dernier commentaire
 * @param {(event: WebhookEvent) => any} [options.onClosed]
 * @param {(event: WebhookEvent) => any} [options.onReopened]
 * @param {boolean} [options.respondFirst]
 * @param {(message: string, err?: Error) => void} [options.log]
 *
 * @typedef {object} WebhookEvent
 * @property {object} issue le ticket tel que GitHub l'envoie (number, title, body, labels, comments…)
 * @property {string} title titre sans le préfixe de catégorie
 * @property {string[]} labels noms des étiquettes du ticket
 * @property {string|null} comment dernier commentaire (fermeture seulement)
 * @property {object} payload tout ce que GitHub a envoyé
 */
function githubWebhook({ secret, labels, client = null, onClosed, onReopened, respondFirst = false, log = console.error }) {
  if (!Array.isArray(labels) || !labels.length) throw new TypeError('githubWebhook : étiquettes des signalements manquantes');
  const handlers = { closed: onClosed, reopened: onReopened };

  return async (req, res) => {
    if (!verifySignature(req.body, req.headers['x-hub-signature-256'], secret)) {
      log('Webhook GitHub : signature invalide ou secret manquant côté serveur');
      return res.status(401).end();
    }
    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).end();
    }
    if (respondFirst) res.status(200).end();

    const issue = payload?.issue;
    const issueLabels = (issue?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
    const ours = req.headers['x-github-event'] === 'issues' && issueLabels.some((l) => labels.includes(l));
    const handler = ours ? handlers[payload.action] : null;
    if (!handler) {
      if (!respondFirst) res.status(204).end();
      return;
    }

    try {
      const comment = payload.action === 'closed' && client ? await client.lastComment(issue) : null;
      const result = await handler({ issue, title: stripCategory(issue.title), labels: issueLabels, comment, payload });
      if (!respondFirst) {
        if (result === undefined || result === null) res.status(204).end();
        else res.json(result);
      }
    } catch (err) {
      log(`Webhook GitHub : ticket #${issue.number} (${payload.action}) non traité — ${err.message}`, err);
      if (!respondFirst) res.status(500).end();
    }
  };
}

module.exports = { githubWebhook, verifySignature };
