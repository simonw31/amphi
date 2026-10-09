// Markdown « enrichi » : les agents peuvent produire, en plus du Markdown, des encadrés, graphiques,
// schémas et formules, convertis ici en vrais blocs Amphi.

export const RICH_FORMAT_GUIDE = `Outils de mise en forme disponibles (utilise-les quand ils rendent les notes plus claires, sans en abuser) :
- Titres ##, ###, listes à puces et numérotées, **gras** pour les termes clés, tableaux Markdown.
- Cases à cocher : "- [ ] tâche".
- Code : bloc \`\`\`python, \`\`\`r, \`\`\`sql… avec le bon langage.
- Encadré : une citation qui commence par [!definition], [!important], [!attention], [!retenir], [!idee] ou [!question], par exemple "> [!definition] **BFR** : …".
- Formule : un bloc \`\`\`math contenant du LaTeX seul (pas de $).
- Schéma : un bloc \`\`\`mermaid (flowchart, mindmap, timeline, gantt, quadrantChart, sequenceDiagram, classDiagram…). Mets les libellés avec accents entre guillemets.
- Graphique de données : un bloc \`\`\`chart contenant un JSON {"kind": "bar|hbar|line|area|pie|stacked|scatter|radar|waterfall", "title": "...", "unit": "", "data": "Catégorie;Série 1\\nA;10"} — uniquement avec des chiffres présents dans le texte.`;

const CALLOUTS: Record<string, { icon: string; tone: string }> = {
  definition: { icon: "📖", tone: "purple" },
  important: { icon: "🔥", tone: "red" },
  attention: { icon: "⚠️", tone: "yellow" },
  warning: { icon: "⚠️", tone: "yellow" },
  retenir: { icon: "✅", tone: "green" },
  tip: { icon: "💡", tone: "blue" },
  note: { icon: "💡", tone: "blue" },
  idee: { icon: "💡", tone: "blue" },
  question: { icon: "❓", tone: "gray" },
};

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function inlineText(content: any): string {
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c.type === "text" ? c.text : inlineText(c.content))).join("");
}

/** Transforme les blocs issus du Markdown : ```chart, ```mermaid, ```math et citations [!type] deviennent des blocs Amphi. */
export function enrichBlocks(blocks: any[]): any[] {
  return blocks.map((block) => {
    const children = block.children?.length ? enrichBlocks(block.children) : block.children;
    if (block.type === "codeBlock") {
      const language = normalize(block.props?.language ?? "");
      const code = inlineText(block.content);
      if (language === "mermaid") return { type: "diagram", props: { code } };
      if (language === "math" || language === "latex" || language === "tex") return { type: "math", props: { latex: code.trim() } };
      if (language === "chart" || language === "json-chart") {
        try {
          const spec = JSON.parse(code);
          return { type: "chart", props: { kind: spec.kind || "bar", title: spec.title || "", unit: spec.unit || "", data: spec.data || "" } };
        } catch {
          return block;
        }
      }
    }
    if (block.type === "quote" && Array.isArray(block.content)) {
      const text = inlineText(block.content);
      const match = text.match(/^\s*\[!([a-zéèê]+)\]\s*/i);
      if (match) {
        const style = CALLOUTS[normalize(match[1])] ?? CALLOUTS.note;
        // On retire le marqueur [!type] du premier morceau de texte.
        let toStrip = match[0].length;
        const content = block.content
          .map((part: any) => {
            if (toStrip <= 0 || part.type !== "text") return part;
            const cut = Math.min(toStrip, part.text.length);
            toStrip -= cut;
            return { ...part, text: part.text.slice(cut) };
          })
          .filter((part: any) => part.type !== "text" || part.text);
        return { type: "callout", props: style, content, children };
      }
    }
    return children === block.children ? block : { ...block, children };
  });
}
