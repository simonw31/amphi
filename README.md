<p align="center">
  <img src="docs/icon.png" width="96" height="96" alt="Icône d'Amphi">
</p>

<h1 align="center">Amphi</h1>

<p align="center">
  <strong>Tes cours, au clavier.</strong><br>
  Une app de prise de notes pour Mac, pensée pour l'amphi : rapide, locale, avec l'IA de ton choix.
</p>

<p align="center">
  <img alt="macOS" src="https://img.shields.io/badge/macOS-13%2B-111?logo=apple&logoColor=white">
  <img alt="Swift" src="https://img.shields.io/badge/Swift-AppKit-F05138?logo=swift&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white">
  <img alt="BlockNote" src="https://img.shields.io/badge/éditeur-BlockNote-6b5cff">
  <img alt="Excalidraw" src="https://img.shields.io/badge/tableau%20blanc-Excalidraw-6965db">
  <img alt="SQLite" src="https://img.shields.io/badge/données-SQLite%20local-0f80cc?logo=sqlite&logoColor=white">
</p>

<p align="center">
  <img src="docs/shots/editor.png" alt="Une page de cours avec le panneau Assistant ouvert à droite" width="100%">
</p>

---

## En bref

- **Tout au clavier** : `/` pour les blocs, `⌘J` pour l'IA, `⌘K` pour tout retrouver, `⌘N` pour créer.
- **Pensée pour l'amphi** : photo de la diapo depuis l'iPhone en un raccourci, enregistrement du cours avec transcription locale, formules dessinées à la main.
- **L'IA que tu as déjà** : Claude Code ou Codex, installés sur ton Mac. Pas de clé d'API, pas d'abonnement en plus.
- **Tes données restent chez toi** : une base SQLite locale, des sauvegardes quotidiennes, l'historique de chaque page et une corbeille.

## Fonctionnalités

### Prendre ses notes

<img src="docs/shots/sheet.png" alt="Vue Mise en page : la page présentée en feuilles A4" width="100%">

- Éditeur par blocs (titres, listes, cases à cocher, tableaux, code coloré et **exécutable** en Python et en R).
- Blocs de cours : encadrés (définition, attention, à retenir), **graphiques**, **schémas Mermaid**, **formules LaTeX**, matrices SWOT et PESTEL.
- **Mise en page** : la même page en feuilles A4, comme à l'export, avec des sauts de page qui tombent juste.
- **Liens entre pages** avec `@` et une section « Citée dans » en bas de page.
- Les **auteurs cités** (« Mintzberg (1987) », « selon Weick ») sont repérés pendant que tu écris et mis en forme tout seuls.
- Collage propre depuis Word, Google Docs, Pages ou OneNote (titres, listes, tableaux et images gardés).
- **Prédiction du mot suivant** qui apprend le vocabulaire de chaque cours (`⇥` pour accepter), et le correcteur de macOS.
- **Corriger** (`⌥⌘K`) ou **mettre en forme** (`⌥⌘F`) toute une page avec l'IA, section par section.
- **Recherche rapide** depuis n'importe quelle app (`⌃⌥Espace`) : tes notes et une réponse IA avec le web.
- Chaque page est aussi exportée en **Markdown**, lisible par d'autres outils.

### L'assistant, à droite de la page

Sélectionne un passage, `⌘J` : la réponse arrive dans un panneau à droite.

