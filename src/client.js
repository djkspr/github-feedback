'use strict';

/** Réponse en erreur de l'API GitHub : `status` (code HTTP, 0 si GitHub injoignable) et `details` (début de la réponse). */
class GithubError extends Error {
  constructor(status, details) {
    super(status ? `GitHub ${status}` : 'GitHub injoignable');
    this.name = 'GithubError';
    this.status = status;
    this.details = details;
  }
}

/**
 * Accès aux tickets d'un dépôt. Le jeton n'a besoin que du droit « Issues : lecture et écriture » sur ce seul dépôt
 * (jeton à accès fin), et reste côté serveur.
 *
 * @param {object} options
 * @param {string} options.token
 * @param {string} options.repo « propriétaire/dépôt »
 * @param {string} [options.apiUrl] autre adresse que https://api.github.com (faux GitHub des tests)
 * @param {string} [options.userAgent] exigé par GitHub : le nom de l'appli
 * @param {typeof fetch} [options.fetchImpl] par défaut le fetch global, lu à chaque appel (remplaçable dans les tests)
 */
function createGithubIssues({ token, repo, apiUrl = 'https://api.github.com', userAgent = 'github-feedback', fetchImpl } = {}) {
  if (!token) throw new TypeError('Jeton GitHub manquant');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new TypeError(`Dépôt GitHub invalide : ${repo}`);
  const base = `${String(apiUrl).replace(/\/+$/, '')}/repos/${repo}/issues`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': userAgent,
  };
  const call = (url, init = {}) => (fetchImpl ?? globalThis.fetch)(url, { ...init, headers: { ...headers, ...init.headers } });

  return {
    repo,

    /**
     * Crée le ticket. Lève une GithubError si GitHub refuse ou ne répond pas.
     * @param {{title: string, body: string, labels?: string[]}} issue (cf. formatIssue)
     * @returns {Promise<{number: number, html_url: string}>}
     */
    async createIssue({ title, body, labels = [] }) {
      let res;
      try {
        res = await call(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, body, labels }),
        });
      } catch (err) {
        throw new GithubError(0, err.message);
      }
      if (!res.ok) throw new GithubError(res.status, (await res.text().catch(() => '')).slice(0, 300));
      const issue = await res.json();
      return { number: issue.number, html_url: issue.html_url };
    },

    /**
     * Dernier commentaire du ticket : en général l'explication écrite au moment de le fermer, à transmettre à la
     * personne qui a signalé (qui ne voit pas le dépôt s'il est privé). null s'il n'y en a pas ou si GitHub ne répond
     * pas : ce n'est jamais une raison de ne pas la prévenir.
     *
     * @param {number|{number: number, comments?: number}} issue numéro, ou le ticket reçu par le webhook (qui dit
     *   combien il a de commentaires : aucun appel à GitHub s'il n'en a pas)
     * @param {{maxLength?: number}} [options]
     * @returns {Promise<string|null>}
     */
    async lastComment(issue, { maxLength = 2000 } = {}) {
      const number = typeof issue === 'object' ? issue?.number : issue;
      if (typeof issue === 'object' && !issue?.comments) return null;
      if (!Number.isInteger(number)) return null;
      try {
        const res = await call(`${base}/${number}/comments?per_page=100`);
        if (!res.ok) return null;
        const comments = await res.json();
        const last = Array.isArray(comments) ? comments.at(-1)?.body : null;
        return last ? String(last).trim().slice(0, maxLength) || null : null;
      } catch {
        return null;
      }
    },
  };
}

module.exports = { createGithubIssues, GithubError };
