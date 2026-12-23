import { useState } from "react";
import { BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { Guard } from "./Guard";
import { BarChart3, Pencil } from "lucide-react";
import { CHART_KINDS, ChartView, parseChartData, type ChartKind } from "./Chart";

const SAMPLE = "Année;Chiffre d'affaires;Résultat\n2022;120;14\n2023;138;17\n2024;151;21\n2025;167;19";

/** Bloc « Graphique » : données collées en tableau (CSV), rendu en colonnes, barres, courbes, aires ou anneau. */
export const ChartBlock = createReactBlockSpec(
  {
    type: "chart",
    propSchema: {
      kind: { default: "bar" },
      title: { default: "" },
      unit: { default: "" },
      data: { default: SAMPLE },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [editing, setEditing] = useState(false);
      const props = block.props as { kind: ChartKind; title: string; unit: string; data: string };
      const update = (patch: Partial<typeof props>) => editor.updateBlock(block, { props: patch } as any);
      const data = parseChartData(props.data);
      const kindInfo = CHART_KINDS.find((k) => k.id === props.kind);
      return (
        <div className="chart-block" contentEditable={false} onKeyDown={(e) => editing && e.stopPropagation()}>
          <button
            className="chart-edit"
            onClick={() => {
              setEditing((v) => !v);
              // Terminé : le curseur revient dans la page (⌘Z et la frappe étaient perdus).
              if (editing) editor.focus();
            }}
          >
            <Pencil size={13} /> {editing ? "Terminer" : "Modifier"}
          </button>
          <Guard label="Ce graphique">
            <ChartView kind={props.kind} title={props.title} unit={props.unit} data={data} />
          </Guard>
          {editing && (
            <div className="chart-editor" onPaste={(e) => e.stopPropagation()}>
              <label>
                Type
                <select value={props.kind} onChange={(e) => update({ kind: e.target.value as ChartKind })}>
                  {[...new Set(CHART_KINDS.map((k) => k.group))].map((group) => (
                    <optgroup key={group} label={group}>
                      {CHART_KINDS.filter((k) => k.group === group).map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <div className="chart-editor-row">
                <label>
                  Titre
                  <input value={props.title} placeholder="Évolution du chiffre d'affaires" onChange={(e) => update({ title: e.target.value })} />
                </label>
                <label className="narrow">
                  Unité
                  <input value={props.unit} placeholder="M€, %…" onChange={(e) => update({ unit: e.target.value })} />
                </label>
              </div>
              <label>
                Données — première ligne : en-têtes ; une ligne par catégorie (copie-colle depuis Excel ou Numbers)
                <textarea rows={6} value={props.data} spellCheck={false} onChange={(e) => update({ data: e.target.value })} />
              </label>
              {kindInfo && (
                <div className="chart-hint">
                  <span>Format : {kindInfo.hint}</span>
                  <button onClick={() => update({ data: kindInfo.sample })}>Exemple</button>
                </div>
              )}
            </div>
          )}
        </div>
      );
    },
  },
);

const TONES = [
  { icon: "💡", tone: "blue", label: "Idée" },
  { icon: "📖", tone: "purple", label: "Définition" },
  { icon: "⚠️", tone: "yellow", label: "Attention" },
  { icon: "✅", tone: "green", label: "À retenir" },
  { icon: "❓", tone: "gray", label: "Question" },
  { icon: "🔥", tone: "red", label: "Important" },
];

/** Bloc « Encadré » : définition, point d'attention, à retenir… Cliquer l'icône change le style. */
export const CalloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: { icon: { default: "💡" }, tone: { default: "blue" } },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const props = block.props as { icon: string; tone: string };
      const next = () => {
        const i = TONES.findIndex((t) => t.icon === props.icon);
        const t = TONES[(i + 1) % TONES.length];
        editor.updateBlock(block, { props: { icon: t.icon, tone: t.tone } } as any);
      };
      return (
        <div className={`callout tone-${props.tone}`}>
          <button className="callout-icon" contentEditable={false} onMouseDown={(e) => e.preventDefault()} onClick={next} title="Changer le style">
            {props.icon}
          </button>
          <div className="callout-text" ref={contentRef} />
        </div>
      );
    },
  },
);

export const CALLOUT_PRESETS = TONES;

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    chart: ChartBlock(),
    callout: CalloutBlock(),
  },
});

export const ChartIcon = BarChart3;
