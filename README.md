# Amphi

App Mac perso de prise de notes de cours, façon Notion. Prototype v0.1.

- Pages et sous-pages (dossiers de cours), glisser-déposer dans la barre latérale.
- Éditeur à blocs [BlockNote](https://www.blocknotejs.org) : `/` pour insérer titre, liste, tableau, citation, code, image…
- **Photo de la diapo depuis l'iPhone** (Continuity Camera) insérée au curseur, redressée, texte lu (OCR) et cherchable.
- Palette de commandes et recherche plein texte (notes + texte des diapos).
- **Agents IA sur les blocs** (Claude Code ou Codex installés sur le Mac) : améliorer, reformuler, simplifier, développer, corriger, résumer, en liste, en tableau, traduire, prompt personnalisé, diapo → notes. Plusieurs agents en parallèle, halo et cercle animés pendant le travail, résultat à accepter ou non.
- **Produire** à partir d'une page : fiche de révision (sous-page), quiz QCM jouable au clavier, flashcards avec répétition espacée.
- **Tâches** : toutes les cases à cocher de toutes les pages, triées par échéance (« 12/10 », « demain », « vendredi »…).
- **Export Markdown** automatique de chaque page (lisible par Claude Code, Codex, Obsidian).
- **Correcteur de macOS** (orthographe, grammaire, correction automatique, comme Pages) + **Corriger toute la page** avec l'IA (⌥⌘K).
- **Prédiction du mot suivant** qui apprend le vocabulaire de chaque cours (Tab pour accepter), ou celle de macOS (Réglages).
- **Mettre en forme** (⌥⌘F) : l'IA restructure des notes prises vite avec titres, tableaux, encadrés, formules, code, schémas.
- **Code** Python, R, SQL… coloré ; Python et R s'exécutent (⌘↵), graphiques compris.
- **Schémas** Mermaid (logigramme, carte mentale, Gantt, frise, matrice 2×2, UML), **formules** LaTeX, **graphiques** (13 types), encadrés, SWOT, PESTEL. Clic droit › Demander à l'IA pour les modifier en une phrase.
- **Écran divisé** : une page ou un PDF à côté (⌥⌘O, ⌥ clic dans la barre latérale).
- **Recherche rapide** (⇧⌘Espace, ou ⌃⌥Espace depuis n'importe quelle app) : tes notes et une réponse IA avec le web, à insérer dans la page.
- **Export et partage** (bouton Partager, ⌥⌘S) d'une page ou d'un cours entier (sous-pages comprises) : Word construit bloc par bloc (encadrés colorés, tableaux, listes, code, images ; graphiques, schémas et formules en images nettes), PDF A4, Word dans OneDrive, page web, Markdown réimportable, **Google Docs créé directement dans le Drive** (dossier « Amphi », mis à jour au même lien, lien de partage en option) après une connexion unique dans Réglages › Google Docs ; sans connexion, copier-coller mis en forme dans un document vide.
- **Accueil** à widgets (tâches du jour, révisions, examens, minuteur, note rapide…) et **Réglages** (⌘,) : couleur, police, taille, largeur.
- **Tâches** : création depuis la vue Tâches, l'accueil ou la palette (« Créer la tâche … »).
- **Collage enrichi** depuis OneNote, Pages, Word, Google Docs, Safari… : titres, gras, italique, listes (y compris celles de Word), tableaux, liens et toutes les images sont gardés. Pages pleines de photos de diapos : un toast propose d'ajouter le texte de chaque image.
- **Importer comme page** (⇧⌘O) : PDF (diapos → une image + son texte par page ; polycopiés → texte ; scans → OCR), Word, RTF, ODT, HTML, Markdown. Clic droit sur un PDF rangé › Convertir en page Amphi.
- Agents IA limités à 3 en parallèle (les autres attendent leur tour).
- Sauvegarde automatique, historique (instantané toutes les 10 min), suppression douce.
- Mode clair/sombre selon macOS, mode amphi plein cadre.

## Installer / mettre à jour

```bash
./scripts/build.sh
```

Construit `build/Amphi.app` puis l'installe dans `~/Applications` (Spotlight la trouve : « Amphi »).

## Raccourcis

| Touche | Action |
|---|---|
| ⌘⇧P | Photo de la diapo avec l'iPhone |
| ⌥⌘P | Choisir l'appareil, scanner un document, croquis |
| ⌘K ou ⌘P | Palette : tout est faisable d'ici (pages, contenu, PDF, commandes, créer une page ou une tâche) |
| ⇧⌘Espace / ⌃⌥Espace | Recherche rapide (web et notes) |
| ⌥⌘K / ⌥⌘F | Corriger / mettre en forme la page avec l'IA ; ⇧⌘↵ tout accepter |
| ⌥⌘O / ⌥⌘W | Ouvrir à côté / fermer le volet de droite |
| ⌥⌘T | Nouvelle tâche |
| ⇧⌘H | Accueil |
| ⌃⌘E | Exporter en PDF |
| ⌘J | Agent IA sur le bloc ou la sélection (⇥ pour passer de Claude à Codex) |
| ⌘⇧J | Prompt personnalisé sur le bloc |
| ⌘↵ | Accepter le dernier résultat d'agent |
| `/` puis « IA » | Faire écrire l'agent à l'endroit du curseur |
| ⌘⇧R | Réviser les flashcards |
| ⌘⇧T | Tâches |
| ⌘N / ⌘⇧N | Nouvelle page / sous-page |
| ⌃⌘S | Barre latérale |
| ⌘⇧F | Mode amphi |
| ⌘[ / ⌘] | Page précédente / suivante |
| ⌘+ / ⌘- / ⌘0 | Taille du texte |

Le menu **Insertion › Importer depuis l'iPhone** (rempli par macOS) et le clic droit dans l'éditeur donnent aussi accès à l'appareil photo.

## Photo depuis l'iPhone : prérequis

Même compte Apple sur le Mac et l'iPhone, Wi-Fi et Bluetooth activés sur les deux, Handoff activé
(Réglages Système › Général › AirDrop et Handoff). Pas besoin d'être sur le même réseau.

## Agents : prérequis

- **Codex** : fourni avec l'app ChatGPT ; être connecté dans ChatGPT › Codex.
- **Claude Code** : `claude` dans le Terminal, puis `/login`. Menu IA › Revérifier Claude et Codex après connexion.

Les agents tournent en local via leur ligne de commande (`claude -p`, `codex exec`), sans outils sauf la lecture d'images
pour les diapos, dans `~/Library/Application Support/Amphi/agent/`. Test : `open --env AMPHI_DEBUG_AGENT=codex ~/Applications/Amphi.app`.

## Où sont les données

`~/Library/Application Support/Amphi/` (menu Amphi › Ouvrir le dossier des données) :
`amphi.sqlite` (pages, index de recherche, historique, quiz, flashcards), `assets/` (photos ; `*-original.jpg` = photo avant redressement)
et `markdown/` (une copie .md de chaque page, menu Amphi › Ouvrir les notes en Markdown).

Journal de diagnostic : `~/Library/Logs/Amphi.log`.

## Développer

- Interface : `web/` (React + BlockNote + Vite). `npm --prefix web run dev` l'ouvre dans un navigateur avec des données de démonstration (une photo de diapo factice remplace l'iPhone).
- App : `Sources/Amphi/` (Swift, AppKit + WKWebView, SQLite, Vision). `swift build`.
- Interface en direct dans l'app : `AMPHI_DEV_URL=http://localhost:5173 .build/debug/Amphi`.
- Autotests natifs : `open --env AMPHI_SELFTEST=<dossier> ~/Applications/Amphi.app` (Python, R, PDF, Word), `AMPHI_SELFTEST_EXPORT=<dossier>` (export de tous les types de blocs en Word, PDF, HTML, Markdown) et `AMPHI_SELFTEST_PASTE=1` (collage façon Pages, sur une page temporaire, presse-papiers restauré). Le journal indique les types du presse-papiers à chaque collage enrichi.
- Diagnostic du menu iPhone : `open --env AMPHI_DEBUG_PHOTO_MENU=1 ~/Applications/Amphi.app`, puis lire le journal.
