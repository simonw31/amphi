import { useEffect, useId, useRef, useState } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { Guard } from "./Guard";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Pencil } from "lucide-react";

const DIAGRAM_SAMPLES: Record<string, { label: string; code: string }> = {
  flow: {
    label: "Logigramme",
    code: "flowchart LR\n  A[Problème] --> B{Analyse}\n  B -->|Interne| C[Forces / Faiblesses]\n  B -->|Externe| D[Opportunités / Menaces]\n  C --> E[Stratégie]\n  D --> E",
  },
  mindmap: {
    label: "Carte mentale",
    code: "mindmap\n  root((Stratégie))\n    Analyse externe\n      PESTEL\n      5 forces de Porter\n    Analyse interne\n      Chaîne de valeur\n      Ressources\n    Choix\n      Domination par les coûts\n      Différenciation",
  },
  sequence: {
    label: "Séquence",
    code: "sequenceDiagram\n  Client->>Serveur: Requête\n  Serveur->>Base: Lecture\n  Base-->>Serveur: Données\n  Serveur-->>Client: Réponse",
  },
  gantt: {
    label: "Gantt",
    code: "gantt\n  title Planning du projet\n  dateFormat YYYY-MM-DD\n  section Cadrage\n  Cahier des charges :a1, 2026-10-01, 7d\n  Validation :after a1, 3d\n  section Réalisation\n  Développement :2026-10-12, 14d\n  Tests :5d",
  },
  timeline: {
    label: "Frise",
    code: "timeline\n  title Histoire d'Airbnb\n  2008 : Création à San Francisco\n  2011 : Expansion internationale\n  2020 : Introduction en Bourse",
  },
  pie: { label: "Camembert", code: "pie title Répartition du CA\n  \"Europe\" : 45\n  \"Amériques\" : 35\n  \"Asie\" : 20" },
  quadrant: {
    label: "Matrice 2×2",
    code: "quadrantChart\n  title Matrice BCG\n  x-axis Faible part de marché --> Forte part de marché\n  y-axis Faible croissance --> Forte croissance\n  quadrant-1 Vedettes\n  quadrant-2 Dilemmes\n  quadrant-3 Poids morts\n  quadrant-4 Vaches à lait\n  Produit A: [0.8, 0.7]\n  Produit B: [0.3, 0.8]\n  Produit C: [0.7, 0.2]",
  },
  class: { label: "Classes (UML)", code: "classDiagram\n  class Etudiant {\n    +nom: str\n    +inscrire()\n  }\n  class Cours\n  Etudiant \"*\" --> \"*\" Cours : suit" },
  er: { label: "Base de données", code: "erDiagram\n  ETUDIANT ||--o{ INSCRIPTION : fait\n  COURS ||--o{ INSCRIPTION : contient" },
  state: { label: "États", code: "stateDiagram-v2\n  [*] --> Brouillon\n  Brouillon --> Relu\n  Relu --> Publié\n  Publié --> [*]" },
};

export const DIAGRAM_KINDS = DIAGRAM_SAMPLES;

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid(dark: boolean) {
  mermaidReady ??= import("mermaid").then((m) => m.default);
  return mermaidReady.then((mermaid) => {
    // Thème accordé aux couleurs d'Amphi (contour bleu, fonds doux), en clair comme en sombre.
    mermaid.initialize({
      startOnLoad: false,
      theme: "base",
      securityLevel: "strict",
      fontFamily: "-apple-system, BlinkMacSystemFont, sans-serif",
      themeVariables: dark
        ? {
            darkMode: true,
            background: "#0b0b0c",
            primaryColor: "#1b1b1d",
            primaryTextColor: "#ededee",
            primaryBorderColor: "#5a5a60",
            secondaryColor: "#232326",
            tertiaryColor: "#161618",
            lineColor: "#77777e",
            textColor: "#e6e6e6",
            mainBkg: "#1b1b1d",
            fontSize: "15px",
          }
        : {
            background: "#ffffff",
            primaryColor: "#f4f4f2",
            primaryTextColor: "#1f1f1d",
            primaryBorderColor: "#3a3a38",
            secondaryColor: "#f1edff",
            tertiaryColor: "#eaf6ef",
            lineColor: "#8a8985",
            textColor: "#1f1f1d",
            mainBkg: "#f4f4f2",
            fontSize: "15px",
          },
    });
    return mermaid;
  });
}

const isDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

let exportCounter = 0;
/** SVG d'un schéma en thème clair, pour l'export (PDF, Word, Google Docs). */
export async function renderMermaidSVG(code: string): Promise<string> {
  const mermaid = await loadMermaid(false);
  try {
    // Libellés en texte SVG (et non en HTML) : l'image reste fidèle hors de l'app.
    mermaid.initialize({ startOnLoad: false, theme: "base", flowchart: { htmlLabels: false }, securityLevel: "strict" } as any);
    const { svg } = await mermaid.render(`amphi-export-${exportCounter++}`, code);
    return svg;
  } finally {
    await loadMermaid(isDark());
  }
}

