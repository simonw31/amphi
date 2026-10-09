# Amphi

App Mac perso de prise de notes de cours, façon Notion. Prototype v0.1.

- Pages et sous-pages (dossiers de cours), glisser-déposer dans la barre latérale.
- Éditeur à blocs [BlockNote](https://www.blocknotejs.org) : `/` pour insérer titre, liste, tableau, citation, code, image…
- **Photo de la diapo depuis l'iPhone** (Continuity Camera) insérée au curseur, redressée, texte lu (OCR) et cherchable.
- Palette de commandes et recherche plein texte (notes + texte des diapos).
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
| ⌘K ou ⌘P | Palette : pages, recherche dans le contenu, commandes |
| ⌘N / ⌘⇧N | Nouvelle page / sous-page |
| ⌃⌘S | Barre latérale |
| ⌘⇧F | Mode amphi |
| ⌘[ / ⌘] | Page précédente / suivante |
| ⌘+ / ⌘- / ⌘0 | Taille du texte |

Le menu **Insertion › Importer depuis l'iPhone** (rempli par macOS) et le clic droit dans l'éditeur donnent aussi accès à l'appareil photo.

## Photo depuis l'iPhone : prérequis

Même compte Apple sur le Mac et l'iPhone, Wi-Fi et Bluetooth activés sur les deux, Handoff activé
(Réglages Système › Général › AirDrop et Handoff). Pas besoin d'être sur le même réseau.

## Où sont les données

`~/Library/Application Support/Amphi/` (menu Amphi › Ouvrir le dossier des données) :
`amphi.sqlite` (pages, index de recherche, historique) et `assets/` (photos ; `*-original.jpg` = photo avant redressement).

Journal de diagnostic : `~/Library/Logs/Amphi.log`.

## Développer

- Interface : `web/` (React + BlockNote + Vite). `npm --prefix web run dev` l'ouvre dans un navigateur avec des données de démonstration (une photo de diapo factice remplace l'iPhone).
- App : `Sources/Amphi/` (Swift, AppKit + WKWebView, SQLite, Vision). `swift build`.
- Interface en direct dans l'app : `AMPHI_DEV_URL=http://localhost:5173 .build/debug/Amphi`.
- Diagnostic du menu iPhone : `open --env AMPHI_DEBUG_PHOTO_MENU=1 ~/Applications/Amphi.app`, puis lire le journal.
