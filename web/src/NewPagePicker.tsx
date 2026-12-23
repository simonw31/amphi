import "./picker.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpenCheck, FileText, FileUp, Folder, GraduationCap, Mic, RectangleVertical, Scale, Shapes } from "lucide-react";

import { useRealHover } from "./keys";

export type PickerChoice =
  | { kind: "doc" | "board" | "sheet" | "folder" | "import" }
  | { kind: "template"; template: TemplateId };

type TemplateId = "cm" | "td" | "fiche" | "expose";

type Option = { id: string; choice: PickerChoice; title: string; hint: string; icon: ReactNode; tone: string };

const MAIN: Option[] = [
  { id: "doc", choice: { kind: "doc" }, title: "Notes", hint: "Une page de cours, tout au clavier", icon: <FileText size={22} />, tone: "ink" },
  { id: "board", choice: { kind: "board" }, title: "Tableau blanc", hint: "Schémas, cartes mentales, dessins", icon: <Shapes size={22} />, tone: "violet" },
  { id: "sheet", choice: { kind: "sheet" }, title: "Feuilles A4", hint: "Mise en page, comme à l'export", icon: <RectangleVertical size={22} />, tone: "blue" },
  { id: "folder", choice: { kind: "folder" }, title: "Dossier", hint: "Pour ranger pages et fichiers", icon: <Folder size={22} />, tone: "amber" },
];

const TEMPLATES: Option[] = [
  { id: "cm", choice: { kind: "template", template: "cm" }, title: "Cours magistral", hint: "Plan, notions, à retenir", icon: <GraduationCap size={18} />, tone: "ink" },
  { id: "td", choice: { kind: "template", template: "td" }, title: "TD · cas pratique", hint: "Énoncé, problème, méthode", icon: <Scale size={18} />, tone: "ink" },
  { id: "fiche", choice: { kind: "template", template: "fiche" }, title: "Fiche de révision", hint: "L'essentiel, pièges, questions", icon: <BookOpenCheck size={18} />, tone: "ink" },
  { id: "expose", choice: { kind: "template", template: "expose" }, title: "Exposé · oral", hint: "Problématique, plan, répartition", icon: <Mic size={18} />, tone: "ink" },
  { id: "import", choice: { kind: "import" }, title: "Importer un fichier", hint: "PDF, Word, Pages, OneNote…", icon: <FileUp size={18} />, tone: "ink" },
];

const ALL = [...MAIN, ...TEMPLATES];

/** « Nouvelle page » : de grandes cartes pour le type, des modèles en dessous. ⌘N puis ↵ crée toujours des notes. */
export function NewPagePicker({ where, onPick, onClose }: { where: string | null; onPick(choice: PickerChoice): void; onClose(): void }) {
  const [index, setIndex] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  // La fenêtre s'ouvre souvent sous la souris : sans bouger, elle ne change pas le choix (⌘N ↵ = des notes).
  const hovered = useRealHover();

  useEffect(() => {
    panel.current?.focus();
  }, []);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus({ preventScroll: true });
  }, [index]);

  const move = (delta: number) => setIndex((i) => (i + delta + ALL.length) % ALL.length);

  return (
    <div className="np-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="np-panel"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Nouvelle page"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setIndex((i) => (i < MAIN.length ? Math.min(MAIN.length + i, ALL.length - 1) : i));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setIndex((i) => (i >= MAIN.length ? Math.min(i - MAIN.length, MAIN.length - 1) : i));
          } else if (e.key === "Enter") {
            e.preventDefault();
            onPick(ALL[index].choice);
          } else if (/^[1-9]$/.test(e.key) && !e.metaKey) {
            const option = ALL[Number(e.key) - 1];
            if (option) onPick(option.choice);
          }
        }}
      >
        <header className="np-head">
          <h2>Nouvelle page</h2>
          <p>{where ? `Dans « ${where} »` : "À la racine de tes cours"}</p>
        </header>

        <div className="np-main">
          {MAIN.map((o, i) => (
            <button
              key={o.id}
              data-index={i}
              className={`np-card tone-${o.tone}${index === i ? " on" : ""}`}
              style={{ animationDelay: `${40 + i * 45}ms` }}
              onMouseMove={(e) => hovered(e) && setIndex(i)}
              onClick={() => onPick(o.choice)}
            >
              <span className="np-icon">{o.icon}</span>
              <span className="np-title">{o.title}</span>
              <span className="np-hint">{o.hint}</span>
              <kbd className="np-key">{i + 1}</kbd>
            </button>
          ))}
        </div>

        <div className="np-label">Modèles</div>
        <div className="np-templates">
          {TEMPLATES.map((o, k) => {
            const i = MAIN.length + k;
            return (
              <button
                key={o.id}
                data-index={i}
                className={`np-row${index === i ? " on" : ""}`}
                style={{ animationDelay: `${220 + k * 35}ms` }}
                onMouseMove={(e) => hovered(e) && setIndex(i)}
                onClick={() => onPick(o.choice)}
              >
                <span className="np-row-icon">{o.icon}</span>
                <span className="np-row-text">
                  <span className="np-title">{o.title}</span>
                  <span className="np-hint">{o.hint}</span>
                </span>
                <kbd className="np-key">{i + 1}</kbd>
              </button>
            );
          })}
        </div>

        <footer className="np-foot">
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> choisir
          </span>
          <span>
            <kbd>↵</kbd> créer
          </span>
          <span>
            <kbd>esc</kbd> annuler
          </span>
        </footer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modèles : de vrais blocs de départ, à remplir.

