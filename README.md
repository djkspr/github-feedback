# github-feedback

« Signaler un problème » / « Proposer une idée » depuis une appli : le signalement devient un ticket GitHub, et la
personne est prévenue quand le ticket est fermé, avec l'explication écrite en dernier commentaire.

Utilisée par Les Brasseurs du Pastel, Mantrailing et FamillyGrocery. CommonJS, Node ≥ 20, aucune dépendance.

## Installation

Depuis l'archive GitHub de la version (pas besoin de git ni de jeton sur le serveur, le dépôt est public) :

```sh
npm install https://github.com/djkspr/github-feedback/archive/refs/tags/v1.0.0.tar.gz
```

## Ce que fait la bibliothèque, et ce qui reste au projet

| Bibliothèque | Projet |
|---|---|
| Mise en forme du ticket (préfixe, étiquettes, contexte, capture) | Validation de la requête, limites de débit |
| Appel à l'API GitHub, dernier commentaire | Qui signale (compte, famille, anonyme) |
| Vérification d'une capture d'écran (signature du fichier) | Où la capture est gardée et servie |
| Webhook signé « ticket fermé / rouvert » | Comment prévenir la personne (e-mail, push…) |
| Faux GitHub pour les tests | |

## Utilisation

```js
const { createGithubIssues, formatIssue, decodeImage, githubWebhook, GithubError } = require('github-feedback');

const github = createGithubIssues({
  token: process.env.GITHUB_TOKEN, // jeton à accès fin : ce dépôt seul, « Issues : lecture et écriture »
  repo: 'djkspr/mon-appli',
  userAgent: 'mon-appli-api',
});

// POST /feedback
const image = body.screenshot ? decodeImage(body.screenshot, { maxBytes: 2_000_000 }) : null;
if (body.screenshot && !image) return res.status(400).json({ error: 'Capture illisible' });
// … garder l'image et obtenir son adresse publique (screenshotUrl) …
const issue = formatIssue({
  category: body.category, // bug | suggestion | idea, ou les catégories du projet (option categories)
  title: body.title,
  description: body.description,
  meta: { 'Signalé par': user.name, Page: body.page, Version: version.commit },
  screenshotUrl,
  labels: ['signalement-appli'], // étiquette qui permet au webhook de reconnaître les tickets venus de l'appli
});
try {
  const { number, html_url } = await github.createIssue(issue);
} catch (err) {
  if (err instanceof GithubError) return res.status(502).json({ error: 'Réessaie plus tard' });
  throw err;
}
```

Ticket obtenu :

```
[Bug] La carte reste grise

**Signalé par :** Timo
**Page :** /carte
**Version :** 1.0.69

Après une recherche, la carte ne s'affiche plus.

![capture d'écran](https://api.exemple.fr/feedback/screenshots/3f…)
```

Les valeurs de `meta` et le titre passent par `oneLine` : impossible d'y glisser un retour à la ligne (et donc une
fausse ligne « Signalé par »), du HTML, un lien ou une image. La description est gardée telle quelle.

### Webhook : prévenir la personne à la fermeture

Sur GitHub : Settings → Webhooks, événement « Issues », type `application/json`, secret = `GITHUB_WEBHOOK_SECRET`.

```js
// AVANT express.json() : la signature porte sur le corps brut.
app.post(
  '/feedback/github-webhook',
  express.raw({ type: () => true, limit: '2mb' }),
  githubWebhook({
    secret: process.env.GITHUB_WEBHOOK_SECRET,
    labels: ['signalement-appli'], // les autres tickets du dépôt sont ignorés
    client: github, // pour lire le dernier commentaire
    onClosed: async ({ issue, title, comment }) => {
      await notify(issue.number, `${title} : ${comment ?? 'réglé'}`);
      return { notified: 1 }; // renvoyé en JSON à GitHub ; rien → 204
    },
    onReopened: async ({ issue }) => { /* … */ },
    // respondFirst: true → 200 immédiat, traitement ensuite (envoi d'e-mail lent)
  })
);
```

### Tests

```js
const { createFakeGithub } = require('github-feedback/testing');
const fake = createFakeGithub();
fake.server.listen(0);
// createGithubIssues({ …, apiUrl: `http://127.0.0.1:${fake.server.address().port}` })
// fake.state.issues : tickets reçus ; fake.state.failWith = 500 : GitHub en panne
```

En ligne de commande, pour les tests de bout en bout : `npx fake-github 3999`.

## Publier une version

```sh
npm test
npm version minor            # ou patch / major
git push --follow-tags
```

Puis, dans chaque projet : `npm install https://github.com/djkspr/github-feedback/archive/refs/tags/v1.1.0.tar.gz`.
Ne jamais déplacer un tag déjà publié : les package-lock.json des projets gardent l'empreinte de son archive.
