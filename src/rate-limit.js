'use strict';

/**
 * Limite du nombre de signalements : chaque signalement ouvre un ticket public et consomme le
 * quota du jeton GitHub, un script en boucle ne doit pas pouvoir en créer des centaines.
 *
 * Fenêtre fixe par clé (compte, appareil, adresse IP… au choix du projet). Stockage en mémoire
 * par défaut : suffisant pour une API d'un seul processus. Pour plusieurs processus, passer un
 * `store` partagé (même interface que createMemoryStore, méthodes synchrones ou asynchrones).
 */

const DEFAULT_MESSAGE = 'Trop de signalements envoyés, réessaie plus tard.';

/** Stockage en mémoire : { hit, decrement, reset }. Les clés expirées sont nettoyées au passage. */
function createMemoryStore({ now = Date.now } = {}) {
  const entries = new Map();
  let nextSweep = 0;

  function sweep(t) {
    if (t < nextSweep) return;
    for (const [key, entry] of entries) if (entry.resetAt <= t) entries.delete(key);
    nextSweep = t + 60_000;
  }

  return {
    hit(key, windowMs) {
      const t = now();
      sweep(t);
      let entry = entries.get(key);
      if (!entry || entry.resetAt <= t) {
        entry = { count: 0, resetAt: t + windowMs };
        entries.set(key, entry);
      }
      entry.count += 1;
      return { count: entry.count, resetAt: entry.resetAt };
    },
    decrement(key) {
      const entry = entries.get(key);
      if (entry && entry.count > 0) entry.count -= 1;
    },
    reset(key) {
      if (key === undefined) entries.clear();
      else entries.delete(key);
    },
    get size() {
      return entries.size;
    },
  };
}

const defaultKey = (req) => req.ip ?? req.socket?.remoteAddress ?? 'inconnu';

/**
 * Middleware Express (ou tout serveur dont les objets req/res lui ressemblent).
 *
 * @param {object} [options]
 * @param {number|function} [options.limit=5]          envois permis par fenêtre, ou (req) => nombre
 * @param {number} [options.windowMs=3600000]           durée de la fenêtre (1 h)
 * @param {function} [options.key]                      (req) => clé ; adresse IP par défaut.
 *                                                      null / undefined → adresse IP.
 * @param {function} [options.skip]                     (req) => true pour ne pas limiter (tests…)
 * @param {boolean} [options.countFailed=true]          false : un envoi qui échoue (réponse ≥ 400 :
 *                                                      formulaire incomplet, GitHub en panne) est
 *                                                      rendu à la personne
 * @param {string|function} [options.message]           texte du 429, ou (req, info) => texte
 * @param {function} [options.onLimited]                (req, res, info) : réponse entièrement au
 *                                                      choix du projet (remplace message)
 * @param {boolean} [options.headers=true]              en-têtes RateLimit-* et Retry-After
 * @param {object} [options.store]                      { hit(key, windowMs), decrement(key), reset(key) }
 * @param {function} [options.now]                      horloge (tests)
 *
 * Le middleware a aussi :
 *  - check(key) → { allowed, limit, remaining, resetAt, retryAfter } : compte un envoi hors Express ;
 *  - reset(key?) : remet un compteur (ou tous) à zéro.
 */
function feedbackRateLimit(options = {}) {
  const {
    limit = 5,
    windowMs = 3_600_000,
    key = defaultKey,
    skip,
    countFailed = true,
    message = DEFAULT_MESSAGE,
    onLimited,
    headers = true,
    now = Date.now,
  } = options;
  const store = options.store ?? createMemoryStore({ now });

  if (!(Number.isFinite(windowMs) && windowMs > 0)) throw new TypeError('windowMs doit être un nombre positif');
  if (typeof limit !== 'function' && !(Number.isInteger(limit) && limit >= 0)) {
    throw new TypeError('limit doit être un entier positif ou une fonction');
  }

  async function count(k, max) {
    const { count: used, resetAt } = await store.hit(k, windowMs);
    const retryAfter = Math.max(0, Math.ceil((resetAt - now()) / 1000));
    return { allowed: used <= max, limit: max, used, remaining: Math.max(0, max - used), resetAt, retryAfter, key: k };
  }

  const resolveLimit = async (req) => (typeof limit === 'function' ? await limit(req) : limit);

  async function middleware(req, res, next) {
    try {
      if (skip && (await skip(req))) return next();
      const k = String((await key(req)) ?? defaultKey(req));
      const info = await count(k, await resolveLimit(req));

      if (headers && typeof res.setHeader === 'function') {
        res.setHeader('RateLimit-Limit', String(info.limit));
        res.setHeader('RateLimit-Remaining', String(info.remaining));
        res.setHeader('RateLimit-Reset', String(info.retryAfter));
      }

      if (!info.allowed) {
        // Un envoi refusé n'est pas compté : le compteur reste à la limite, rouvert à la fin de la fenêtre.
        await store.decrement?.(k);
        if (headers && typeof res.setHeader === 'function') res.setHeader('Retry-After', String(info.retryAfter));
        if (onLimited) return await onLimited(req, res, info);
        const text = typeof message === 'function' ? await message(req, info) : message;
        return res.status(429).json({ error: text, retryAfter: info.retryAfter });
      }

      if (!countFailed && typeof res.on === 'function') {
        let refunded = false;
        const refund = () => {
          if (refunded || res.statusCode < 400) return;
          refunded = true;
          Promise.resolve(store.decrement?.(k)).catch(() => {});
        };
        res.on('finish', refund);
      }
      return next();
    } catch (err) {
      return next(err);
    }
  }

  middleware.check = async (k, max) => {
    const info = await count(String(k), max ?? (typeof limit === 'function' ? await limit() : limit));
    if (!info.allowed) await store.decrement?.(String(k));
    return info;
  };
  middleware.reset = (k) => store.reset?.(k === undefined ? undefined : String(k));
  middleware.store = store;
  return middleware;
}

module.exports = { feedbackRateLimit, createMemoryStore, DEFAULT_MESSAGE };
