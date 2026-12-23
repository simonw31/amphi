import { useState } from "react";
import { CalendarDays, Check, FileText, Sparkles, Target, X } from "lucide-react";
import type { Detected } from "./deadlines";
import { useDetections } from "./detectStore";

const longDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });

/** « Repéré dans tes cours » : les échéances trouvées dans les notes, à ajouter (en datant si besoin) ou à ignorer. */
export function Detections({ onOpenPage, onAdded }: { onOpenPage(id: string): void; onAdded(): void }) {
  const { items, examPoints, accept, ignore } = useDetections();
  const [showPoints, setShowPoints] = useState(false);
  if (!items || (!items.length && !examPoints.length)) return null;
  return (
    <section className="dt">
      {items.length > 0 && (
        <>
          <h2 className="dt-head">
            <Sparkles size={14} aria-hidden /> Repéré dans tes cours
            <span>{items.length}</span>
          </h2>
          <p className="dt-sub">Des contrôles, rendus et oraux trouvés dans tes notes. Ajoute-les à tes tâches, en datant ceux qui n'ont pas de date.</p>
          {items.map((item, i) => (
            <Row key={item.key} item={item} index={i} onOpenPage={onOpenPage} onAccept={(d) => void accept(item, d).then(onAdded)} onIgnore={() => void ignore(item)} />
          ))}
        </>
      )}
      {examPoints.length > 0 && (
        <div className="dt-points">
          <button className="dt-points-toggle" onClick={() => setShowPoints((v) => !v)} aria-expanded={showPoints}>
            <Target size={14} aria-hidden /> {examPoints.length} point{examPoints.length > 1 ? "s" : ""} signalé{examPoints.length > 1 ? "s" : ""} pour l'examen
            <span className="dt-points-more">{showPoints ? "Masquer" : "Voir"}</span>
          </button>
          {showPoints && (
            <ul className="dt-points-list">
              {examPoints.map((p) => (
                <li key={p.key}>
                  <button onClick={() => onOpenPage(p.pageId)}>
                    <span className="dt-point-text">{p.sentence}</span>
                    <span className="dt-page">
                      <FileText size={11} aria-hidden /> <span>{p.pageTitle}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Row({ item, index, onOpenPage, onAccept, onIgnore }: { item: Detected; index: number; onOpenPage(id: string): void; onAccept(date: string | null): void; onIgnore(): void }) {
  const [date, setDate] = useState(item.date ?? "");
  const [leaving, setLeaving] = useState<"added" | "ignored" | null>(null);
  const go = (what: "added" | "ignored") => {
    if (leaving) return; // double clic : la tâche ne s'ajoute qu'une fois
    setLeaving(what);
    window.setTimeout(() => (what === "added" ? onAccept(date || null) : onIgnore()), 280);
  };
  return (
    <div className={`dt-row${leaving ? ` leaving ${leaving}` : ""}`} style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}>
      <span className={`dt-kind k-${item.kind}`}>{item.label}</span>
      <div className="dt-main">
        <p className="dt-sentence">{item.sentence}</p>
        <button className="dt-page" onClick={() => onOpenPage(item.pageId)}>
          <FileText size={11} aria-hidden /> <span>{item.pageTitle}</span>
        </button>
      </div>
      <label className={`dt-date${date ? " set" : ""}`} title={date ? "Échéance" : "Date à renseigner"}>
        <CalendarDays size={13} aria-hidden />
        {date ? <span>{longDate(date)}</span> : <span className="dt-todo">{item.hint ? `À dater (${item.hint})` : "À dater"}</span>}
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date de l'échéance" />
      </label>
      <button className="dt-add" onClick={() => go("added")} title="Ajouter aux tâches">
        <Check size={14} strokeWidth={2.4} /> Ajouter
      </button>
      <button className="dt-ignore" onClick={() => go("ignored")} title="Ce n'est pas une échéance" aria-label="Ignorer">
        <X size={14} />
      </button>
    </div>
  );
}