const h = (level: number, text: string) => ({ type: "heading", props: { level }, content: text });
const p = (text = "") => ({ type: "paragraph", content: text });
const li = (text = "") => ({ type: "bulletListItem", content: text });
const num = (text = "") => ({ type: "numberedListItem", content: text });
const todo = (text = "") => ({ type: "checkListItem", props: { checked: false }, content: text });
const TONE: Record<string, string> = { "💡": "blue", "📖": "purple", "⚠️": "yellow", "✅": "green", "❓": "gray", "🔥": "red" };
const box = (icon: string, text: string, _tone?: string) => ({ type: "callout", props: { icon, tone: TONE[icon] ?? "blue" }, content: text });

export function templatePage(template: TemplateId, today = new Date()): { title: string; icon: string; blocks: any[] } {
  const day = today.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
  switch (template) {
    case "cm":
      return {
        title: `CM ${day}`,
        icon: "",
        blocks: [
          h(2, "Plan du cours"),
          num(""),
          h(2, "Notions clés"),
          box("📖", "Définition : ", "purple"),
          li(""),
          h(2, "Auteurs et modèles"),
          li(""),
          h(2, "À retenir pour l'examen"),
          box("🔥", "Ce que le prof a souligné : "),
          h(2, "Questions à poser"),
          todo(""),
        ],
      };
    case "td":
      return {
        title: `TD ${day}`,
        icon: "",
        blocks: [
          h(2, "Énoncé"),
          p(""),
          h(2, "Problème posé"),
          box("❓", "La question à trancher : "),
          h(2, "Règles et notions mobilisées"),
          li(""),
          h(2, "Résolution"),
          num("Qualification des faits"),
          num("Application de la règle"),
          num("Conclusion"),
          h(2, "Erreurs à éviter"),
          box("⚠️", ""),
        ],
      };
    case "fiche":
      return {
        title: "Fiche de révision",
        icon: "",
        blocks: [
          h(2, "L'essentiel"),
          li(""),
          li(""),
          li(""),
          h(2, "Définitions"),
          box("📖", "", "purple"),
          h(2, "Auteurs, modèles, chiffres"),
          li(""),
          h(2, "Pièges"),
          box("⚠️", ""),
          h(2, "Questions pour s'entraîner"),
          todo(""),
          todo(""),
        ],
      };
    case "expose":
      return {
        title: "Exposé",
        icon: "",
        blocks: [
          h(2, "Sujet et problématique"),
          box("💡", "Problématique : "),
          h(2, "Plan"),
          h(3, "I. "),
          li(""),
          h(3, "II. "),
          li(""),
          h(2, "Répartition"),
          todo("Introduction — "),
          todo("Partie I — "),
          todo("Partie II — "),
          todo("Conclusion — "),
          h(2, "Sources"),
          li(""),
        ],
      };
  }
}
