// Autotest de l'export (AMPHI_SELFTEST_EXPORT=<dossier>) : une page de démonstration avec tous les types de blocs,
// exportée en Word, PDF, HTML et Markdown dans le dossier donné. Ne touche pas aux notes.
import { call } from "./bridge";
import { buildDocx, buildMarkdown, buildPrintHTML, type ExportPage } from "./exportDoc";

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });

export async function selfTestExport(folder: string) {
  const image = await call<string>("uploadImage", {
    pageId: null,
    data: "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOklEQVR4nO3PQQ0AIAwEsGM+3/+JdgYsQNICEYz3s0OW4+ZTYWYcCmJpBwsvsrtQgDMjkK8hX3/H7tzwt0RU3Ov53AAAAABJRU5ErkJggg==",
  });
  const blocks = [
    { type: "heading", props: { level: 2 }, content: [t("Chapitre 1 : la stratégie")] },
    { type: "paragraph", content: [t("Texte avec "), t("gras", { bold: true }), t(", "), t("italique", { italic: true }), t(" et "), t("code", { code: true }), t(".")] },
    { type: "callout", props: { icon: "📖", tone: "purple" }, content: [t("BFR", { bold: true }), t(" : besoin de financement du cycle d'exploitation.")] },
    { type: "bulletListItem", content: [t("Premier point")], children: [{ type: "bulletListItem", content: [t("Sous-point")] }] },
    { type: "numberedListItem", content: [t("Étape un")] },
    { type: "numberedListItem", content: [t("Étape deux")] },
    { type: "checkListItem", props: { checked: true }, content: [t("Tâche faite")] },
    {
      type: "table",
      content: { type: "tableContent", headerRows: 1, rows: [{ cells: [[t("Force")], [t("Intensité")]] }, { cells: [[t("Clients")], [t("Forte")]] }] },
    },
    { type: "codeBlock", props: { language: "python" }, content: [t("x = [12, 15, 9]\nprint(sum(x) / len(x))")] },
    { type: "math", props: { latex: "\\text{VAN} = \\sum_{t=1}^{n} \\frac{F_t}{(1+r)^t} - I_0" } },
    { type: "diagram", props: { code: "flowchart LR\n  A[Analyse] --> B{Choix}\n  B --> C[Coûts]\n  B --> D[Différenciation]" } },
    { type: "chart", props: { kind: "bar", title: "Chiffre d'affaires", unit: "M€", data: "Année;CA\n2023;138\n2024;151\n2025;167" } },
    { type: "image", props: { url: image } },
  ];
  const pages: ExportPage[] = [{ id: "test", title: "Test export", icon: "🧪", blocks, depth: 0 }];
  const docx = await buildDocx(pages);
  await call("exportDocument", { format: "docx", title: "test-export", html: docx, destination: folder });
  await call("exportDocument", { format: "pdf", title: "test-export", html: await buildPrintHTML(pages), destination: folder });
  await call("exportDocument", { format: "html", title: "test-export", html: await buildPrintHTML(pages, true), destination: folder });
  await call("exportDocument", { format: "md", title: "test-export", markdown: buildMarkdown(pages), destination: folder });
  await call("log", { message: "Autotest export terminé" });
}
