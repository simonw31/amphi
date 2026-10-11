// Tableaux blancs (pages « board ») : le contenu est une scène Excalidraw en JSON, pas une liste de blocs.
// Ce module reste léger (sans Excalidraw) : il sert à la recherche, aux agents, à l'export et à l'historique.

export type BoardScene = { type: "excalidraw"; elements: any[]; appState?: Record<string, unknown>; files?: Record<string, unknown> };

export function parseBoard(content: string | null | undefined): BoardScene | null {
  if (!content) return null;
  try {
    const data = JSON.parse(content);
    return data && !Array.isArray(data) && data.type === "excalidraw" && Array.isArray(data.elements) ? data : null;
  } catch {
    return null;
  }
}

/** Le texte écrit sur le tableau (zones de texte, étiquettes des formes et des flèches), de haut en bas. */
export function boardText(scene: BoardScene | null): string {
  if (!scene) return "";
  return scene.elements
    .filter((e) => !e.isDeleted && e.type === "text" && typeof e.text === "string" && e.text.trim())
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((e) => e.text.trim())
    .join("\n");
}

/** Le tableau vu comme des blocs de texte (export, agents) : un titre, puis une ligne par texte du tableau. */
export function boardAsBlocks(scene: BoardScene | null): any[] {
  const lines = boardText(scene).split("\n").filter(Boolean);
  return [
    { type: "paragraph", content: [{ type: "text", text: "Tableau blanc", styles: { italic: true } }], children: [] },
    ...lines.map((text) => ({ type: "bulletListItem", content: [{ type: "text", text, styles: {} }], children: [] })),
  ];
}