/** Rend un schéma Mermaid ; renvoie le SVG ou une erreur lisible. */
export function MermaidView({ code }: { code: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    if (!code.trim()) return setSvg("");
    const t = window.setTimeout(async () => {
      try {
        const mermaid = await loadMermaid(isDark());
        const { svg } = await mermaid.render(`m${id}${Date.now()}`, code);
        if (alive) {
          setSvg(svg);
          setError("");
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message.split("\n")[0] : String(e));
      }
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [code, id]);
  return (
    <>
      {svg && <div className="diagram-svg" dangerouslySetInnerHTML={{ __html: svg }} />}
      {error && <div className="block-error">Schéma invalide : {error}</div>}
      {!svg && !error && <div className="block-placeholder">Écris le schéma avec « Modifier ».</div>}
    </>
  );
}

/** Bloc « Schéma » (Mermaid) : logigramme, carte mentale, Gantt, frise, matrice 2×2, UML… */
export const DiagramBlock = createReactBlockSpec(
  {
    type: "diagram",
    propSchema: { code: { default: DIAGRAM_SAMPLES.flow.code } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [editing, setEditing] = useState(false);
      const code = (block.props as { code: string }).code;
      const update = (value: string) => editor.updateBlock(block, { props: { code: value } } as any);
      return (
        <div className="diagram-block" contentEditable={false} data-amphi-block="diagram" onKeyDown={(e) => editing && e.stopPropagation()}>
          <button
            className="block-edit"
            onClick={() => {
              setEditing((v) => !v);
              // Terminé : le curseur revient dans la page (⌘Z et la frappe étaient perdus).
              if (editing) editor.focus();
            }}
          >
            <Pencil size={13} /> {editing ? "Terminer" : "Modifier"}
          </button>
          <Guard label="Ce schéma">
            <MermaidView code={code} />
          </Guard>
          {editing && (
            <div className="block-editor" onPaste={(e) => e.stopPropagation()}>
              <div className="sample-row">
                {Object.entries(DIAGRAM_SAMPLES).map(([key, sample]) => (
                  <button key={key} onClick={() => update(sample.code)}>
                    {sample.label}
                  </button>
                ))}
              </div>
              <textarea rows={8} value={code} spellCheck={false} onChange={(e) => update(e.target.value)} />
              <div className="block-hint">
                Syntaxe Mermaid. Clic droit sur le schéma › Demander à l'IA pour le modifier en français.
              </div>
            </div>
          )}
        </div>
      );
    },
    toExternalHTML: ({ block }) => <pre>{(block.props as { code: string }).code}</pre>,
  },
);

function MathView({ latex, display }: { latex: string; display: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!ref.current) return;
    try {
      katex.render(latex || "\\text{Formule vide}", ref.current, { displayMode: display, throwOnError: true, strict: "ignore" });
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [latex, display]);
  return (
    <>
      <div ref={ref} className="math-render" />
      {error && <div className="block-error">{error}</div>}
    </>
  );
}

/** Bloc « Formule » (LaTeX, rendu KaTeX). */
export const MathBlock = createReactBlockSpec(
  {
    type: "math",
    propSchema: { latex: { default: "\\text{VAN} = \\sum_{t=1}^{n} \\frac{F_t}{(1+r)^t} - I_0" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const latex = (block.props as { latex: string }).latex;
      const [editing, setEditing] = useState(false);
      return (
        <div className="math-block" contentEditable={false} data-amphi-block="math" onKeyDown={(e) => editing && e.stopPropagation()}>
          <button
            className="block-edit"
            onClick={() => {
              setEditing((v) => !v);
              // Terminé : le curseur revient dans la page (⌘Z et la frappe étaient perdus).
              if (editing) editor.focus();
            }}
          >
            <Pencil size={13} /> {editing ? "Terminer" : "Modifier"}
          </button>
          <MathView latex={latex} display />
          {editing && (
            <div className="block-editor" onPaste={(e) => e.stopPropagation()}>
              <textarea
                rows={3}
                value={latex}
                spellCheck={false}
                autoFocus
                onChange={(e) => editor.updateBlock(block, { props: { latex: e.target.value } } as any)}
              />
              <div className="block-hint">LaTeX : \frac{"{a}{b}"}, \sum_{"{i=1}^{n}"}, x^2, \sqrt{"{x}"}, \alpha, \leq…</div>
            </div>
          )}
        </div>
      );
    },
    toExternalHTML: ({ block }) => <p>{`$$${(block.props as { latex: string }).latex}$$`}</p>,
  },
);
