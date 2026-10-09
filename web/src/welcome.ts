// Contenu créé au premier lancement.
const text = (t: string) => [{ type: "text", text: t, styles: {} }];
const bold = (t: string) => [{ type: "text", text: t, styles: { bold: true } }];
const shortcut = (keys: string, label: string) => ({
  type: "bulletListItem",
  content: [...bold(keys), ...text(` — ${label}`)],
});

export const welcomeBlocks = [
  { type: "paragraph", content: text("Ton cahier de cours. Tout se fait au clavier, tout reste sur ton Mac.") },
  { type: "heading", props: { level: 2 }, content: text("La photo de la diapo") },
  {
    type: "numberedListItem",
    content: text("Place le curseur là où tu veux la diapo."),
  },
  {
    type: "numberedListItem",
    content: [...text("Appuie sur "), ...bold("⌘⇧P"), ...text(" : l'appareil photo de l'iPhone s'ouvre tout seul.")],
  },
  {
    type: "numberedListItem",
    content: text("Prends la photo et valide : elle arrive ici, redressée, et son texte devient cherchable."),
  },
  {
    type: "paragraph",
    content: text(
      "Il faut le même compte Apple sur le Mac et l'iPhone, avec le Wi-Fi et le Bluetooth activés. Pas besoin du même réseau Wi-Fi.",
    ),
  },
  { type: "checkListItem", props: { checked: false }, content: text("Essayer ⌘⇧P maintenant, juste en dessous") },
  { type: "paragraph", content: [] },
  { type: "heading", props: { level: 2 }, content: text("Raccourcis") },
  shortcut("⌘⇧P", "photo de la diapo depuis l'iPhone"),
  shortcut("⇧⌘E", "transcrire le texte d'une image collée ou d'une photo (⌥⌘E : texte brut instantané)"),
  shortcut("⌘J", "agent IA sur le bloc : améliorer, reformuler, en tableau, en graphique…"),
  shortcut("⇧⌘D", "afficher une page en dossier (fichiers, PDF, sous-pages) ou en document"),
  shortcut("⌥⌘P", "choisir l'appareil ou scanner un document"),
  shortcut("⌘K ou ⌘P", "chercher une page, un mot dans tes notes ou sur tes diapos, une commande"),
  shortcut("⌘N / ⌘⇧N", "nouvelle page / nouvelle sous-page"),
  shortcut("⌃⌘S", "afficher ou masquer la barre latérale"),
  shortcut("⌘⇧F", "mode amphi (plein cadre, rien d'autre que la page)"),
  shortcut("⌘[ / ⌘]", "page précédente / suivante"),
  shortcut("/", "insérer un bloc : titre, liste, tableau, citation, code, image…"),
  shortcut("Glisser une page", "sur une autre dans la barre latérale pour la ranger dedans"),
];

export const seedCourses = [
  { title: "Stratégie", icon: "🧭" },
  { title: "Gestion de projet", icon: "📐" },
  { title: "Recherche en management", icon: "🔎" },
];
