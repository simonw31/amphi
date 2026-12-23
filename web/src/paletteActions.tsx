import { Columns2, FileDown, FileText, FileUp, History as HistoryIcon, LayoutGrid, Maximize2, Trash2 } from "lucide-react";
import { call } from "./bridge";
import { currentEngine, getAutoTranscribe, setEngine } from "./ai";
import { replayWelcome } from "./onboardingStore";
import type { PaletteAction } from "./Palette";
import type { MenuItem } from "./ContextMenu";

// Commandes proposées dans la palette (⌘K) et dans le menu « Plus d'options » de la barre du haut.

export type Commands = Record<string, () => void>;

type Context = {
  side: boolean;
  folder: boolean;
  focusMode: boolean;
  flash(message: string): void;
  onHome(): void;
  onReview(): void;
  onTasks(): void;
  onRecord(): void;
  onPhoto(): void;
};

export function paletteActions(commands: Commands, ctx: Context): PaletteAction[] {
  return [
    { id: "quick", label: "Recherche rapide (web et notes)", hint: "⇧⌘Espace", run: commands.quickSearch },
    { id: "drawMath", label: "Écrire une formule à la main (devient du LaTeX)", hint: "⇧⌘M", run: commands.drawMath },
    { id: "sheet", label: "Mise en page : afficher en feuilles A4 (comme à l'export)", hint: "⌥⌘L", run: commands.toggleSheet },
    { id: "onenote", label: "Importer mes cours depuis OneNote (tous les blocs-notes)", run: commands.importOneNote },
    { id: "importpage", label: "Importer comme page (PDF, Word, OneNote, Pages…)", hint: "⇧⌘O", run: commands.importAsPage },
    { id: "allkeep", label: "Ajouter le texte sous chaque image de la page (IA)", run: commands.transcribeAllKeep },
    { id: "allreplace", label: "Remplacer chaque image de la page par son texte (IA)", run: commands.transcribeAllReplace },
    { id: "allraw", label: "Texte brut de toutes les images (instantané)", run: commands.transcribeAllRaw },
    { id: "home", label: "Accueil", hint: "⇧⌘H", run: ctx.onHome },
    { id: "newtask", label: "Nouvelle tâche", hint: "⌥⌘T", run: commands.newTask },
    { id: "fix", label: "Corriger les fautes de la page (IA)", hint: "⌥⌘K", run: commands.fixPage },
    { id: "format", label: "Mettre en forme la page (titres, tableaux, schémas…)", hint: "⌥⌘F", run: commands.formatPage },
    { id: "side", label: "Ouvrir une page ou un PDF à côté (écran divisé)", hint: "⌥⌘O", run: commands.openSide },
    ...(ctx.side ? [{ id: "closeside", label: "Fermer le volet de droite", hint: "⌥⌘W", run: commands.closeSide }] : []),
    { id: "share", label: "Partager le cours (Google Docs, lien pour les amis)", run: commands.share },
    { id: "history", label: "Historique de la page (revenir à une version)", hint: "⌥⌘Y", run: commands.history },
    { id: "record", label: "Enregistrer le cours (transcription en direct)", hint: "⌥⌘R", run: ctx.onRecord },
    { id: "welcome", label: "Revoir l'accueil d'Amphi", run: replayWelcome },
    { id: "trash", label: "Corbeille (restaurer une page supprimée)", run: commands.trash },
    {
      id: "remote-backup",
      label: "Copier mes notes sur le serveur de sauvegarde maintenant",
      run: async () => {
        ctx.flash("Copie en cours…");
        type Reply = { ok: boolean; status?: { error?: string } } | null;
        const r = await call<Reply>("remoteBackupNow").catch((): Reply => null);
        const error = r?.status?.error;
        ctx.flash(r?.ok ? "Notes copiées sur le serveur." : `Copie impossible${error ? ` : ${error.slice(0, 120)}` : "."}`);
      },
    },
    { id: "planning", label: "Planning (emploi du temps, examens, révisions)", hint: "⇧⌘L", run: commands.planning },
    { id: "agents", label: "Agents (questions sur tes cours, synthèses de plusieurs fichiers)", hint: "⇧⌘A", run: commands.agents },
    { id: "pdf", label: "Exporter en PDF", hint: "⌃⌘E", run: commands.exportPdf },
    { id: "html", label: "Exporter en page web (HTML)", run: commands.exportHtml },
    { id: "docx", label: "Exporter en Word (.docx)", run: commands.exportDocx },
    { id: "onedrive", label: "Exporter en Word dans OneDrive", run: commands.exportOneDrive },
    { id: "google", label: "Exporter vers Google Docs", run: commands.exportGoogle },
    { id: "md", label: "Exporter en Markdown", run: commands.exportMd },
    { id: "settings", label: "Réglages (couleur, police, prédiction…)", hint: "⌘,", run: commands.settings },
    { id: "photo", label: "Photo de la diapo (iPhone)", hint: "⇧⌘P", run: ctx.onPhoto },
    { id: "transcribe", label: "Transcrire l'image", hint: "⇧⌘E", run: commands.transcribe },
    { id: "auto", label: `${getAutoTranscribe() ? "Désactiver" : "Activer"} la transcription auto des images collées`, run: commands.toggleAutoTranscribe },
    { id: "ai", label: "Demander à l'IA sur le bloc", hint: "⌘J", run: commands.aiBlock },
    { id: "chart", label: "Transformer le bloc en graphique", run: commands.aiChart },
    { id: "revision-sheet", label: "Créer la fiche de révision de la page", run: commands.aiSheet },
    { id: "quiz", label: "Créer un quiz sur la page", run: commands.aiQuiz },
    { id: "cards", label: "Créer des flashcards de la page", run: commands.aiCards },
    { id: "slides", label: "Transformer les diapos de la page en notes", run: commands.aiSlides },
    { id: "play", label: "Lancer le quiz de la page", run: commands.openQuiz },
    { id: "review", label: "Réviser les flashcards", hint: "⇧⌘R", run: ctx.onReview },
    { id: "tasks", label: "Tâches", hint: "⇧⌘T", run: ctx.onTasks },
    { id: "view", label: ctx.folder ? "Afficher en document" : "Afficher en dossier", hint: "⇧⌘D", run: commands.toggleView },
    { id: "import", label: "Importer des fichiers dans cette page", hint: "⇧⌘I", run: commands.importFiles },
    { id: "new", label: "Nouvelle page", hint: "⌘N", run: commands.newPage },
    { id: "folder", label: "Nouveau dossier", hint: "⌥⌘N", run: commands.newFolder },
    { id: "sub", label: "Nouvelle sous-page", hint: "⇧⌘N", run: commands.newSubpage },
    { id: "engine", label: `Utiliser ${currentEngine() === "claude" ? "Codex" : "Claude"}`, run: () => setEngine(currentEngine() === "claude" ? "codex" : "claude") },
    { id: "focus", label: ctx.focusMode ? "Quitter le mode amphi" : "Mode amphi", hint: "⇧⌘F", run: commands.focusMode },
    { id: "sidebar", label: "Afficher/masquer la barre latérale", hint: "⌃⌘S", run: commands.toggleSidebar },
    { id: "delete", label: "Supprimer cette page", run: commands.deletePage },
    { id: "photoChoose", label: "Choisir l'appareil photo / scanner un document", hint: "⌥⌘P", run: () => call("requestPhoto") },
    { id: "rawText", label: "Texte brut d'une image (instantané)", hint: "⌥⌘E", run: commands.transcribeRaw },
    { id: "newpage2", label: "Nouvelle page à la racine", run: commands.newPage },
    { id: "back", label: "Page précédente", hint: "⌘[", run: commands.back },
    { id: "forward", label: "Page suivante", hint: "⌘]", run: commands.forward },
  ];
}

