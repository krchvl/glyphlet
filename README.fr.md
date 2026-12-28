<div align="center">

<img src="src/assets/brand/glyphlet-icon-light-vector.svg" alt="Logo de Glyphlet" width="76" />

# Glyphlet

**Traduction privée. Là où vous lisez.**

Des pages web et du texte traduits sur votre appareil. Sans compte. Sans clé d’API de traduction.

[![Status: Preview](https://img.shields.io/badge/status-preview-64748B?style=flat-square)](#installation)
[![Chrome 127+](https://img.shields.io/badge/Chrome-127%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](docs/compatibility.md)
[![Firefox Desktop 149+](https://img.shields.io/badge/Firefox-149%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](docs/compatibility.md)
[![Translation: On device](https://img.shields.io/badge/translation-on_device-4D4CEB?style=flat-square)](#confidentialité-et-sécurité)

[English](README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · **Français** · [Italiano](README.it.md) · [简体中文](README.zh-CN.md)

La traduction couvre les sections destinées aux utilisateurs. Le développement, les commandes de vérification et l’architecture ne sont décrits que dans le [README en anglais](README.md).

</div>

## Traduire dans la fenêtre contextuelle

Choisissez une paire de langues, saisissez ou collez du texte et lisez la traduction côte à côte. Inversez le sens lorsque la conversation change de direction.

<p align="center">
  <img src="docs/media/text-translation.gif" alt="La vraie fenêtre contextuelle de Glyphlet : saisie d’un texte anglais, obtention de l’espagnol, échange des langues et traduction d’une nouvelle phrase espagnole vers l’anglais" width="504" />
</p>

<p align="center">
  <sub>Anglais → espagnol → anglais · Vraie traduction locale · Jusqu’à 5 000 caractères</sub>
</p>

## Lire toute la page

Traduisez sur place le contenu compatible de la page, conservez les liens et la mise en forme en ligne pris en charge, puis revenez à l’original avec **Rétablir l’original**.

![Traduction d’un article anglais vers l’espagnol et restauration de la page d’origine](docs/media/page-translation.gif)

<details>
<summary>Voir la page traduite en image fixe</summary>

![Page traduite de l’anglais vers l’espagnol à côté des contrôles de page de Glyphlet](docs/media/page-translation.png)

</details>

## Votre thème, votre espace

Le même espace compact en **Système**, **Clair** et **Sombre**, avec des sélecteurs de langue avec recherche et des commandes de copie à portée de main.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-dark.png" />
    <img src="docs/media/popup-light.png" alt="Traducteur de texte compact de Glyphlet affichant l’anglais et l’espagnol côte à côte dans le thème préféré du lecteur" width="460" />
  </picture>
</p>

<p align="center">
  <sub><a href="docs/media/popup-light.png">Voir clair</a> · <a href="docs/media/popup-dark.png">Voir sombre</a> · <a href="docs/media/README.md">À propos des captures</a></sub>
</p>

### La traduction de page à portée de main

L’offre compacte **« Traduire cette page ? »** se trouve au-dessus du traducteur de texte. Ouvrez-la pour choisir les langues de la page, lancer la traduction et ajuster la traduction automatique et les suggestions pour le site.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-offer-dark.png" />
    <img src="docs/media/popup-offer-light.png" alt="Traducteur de texte de Glyphlet avec l’offre compacte pour traduire la page et la direction anglais vers espagnol au-dessus" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-page-controls-dark.png" />
    <img src="docs/media/popup-page-controls-light.png" alt="Contrôles de traduction de page déployés avec sélecteurs de langue source et cible, action de traduction de la page, traduction automatique du site et préférences de suggestions" width="420" />
  </picture>
</p>

<p align="center">
  <sub>Offre : <a href="docs/media/popup-offer-light.png">clair</a> / <a href="docs/media/popup-offer-dark.png">sombre</a> · Contrôles de page : <a href="docs/media/popup-page-controls-light.png">clair</a> / <a href="docs/media/popup-page-controls-dark.png">sombre</a></sub>
</p>

## Conçu pour la lecture quotidienne

| Local par conception                                                                                                 | Pages familières                                                                                                    | Préférences personnelles                                                                                                   |
| :------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------- |
| Bergamot s’exécute sur votre appareil. Les ressources linguistiques téléchargées sont réutilisées pour les traductions suivantes. | Traduisez sur place, conservez la structure prise en charge de la page et rétablissez l’original au besoin.           | Enregistrez des paires de langues, traduisez les sites automatiquement et contrôlez les sites et langues qui proposent la traduction. |

Les dictionnaires intégrés et vos propres phrases enregistrées assurent la cohérence des traductions de phrases ou de segments entiers. Les ressources linguistiques sont téléchargées lors de la première demande de traduction ; modifier une préférence ne lance aucun téléchargement. Les directions disponibles proviennent du catalogue intégré, et certaines passent par une langue intermédiaire.

L’interface suit par défaut la langue du navigateur (anglais, russe, allemand, espagnol, français, italien ou chinois simplifié) et peut être modifiée dans les paramètres ; les langues de traduction se choisissent séparément dans la fenêtre contextuelle.

---

## Installation

Glyphlet est en aperçu. Compilez le code source actuel pour essayer la version décrite ici.

**Prérequis :** Node.js >= 22.15.0 et pnpm 12.16.1, comme indiqué dans [package.json](package.json). Utilisez pnpm pour installer les dépendances et exécuter les scripts du projet.

```sh
git clone https://github.com/krchvl/glyphlet.git
cd glyphlet
pnpm install --frozen-lockfile
```

### Chrome / Chromium

```sh
pnpm build
```

1. Ouvrez `chrome://extensions` et activez le **mode développeur**.
2. Choisissez **Charger l’extension non empaquetée** et sélectionnez `.output/chrome-mv3`.
3. Épinglez Glyphlet, ouvrez une page web et choisissez une paire de langues dans la fenêtre contextuelle.

### Firefox pour ordinateur

```sh
pnpm build:firefox
```

1. Ouvrez `about:debugging#/runtime/this-firefox`.
2. Choisissez **Charger un module temporaire** et sélectionnez `.output/firefox-mv3/manifest.json`.
3. Accordez à l’extension l’accès aux pages que vous souhaitez traduire.

Les modules temporaires de Firefox sont supprimés au redémarrage du navigateur. Les versions minimales configurées sont Chrome 127 et Firefox Desktop 149 ; consultez la [compatibilité avec les navigateurs](docs/compatibility.md) pour les détails d’exécution et les restrictions.

Les compilations de production téléchargent et vérifient par empreinte les fichiers du moteur épinglés. Une connexion réseau est aussi nécessaire pour le premier téléchargement des ressources d’une paire de langues.

## Confidentialité et sécurité

- **Traduction locale :** le contenu des pages, le texte saisi et les phrases du dictionnaire sont traités sur votre appareil, sans API de traduction distante.
- **Ressources vérifiées :** les données linguistiques proviennent du CDN de Mozilla configuré dans le catalogue intégré. L’installation vérifie la taille des fichiers et les empreintes SHA-256. Le code exécutable du moteur est fourni avec l’extension.
- **Stockage local :** les préférences, le dernier texte saisi et le dernier résultat réussi sont enregistrés dans `storage.local` ; les fichiers de langue et les dictionnaires dans IndexedDB. Les paramètres de confidentialité permettent d’effacer le texte enregistré et les choix de traduction de pages.
- **Accès explicite du navigateur :** l’accès aux hôtes HTTP/HTTPS active la traduction de pages ; la navigation dans les cadres utilise `webNavigation`. Chromium utilise aussi un document hors écran et une règle d’en-tête de requête propre au CDN.
- **Contenu non fiable :** les messages d’exécution sont validés, le HTML traduit suit une liste d’autorisation stricte et le DOM d’origine est conservé pour la restauration.

Voir le [modèle de sécurité](docs/security.md), les [autorisations du navigateur](docs/compatibility.md) et le [cycle de vie des modèles](docs/models.md) pour les détails d’implémentation.

<details>
<summary>Restrictions du navigateur et périmètre actuel</summary>

Glyphlet traduit actuellement le contenu HTML compatible des pages et le texte saisi dans sa fenêtre contextuelle. Les pages internes du navigateur, les boutiques d’extensions et les visionneuses PDF intégrées sont restreintes. Les blocs de page complexes peuvent rester dans leur langue d’origine lorsque la reconstruction sûre n’est pas possible.

Les suggestions de langue de la page utilisent la langue déclarée du document. Les remplacements par dictionnaire exigent une correspondance sans ambiguïté de tout le segment ou de la phrase ; les termes partiels dans des phrases plus longues et des segments HTML ne sont pas remplacés.

La qualité, la vitesse et l’espace de stockage dépendent des ressources linguistiques, du matériel et de la structure de la page. Voir l’[état du projet](PROJECT_STATE.md) et les [risques techniques](docs/technical-risks.md) pour la couverture des vérifications et les travaux restants.

</details>

## Documentation

[Index de la documentation](docs/README.md) · [Utiliser Glyphlet](docs/usage.md)

[État du projet](PROJECT_STATE.md) · [Architecture](docs/architecture.md) · [Compatibilité des navigateurs](docs/compatibility.md) · [Système de design de l’interface](docs/ui/design-system.md)

La documentation technique et `docs/README.md` sont rédigés en anglais.

## Contribution et support

[Signalez un bug ou proposez une fonctionnalité](https://github.com/krchvl/glyphlet/issues/new/choose) ou consultez les [pull requests](https://github.com/krchvl/glyphlet/pulls). Pour un problème, indiquez la version du navigateur, le sens de traduction et une reproduction minimale. Utilisez un exemple public ou synthétique plutôt qu’un contenu privé.

Avant de contribuer, lisez [AGENTS.md](AGENTS.md) et la documentation concernée. Gardez les modifications ciblées, ajoutez des tests de non-régression pour les corrections de comportement et exécutez les vérifications adaptées aux navigateurs concernés.

## Licence et attribution

Le code propre de l’application Glyphlet est distribué sous [licence MIT](LICENSE), sauf mention contraire dans un fichier. Les composants tiers conservent leurs licences : Bergamot et les modèles de traduction Mozilla téléchargés relèvent de MPL-2.0 ; les dépendances incluses comprennent des composants sous MIT, Apache-2.0 et OFL.

Voir les [mentions tierces](THIRD_PARTY_NOTICES.md), les [textes des licences](LICENSES/) et les [exigences de licence](docs/license.md). Les compilations intègrent un inventaire généré des dépendances et les textes intégraux des licences des dépendances incluses. Glyphlet n’est ni affilié à Mozilla ni approuvé par Mozilla.
