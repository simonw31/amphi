import { useCallback, useEffect, useState } from "react";
import { call } from "./bridge";
import { shortDay } from "./dates";
import { addTask } from "./notesSync";
import { detectDeadlines, detectExamPoints, type Detected, type ExamPoint, type PageText } from "./deadlines";

// Ce que l'analyse des notes propose, et ce que tu en as fait (ajouté ou ignoré), gardé dans « detect.decisions ».

const KEY = "detect.decisions";
type Decisions = Record<string, "added" | "ignored">;

async function readDecisions(): Promise<Decisions> {
  try {
    const raw = JSON.parse((await call<string | null>("getPref", { key: KEY })) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

const ddmm = (iso: string) => shortDay(new Date(`${iso}T12:00:00`));
const EXAM_KINDS = new Set(["examen", "partiel", "controle", "qcm", "oral"]);

export function useDetections() {
  const [items, setItems] = useState<Detected[] | null>(null);
  const [examPoints, setExamPoints] = useState<ExamPoint[]>([]);

  const load = useCallback(async () => {
    const [pages, decisions] = await Promise.all([call<PageText[] | null>("pageTexts").catch(() => null), readDecisions()]);
    const list = pages ?? [];
    setItems(detectDeadlines(list).filter((d) => !d.past && !decisions[d.key]));
    setExamPoints(detectExamPoints(list));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (item: Detected, decision: "added" | "ignored") => {
    const decisions = await readDecisions();
    decisions[item.key] = decision;
    await call("setPref", { key: KEY, value: JSON.stringify(decisions) });
    setItems((list) => (list ?? []).filter((d) => d.key !== item.key));
  };

  /** Devient une tâche (page « Tâches ») datée si on a la date ; une épreuve datée rejoint aussi le compte à rebours de l'accueil. */
  const accept = async (item: Detected, date: string | null) => {
    // La date de l'échéance vient en premier (l'écran Tâches lit la première date du texte) ; celles des titres
    // de cours (« Cours 3 28/09 ») et de la phrase sont neutralisées pour ne pas être prises pour l'échéance.
    const calm = (s: string) => s.replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g, (_, d, m, y) => `${d}.${m}${y ? `.${y}` : ""}`);
    const short = item.sentence.length > 70 ? `${item.sentence.slice(0, 70).trimEnd()}…` : item.sentence;
    const about = `${calm(item.pageTitle)}${item.sentence !== item.pageTitle ? ` : ${calm(short)}` : ""}`;
    const text = date ? `${item.label} le ${ddmm(date)} — ${about}` : `${item.label} — ${about}`;
    await addTask(text);
    if (date && EXAM_KINDS.has(item.kind)) {
      try {
        const exams = JSON.parse((await call<string | null>("getPref", { key: "home.exams" })) ?? "[]");
        const list = Array.isArray(exams) ? exams : [];
        list.push({ id: crypto.randomUUID(), name: `${item.label} — ${item.pageTitle}`, date });
        await call("setPref", { key: "home.exams", value: JSON.stringify(list) });
      } catch {
        /* le compte à rebours reste comme il était */
      }
    }
    await decide(item, "added");
  };

  return { items, examPoints, reload: load, accept, ignore: (item: Detected) => decide(item, "ignored") };
}
