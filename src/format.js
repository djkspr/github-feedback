'use strict';

/**
 * Catégories connues : préfixe du titre du ticket et étiquette GitHub. Un projet peut passer les siennes à formatIssue
 * (`categories`), en complétant ou en remplaçant celles-ci.
 */
const DEFAULT_CATEGORIES = Object.freeze({
  bug: Object.freeze({ prefix: 'Bug', label: 'bug' }),
  suggestion: Object.freeze({ prefix: 'Suggestion', label: 'enhancement' }),
  idea: Object.freeze({ prefix: 'Idée', label: 'enhancement' }),
});

const MAX_META_LENGTH = 300;
const MAX_TITLE_LENGTH = 200;

/**
 * Texte sûr sur une seule ligne du ticket : pas de retour à la ligne (qui permettrait d'inventer une ligne
 * « **Signalé par :** » de plus), ni HTML, ni code, ni lien ou image Markdown. Les `*` et `_` restent : ils font au
 * pire de l'italique, et une adresse e-mail en contient souvent.
 */
function oneLine(value, maxLength = MAX_META_LENGTH) {
  return String(value ?? '')
    .replace(/[\r\n\u2028\u2029\t]+/g, ' ')
    .replace(/[<>`[\]]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** Titre du ticket sans le préfixe de catégorie : « [Bug] La carte reste grise » → « La carte reste grise ». */
function stripCategory(title) {
  return String(title ?? '').replace(/^\[[^\]]*\]\s*/, '');
}

/**
 * Titre, corps et étiquettes du ticket, mis en forme de la même façon dans tous les projets :
 *
 *     **Signalé par :** …          ← une ligne par entrée de `meta`, dans l'ordre donné
 *     **Page :** …
 *
 *     Description, telle qu'écrite par la personne
 *
 *     ![capture d'écran](https://…)
 *
 * @param {object} report
 * @param {string} report.category clé de `categories` (bug, suggestion, idea…)
 * @param {string} report.title
 * @param {string} report.description texte libre, gardé tel quel (Markdown compris)
 * @param {Record<string, unknown>|Array<[string, unknown]>} [report.meta] contexte : qui, page, version… ; valeur
 *   vide → « — »
 * @param {string|null} [report.screenshotUrl] adresse publique de la capture d'écran, affichée dans le ticket
 * @param {string[]} [report.labels] étiquettes propres au projet (ex. « signalement-client »), avant celle de la catégorie
 * @param {Record<string, {prefix: string, label: string}>} [report.categories]
 * @returns {{title: string, body: string, labels: string[]}}
 */
function formatIssue({ category, title, description, meta = [], screenshotUrl = null, labels = [], categories = DEFAULT_CATEGORIES }) {
  const kind = Object.hasOwn(categories, category) ? categories[category] : null;
  if (!kind) throw new TypeError(`Catégorie de signalement inconnue : ${category}`);
  const cleanTitle = oneLine(title, MAX_TITLE_LENGTH);
  if (!cleanTitle) throw new TypeError('Titre du signalement vide');

  const entries = Array.isArray(meta) ? meta : Object.entries(meta);
  const lines = entries.map(([name, value]) => `**${oneLine(name, 60)} :** ${oneLine(value) || '—'}`);
  if (lines.length) lines.push('');
  lines.push(String(description ?? '').trim());
  if (screenshotUrl) lines.push('', `![capture d'écran](${oneLine(screenshotUrl, 2000).replace(/[()\s]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))})`);

  return {
    title: `[${kind.prefix}] ${cleanTitle}`,
    body: lines.join('\n'),
    labels: [...new Set([...labels, kind.label])],
  };
}

module.exports = { formatIssue, oneLine, stripCategory, DEFAULT_CATEGORIES };