export function moreMenuItems(commands: Commands, ctx: Pick<Context, "folder" | "focusMode">): MenuItem[] {
  return [
    { label: "Historique de la page", icon: <HistoryIcon size={15} />, hint: "⌥⌘Y", run: commands.history },
    { label: "Partager ou exporter…", icon: <FileDown size={15} />, hint: "⌥⌘S", run: commands.share },
    { label: "Importer comme page…", icon: <FileUp size={15} />, hint: "⇧⌘O", run: commands.importAsPage },
    { label: "Importer depuis OneNote…", icon: <FileUp size={15} />, run: commands.importOneNote },
    "separator",
    { label: ctx.folder ? "Afficher en document" : "Afficher en dossier", icon: ctx.folder ? <FileText size={15} /> : <LayoutGrid size={15} />, hint: "⇧⌘D", run: commands.toggleView },
    { label: "Ouvrir une page ou un PDF à côté…", icon: <Columns2 size={15} />, hint: "⌥⌘O", run: commands.openSide },
    { label: ctx.focusMode ? "Quitter le mode amphi" : "Mode amphi (plein cadre)", icon: <Maximize2 size={15} />, hint: "⇧⌘F", run: commands.focusMode },
    "separator",
    { label: "Supprimer la page", icon: <Trash2 size={15} />, danger: true, run: commands.deletePage },
  ] as MenuItem[];
}