- **Améliorer, reformuler, simplifier, résumer, mettre en tableau, traduire**… avec les boutons Remplacer ou Insérer dessous.
- **Une question** (« explique-moi… », « c'est quoi… ? ») reçoit une explication, sans toucher à tes notes.
- Plusieurs réponses restent côte à côte pour comparer ; chacune s'annule en un geste.

### Les agents, sur plusieurs cours à la fois

<img src="docs/shots/agents.png" alt="Écran Agents : une fiche de révision rédigée à partir d'une page de cours" width="100%">

- Poser une question à plusieurs pages et PDF, **comparer** des notes avec le cours du prof, **vérifier** (fautes, manques, contradictions), **synthétiser**, **réorganiser**, produire une **fiche** ou un **quiz**.
- Mission **« Modifier mes pages »** : l'agent propose ses changements, Amphi les applique bloc par bloc, avec un bouton Annuler.
- Glisser-déposer une page ou un fichier pour l'ajouter aux sources ; le modèle et l'effort se règlent pour chaque agent.

### Tableau blanc

<img src="docs/shots/board.png" alt="Tableau blanc Excalidraw : une carte mentale de la démarche stratégique" width="100%">

Le vrai moteur d'**Excalidraw** dans une page : formes, flèches, texte, dessin libre, cadres, images, bibliothèque, export PNG et SVG. **« Texte vers diagramme »** fait dessiner un schéma par ton agent à partir d'une phrase. Le texte du tableau est cherchable et lisible par les agents.

### Formules à la main

<img src="docs/shots/ink.png" alt="Zone de dessin : une formule écrite à la main avant sa conversion en LaTeX" width="100%">

`⇧⌘M` ouvre une zone de dessin (trackpad, souris ou Apple Pencil). L'agent lit ton écriture et la formule devient un bloc LaTeX propre. Si la conversion échoue, le dessin reste dans la page.

### Échéances repérées toutes seules

<img src="docs/shots/tasks.png" alt="Écran Tâches : contrôles, rendus et examens repérés dans les notes" width="100%">

Amphi lit tes notes et repère les **contrôles, partiels, rendus, oraux et QCM**, avec leur date quand elle est écrite, ou « à dater » sinon. Le vocabulaire du cours (« contrôle au fond », « règle d'examen », « jugement rendu ») et les dates historiques sont ignorés. Il relève aussi ce que le prof signale **pour l'examen**.

### Accueil et série

<img src="docs/shots/home.png" alt="Accueil : série de jours, échéances repérées, examens à venir, pages récentes" width="100%">

L'accueil s'ouvre au lancement : tâches du jour, cartes à réviser, compte à rebours des examens, minuteur de concentration, et une **série** de jours de travail d'affilée.

### Créer une page

<img src="docs/shots/picker.png" alt="Sélecteur « Nouvelle page » : notes, tableau blanc, feuilles A4, dossier et modèles" width="100%">

`⌘N` : notes, tableau blanc, feuilles A4 ou dossier, et des modèles prêts à remplir (cours magistral, TD et cas pratique, fiche de révision, exposé). `⌘N` puis `↵` crée toujours une page de notes.

### Et aussi

| | |
|---|---|
| **En amphi** | Photo de la diapo (iPhone via Continuity Camera ou AirDrop), insérée au curseur et transcrite. Enregistrement du cours avec transcription locale (macOS 26) et repères « réécouter ce moment ». |
| **Réviser** | Flashcards à répétition espacée, quiz QCM, fiches générées depuis une page. |
| **Importer** | OneNote (tous les blocs-notes), PDF (avec OCR des scans), Word, Pages. |
| **Exporter** | PDF, Word, Markdown, Google Docs (le même document mis à jour). |
| **Organiser** | Dossiers avec fichiers (PDF, Word…), aperçu natif, écran divisé, planning, glisser vers la corbeille. |
| **Sécurité** | Enregistrement continu, sauvegarde quotidienne, historique de chaque page, corbeille, copie distante par rsync (facultative). |
| **Ressenti** | Écran de lancement, petits sons discrets, animations courtes, pagination et défilement fluides. |

## Raccourcis

| Raccourci | Action |
|---|---|
| `⌘N` | Nouvelle page (sélecteur) |
| `⌘K` | Palette : pages, mots, diapos, commandes |
| `⌘J` | IA sur la sélection |
| `⇧⌘A` | Agents |
| `⇧⌘P` | Photo de la diapo (iPhone) |
| `⌥⌘R` | Enregistrer le cours |
| `⇧⌘M` | Formule à la main |
| `⌥⌘L` | Mise en page (feuilles A4) |
| `⇧⌘D` | Document ou dossier |
| `⌥⌘O` | Ouvrir à côté (écran divisé) |
| `⇧⌘F` | Mode amphi (plein cadre) |
| `⇧⌘T` | Tâches |
| `⇧⌘R` | Réviser |
| `⌥⌘K` / `⌥⌘F` | Corriger / mettre en forme la page avec l'IA |
| `⌘↵` / `⇧⌘↵` | Appliquer le dernier résultat / tout appliquer |
| `⇧⌘N` | Nouvelle sous-page |
| `⌥⌘T` | Nouvelle tâche |
| `⇧⌘H` | Accueil |
| `⇧⌘Espace` · `⌃⌥Espace` | Recherche rapide (dans l'app · depuis n'importe où) |
| `⌃⌘E` | Exporter en PDF |
| `⌃⌘S` | Barre latérale |
| `⌘[` / `⌘]` | Page précédente / suivante |
| `⌘+` / `⌘-` / `⌘0` | Taille du texte |

## Sous le capot

```
Sources/Amphi/        App macOS en Swift (AppKit) : fenêtre, menus, base SQLite (FTS5),
                      agents (Claude Code, Codex), enregistrement, OCR, export, sauvegardes
web/                  Interface en React 19 + TypeScript (Vite), éditeur BlockNote,
                      tableau blanc Excalidraw, servie à la WKWebView par le schéma amphi://
scripts/              Construction et signature, tests, captures d'écran
```

- L'interface parle à l'app par un pont JavaScript (`call(méthode, paramètres)`) ; dans un navigateur, un faux pont (`web/src/mock.ts`) permet de tout développer sans l'app.
- Les agents tournent avec les outils en ligne de commande déjà connectés sur le Mac (`claude`, `codex`). Rien n'est envoyé ailleurs.
- Les données vivent dans `~/Library/Application Support/Amphi` (hors iCloud).

## Construire et lancer

Il faut Xcode (ou les Command Line Tools) et Node.js.

```bash
cd web && npm install && cd ..
./scripts/build.sh      # construit, signe et installe ~/Applications/Amphi.app
./scripts/test.sh       # tests de bout en bout dans le moteur WebKit de l'app
```

Pour travailler sur l'interface seule, avec des données de démo :

```bash
cd web && npm run dev   # puis http://localhost:5173/?demo
```

Les captures de cette page se refont avec `scripts/shots/make.sh` (moteur WebKit, données de démo).

## Crédits

Amphi s'appuie sur [BlockNote](https://www.blocknotejs.org) (éditeur, MPL-2.0), [Excalidraw](https://excalidraw.com) (tableau blanc, MIT), [Mermaid](https://mermaid.js.org), [KaTeX](https://katex.org) et [Lucide](https://lucide.dev) (icônes).
