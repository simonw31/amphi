// Contenu créé au premier lancement : la page « Prise en main », à essayer en la lisant.
const text = (t: string) => [{ type: "text", text: t, styles: {} }];
const bold = (t: string) => [{ type: "text", text: t, styles: { bold: true } }];
const keys = (k: string) => [{ type: "text", text: k, styles: { code: true } }];
const line = (...parts: any[][]) => parts.flat();
const shortcut = (k: string, label: string) => ({ type: "bulletListItem", content: line(keys(k), text(`  ${label}`)) });
const todo = (...parts: any[][]) => ({ type: "checkListItem", props: { checked: false }, content: line(...parts) });

export const WELCOME_TITLE = "Prise en main";

export const welcomeBlocks = [
  {
    type: "paragraph",
    content: text("Ton cahier de cours. Tout se fait au clavier, tout reste sur ton Mac. Coche chaque ligne en l'essayant juste ici."),
  },
  {
    type: "callout",
    props: { icon: "💡", tone: "gray" },
    content: line(text("Perdu ? "), keys("⌘K"), text(" trouve tout : une page, un mot dans tes notes ou sur tes diapos, une commande.")),
  },

  { type: "heading", props: { level: 2 }, content: text("En amphi") },
  todo(bold("La diapo en photo : "), keys("⇧⌘P"), text(". L'iPhone s'ouvre, la photo arrive au curseur, redressée, et son texte devient cherchable.")),
  todo(bold("Si la connexion coince : "), text("prends la photo puis Partager › AirDrop › ton Mac. Elle s'insère pareil.")),
  todo(bold("Enregistrer le cours : "), keys("⌥⌘R"), text(". Écris normalement : chaque note est reliée au moment où le prof parlait.")),
  todo(bold("Après le cours : "), text("ouvre l'enregistrement en haut de la page, puis « Compléter mes notes ».")),

  { type: "heading", props: { level: 2 }, content: text("Écrire vite") },
  todo(keys("/"), text(" en début de ligne : tableau, graphique, schéma, formule, code Python ou R, encadré, SWOT…")),
  todo(keys("@"), text(" : cite une autre page. En bas de la page citée, tu verras d'où elle est citée.")),
  todo(keys("⌘J"), text(" sur un bloc : l'IA le reformule, le met en forme, en fait un tableau… Le texte s'écrit sous tes yeux.")),
  todo(keys("⌘A"), text(" puis "), keys("⌘J"), text(" › « Mettre en forme joliment » : toute la page passe au propre.")),

  { type: "heading", props: { level: 2 }, content: text("Réviser") },
  todo(bold("Produire"), text(" (en haut) : fiche de révision, quiz ou flashcards à partir de la page.")),
  todo(bold("Agents"), text(" ("), keys("⇧⌘A"), text(") : pose une question à plusieurs cours à la fois, compare tes notes avec le PDF du prof.")),
  todo(bold("Partager"), text(" : en Google Docs avec un lien pour les copains, ou en Word et PDF.")),

  { type: "heading", props: { level: 2 }, content: text("Raccourcis") },
  shortcut("⌘N / ⇧⌘N", "nouvelle page / sous-page"),
  shortcut("⇧⌘E", "transcrire une image collée (⌥⌘E : texte brut instantané)"),
  shortcut("⇧⌘D", "afficher une page en dossier (fichiers, PDF, sous-pages)"),
  shortcut("⌥⌘O", "ouvrir une page ou un PDF à côté"),
  shortcut("⇧⌘F", "mode amphi : plein cadre, rien d'autre que la page"),
  shortcut("⌃⌘S", "masquer la barre latérale"),
  shortcut("⌘[ / ⌘]", "page précédente / suivante"),
];

export const seedCourses = [
  { title: "Stratégie", icon: "🧭" },
  { title: "Gestion de projet", icon: "📐" },
  { title: "Recherche en management", icon: "🔎" },
];
