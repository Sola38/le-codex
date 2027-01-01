# Le Codex — 1.0.0

![Le Codex — LittleBigDaddy](assets/brand/Banniere_Le_Codex_LittleBigDaddy.png)

**Votre univers. Votre campagne. Votre Codex.**

Un journal de campagne immersif pour Foundry VTT 14, pensé pour le MJ et
les joueurs. Le Codex complète les documents natifs sans remplacer les
fiches de jeu, les dés, les combats ou la gestion des scènes.

## Français

Projet amateur gratuit créé par **LittleBigDaddy** avec l’assistance de ChatGPT.
Les mises à jour sont proposées selon les disponibilités du créateur, sans
engagement de maintenance ni calendrier garanti.

- Organisez quêtes, personnages, lieux, factions, connaissances, faune,
  flore et autres catégories personnalisées.
- Révélez progressivement les informations et publiez des extraits de
  compendiums, sans donner automatiquement accès à leurs sources.
- Construisez cartes interactives, chronologies et réseaux de relations.
- Personnalisez l'interface et laissez chaque joueur gérer son carnet.
- Archivez la campagne au format JSON (ne remplace pas une sauvegarde Foundry).

### Installation via Foundry (après publication de la release)

Dans la configuration de Foundry, ouvrez Modules complémentaires > Installer un module, puis collez cette URL de manifeste :

```text
https://github.com/Sola38/le-codex/releases/latest/download/module.json
```

Le lien ne fonctionnera que lorsque le dépôt et la release seront publics.

### Installation manuelle

Sauvegardez le monde, arrêtez Foundry, décompressez l'archive et placez le
dossier `le-codex` dans le dossier `Data/modules` de Foundry.
Le fichier `module.json` doit être directement dans `Data/modules/le-codex`.
Relancez Foundry et activez le module dans Gérer les modules.
Ouvrez depuis Journaux > Ouvrir le Codex, l'outil livre ou Alt + Maj + C.

Pour une mise à jour, ne remplacez que le dossier du module.
**Ne supprimez pas les journaux techniques et n'exécutez pas l'ancienne
macro complète en parallèle.**

Guide : [Guide d’utilisation en français](docs/Guide_utilisation_Le_Codex_V1.0.0.pdf).
Instructions détaillées : [LISEZ-MOI](LISEZ-MOI.txt).

## English

An immersive campaign journal for Foundry VTT 14. Organize lore and quests,
reveal discoveries, connect entries with maps, timelines and relationship
graphs, and give players a personal notebook. Native game documents remain
the source for gameplay. Each user can select their own visual theme.

### Install through Foundry (once the public release is available)

Paste the manifest URL above into the Add-on Modules > Install Module dialog.

### Manual installation

Back up your world, shut down Foundry, extract the archive and place the
`le-codex` folder in Foundry's user-data `Data/modules` directory.
Ensure `module.json` is directly inside `Data/modules/le-codex`.
Restart Foundry, enable Le Codex in Manage Modules, and open it from the
Journal sidebar, book scene control or Alt+Shift+C.

For upgrades, replace only the module folder. **Do not remove technical
journals or run the old full Codex macro alongside the module.**

Choose English in Theme > Appearance > Interface language. French is the
default. Some technical messages, dynamic labels and native system text
may remain in their original language. Campaign content is not translated.

The French guide is included in the docs folder. Foundry VTT 14 is the
target, with development focused on 14.371. Confirm permissions in an actual
player session; campaign archives can contain GM-only information.

## Version and distribution

Version 1.0.0 consolidates the user-tested 0.9.0 engine without gameplay,
permission or storage-schema changes. Hosted installation requires a public repository and published release.

## Licence / License

Le Codex is offered under the [PolyForm Noncommercial License 1.0.0](LICENSE).
Noncommercial use, modification and sharing are permitted subject to the
license terms. Commercial uses are not granted by this license.
See [NOTICE.md](NOTICE.md) for attribution and third-party information.

Le Codex est gratuit, réservé aux usages permis par la licence non commerciale.
Les contributions sont possibles selon [CONTRIBUTING.md](CONTRIBUTING.md).
