// Remplace l'app Mac quand l'interface tourne dans un simple navigateur (développement).
import { emitNative, type Page } from "./bridge";

type Db = {
  pages: (Page & { plain: string; deleted?: boolean })[];
  state: string | null;
  quizzes?: any[];
  files?: any[];
  cards?: any[];
};

function fakeAgentReply(prompt: string): string {
  if (prompt.includes('"questions"'))
    return JSON.stringify({
      title: "Quiz — démonstration",
      questions: [
        { question: "Que mesure le BFR ?", choices: ["Le résultat net", "Le besoin de financement du cycle d'exploitation", "La dette à long terme", "Le chiffre d'affaires"], answer: 1, explanation: "Le BFR mesure l'argent immobilisé par le cycle d'exploitation." },
        { question: "Laquelle n'est pas une force de Porter ?", choices: ["Pouvoir des clients", "Menace des substituts", "Inflation", "Rivalité entre concurrents"], answer: 2, explanation: "L'inflation relève du macro-environnement (PESTEL)." },
      ],
    });
  if (prompt.includes('"cards"'))
    return JSON.stringify({ cards: [{ front: "Que mesure le **BFR** ?", back: "Le besoin de financement du cycle d'exploitation." }, { front: "Citer les 5 forces de Porter", back: "Rivalité, nouveaux entrants, substituts, pouvoir des clients, pouvoir des fournisseurs." }] });
  if (prompt.includes("fiche de révision")) return "## L'essentiel\n- Le **BFR** finance le cycle d'exploitation.\n## Notions clés\n- **BFR** : stocks + créances clients − dettes fournisseurs.";
  const text = prompt.match(/<<<\n([\s\S]*?)\n>>>/)?.[1] ?? "Texte écrit par l'agent de démonstration.";
  return `**Version retravaillée.** ${text.replace(/\*\*/g, "")}`;
}

const KEY = "amphi-mock";

function load(): Db {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "") as Db;
  } catch {
    return location.search.includes("demo") ? demoDb() : { pages: [], state: null };
  }
}

/** Données de démonstration (?demo dans l'URL) pour vérifier le rendu des blocs. */
function demoDb(): Db {
  const t = (text: string, bold = false) => [{ type: "text", text, styles: bold ? { bold: true } : {} }];
  const now = Date.now() / 1000;
  const content = [
    { id: "b1", type: "paragraph", content: t("Le cours porte sur l'analyse concurrentielle et la performance financière.") },
    { id: "b2", type: "callout", props: { icon: "📖", tone: "purple" }, content: [...t("BFR", true), ...t(" : besoin de financement du cycle d'exploitation (stocks + créances − dettes fournisseurs).")] },
    { id: "b3", type: "chart", props: { kind: "bar", title: "Chiffre d'affaires et résultat", unit: "M€", data: "Année;Chiffre d'affaires;Résultat\n2022;120;14\n2023;138;17\n2024;151;21\n2025;167;19" } },
    { id: "b4", type: "image", props: { url: fakeSlide() } },
    { id: "b6", type: "codeBlock", props: { language: "python" }, content: [{ type: "text", text: "notes = [12, 15, 9, 14]\nmoyenne = sum(notes) / len(notes)\nprint(f\"Moyenne : {moyenne}\")", styles: {} }] },
    { id: "b7", type: "diagram", props: { code: "mindmap\n  root((Stratégie))\n    Analyse externe\n      PESTEL\n      5 forces de Porter\n    Analyse interne\n      Ressources\n    Choix stratégiques" } },
    { id: "b8", type: "math", props: { latex: "\\text{BFR} = \\text{Stocks} + \\text{Créances} - \\text{Dettes fournisseurs}" } },
    { id: "b9", type: "paragraph", content: t("La stratégie concurrentielle repose sur l'avantage concurrentiel. La stratégie concurrentielle de domination par les coûts vise les prix bas. La stratégie concurrentielle de différenciation vise la valeur perçue. L'avantage concurrentiel durable protège la marge.") },
    { id: "b5", type: "chart", props: { kind: "line", title: "Part de marché", unit: "%", data: "Trimestre;Airbnb;Booking\nT1;31;42\nT2;33;41\nT3;36;40\nT4;38;39" } },
  ];
  return {
    state: JSON.stringify({ currentId: "demo", expanded: ["cours"], sidebar: true }),
    pages: [
      { id: "cours", parentId: null, title: "Cours", icon: "🎓", content: "", plain: "", sort: 1, updatedAt: now, view: "folder" } as any,
      { id: "demo", parentId: "cours", title: "Stratégie — séance 4", icon: "♟️", content: JSON.stringify(content), plain: "", sort: 1, updatedAt: now },
      { id: "p2", parentId: "cours", title: "Finance d'entreprise", icon: "💶", content: "", plain: "", sort: 2, updatedAt: now },
    ],
    files: [
      { id: "f1", pageId: "cours", name: "Cours 3 - Stratégie concurrentielle.pdf", ext: "pdf", size: 2400000, createdAt: now },
      { id: "f2", pageId: "cours", name: "Cas Tereos.docx", ext: "docx", size: 180000, createdAt: now },
      { id: "f3", pageId: "cours", name: "Slides séance 4.pptx", ext: "pptx", size: 5300000, createdAt: now },
    ],
  };
}

function save(db: Db) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    // stockage indisponible : on garde en mémoire seulement
  }
}

const meta = ({ content: _c, plain: _p, deleted: _d, ...rest }: Db["pages"][number]) => rest;

function fakeSlide(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900">
    <rect width="1600" height="900" fill="#1f3a5f"/>
    <text x="100" y="220" font-family="Helvetica" font-size="84" fill="#fff" font-weight="bold">Les 5 forces de Porter</text>
    <text x="100" y="360" font-family="Helvetica" font-size="48" fill="#cfe0f5">• Rivalité entre concurrents</text>
    <text x="100" y="440" font-family="Helvetica" font-size="48" fill="#cfe0f5">• Menace des nouveaux entrants</text>
    <text x="100" y="520" font-family="Helvetica" font-size="48" fill="#cfe0f5">• Pouvoir des fournisseurs et des clients</text>
    <text x="100" y="600" font-family="Helvetica" font-size="48" fill="#cfe0f5">• Menace des produits de substitution</text>
  </svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

export async function mockCall(method: string, params: Record<string, any>): Promise<unknown> {
  const db = load();
  const now = Date.now() / 1000;
  switch (method) {
    case "listPages":
      return db.pages
        .filter((p) => !p.deleted)
        .map((p) => ({ ...meta(p), fileCount: (db.files ?? []).filter((f) => f.pageId === p.id && !f.deleted).length }));
    case "getPage":
      return db.pages.find((p) => p.id === params.id && !p.deleted) ?? null;
    case "createPage": {
      const siblings = db.pages.filter((p) => p.parentId === (params.parentId ?? null));
      const page = {
        id: crypto.randomUUID(),
        parentId: params.parentId ?? null,
        title: params.title ?? "",
        icon: params.icon ?? "",
        content: params.content ?? "",
        view: params.view ?? "doc",
        plain: "",
        sort: Math.max(0, ...siblings.map((p) => p.sort)) + 1,
        updatedAt: now,
      };
      db.pages.push(page);
      save(db);
      return page;
    }
    case "savePage": {
      const page = db.pages.find((p) => p.id === params.id);
      if (page) Object.assign(page, { title: params.title, icon: params.icon, content: params.content, plain: params.plain, updatedAt: now });
      save(db);
      return true;
    }
    case "movePage": {
      const page = db.pages.find((p) => p.id === params.id);
      if (page) Object.assign(page, { parentId: params.parentId ?? null, sort: params.sort });
      save(db);
      return true;
    }
    case "deletePage": {
      const doomed = new Set([params.id as string]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const p of db.pages) if (p.parentId && doomed.has(p.parentId) && !doomed.has(p.id)) (doomed.add(p.id), (grew = true));
      }
      db.pages.forEach((p) => doomed.has(p.id) && (p.deleted = true));
      save(db);
      return true;
    }
    case "search": {
      const q = String(params.query ?? "").toLowerCase();
      return db.pages
        .filter((p) => !p.deleted && (p.plain + p.title).toLowerCase().includes(q))
        .map((p) => {
          const i = p.plain.toLowerCase().indexOf(q);
          const snippet = i < 0 ? "" : `…${p.plain.slice(Math.max(0, i - 30), i)}\u0001${p.plain.slice(i, i + q.length)}\u0002${p.plain.slice(i + q.length, i + q.length + 40)}…`;
          return { id: p.id, title: p.title, icon: p.icon, snippet };
        });
    }
    case "uploadImage":
      return `data:image/jpeg;base64,${params.data}`;
    case "requestPhoto":
      setTimeout(() => emitNative({ type: "photoIncoming" }), 300);
      setTimeout(() => emitNative({ type: "insertImage", url: fakeSlide(), pageId: null, straightened: true }), 900);
      return true;
    case "listFiles":
      return (db.files ?? []).filter((f) => f.pageId === params.pageId && !f.deleted);
    case "getFile":
      return (db.files ?? []).find((f) => f.id === params.id) ?? null;
    case "importFileData": {
      const ext = String(params.name).split(".").pop()?.toLowerCase() ?? "";
      const file = { id: crypto.randomUUID(), pageId: params.pageId, name: params.name, ext, size: Math.round(String(params.data).length * 0.75), createdAt: now };
      db.files = [...(db.files ?? []), file];
      save(db);
      return file;
    }
    case "importFiles": {
      const samples = ["Cours 3 - Stratégie concurrentielle.pdf", "Cas Tereos.docx", "Slides séance 4.pptx", "Données marché.xlsx"];
      const added = samples.map((name) => ({ id: crypto.randomUUID(), pageId: params.pageId, name, ext: name.split(".").pop(), size: 240000 + Math.round(Math.random() * 3e6), createdAt: now }));
      db.files = [...(db.files ?? []), ...added];
      save(db);
      return added;
    }
    case "renameFile":
    case "moveFile":
    case "deleteFile": {
      const file = (db.files ?? []).find((f) => f.id === params.id);
      if (file && method === "renameFile") file.name = params.name;
      if (file && method === "moveFile") file.pageId = params.pageId;
      if (file && method === "deleteFile") file.deleted = true;
      save(db);
      return true;
    }
    case "renamePage": {
      const page = db.pages.find((p) => p.id === params.id);
      if (page) Object.assign(page, { title: params.title, icon: params.icon });
      save(db);
      return true;
    }
    case "setPageView": {
      const page = db.pages.find((p) => p.id === params.id);
      if (page) (page as any).view = params.view;
      save(db);
      return true;
    }
    case "fileText":
      return "Stratégie concurrentielle. Les cinq forces de Porter : rivalité, nouveaux entrants, substituts, clients, fournisseurs.";
    case "ocrImage":
      return "Les 5 forces de Porter\nRivalité entre concurrents\nMenace des nouveaux entrants";
    case "agentStatus":
      return { claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } };
    case "runAgent":
      window.setTimeout(
        () => emitNative({ type: "agentDone", id: params.id, ok: true, text: fakeAgentReply(String(params.prompt)) } as any),
        5000,
      );
      return true;
    case "cancelAgent":
      return true;
    case "saveQuiz": {
      const id = crypto.randomUUID();
      db.quizzes = [{ id, pageId: params.pageId, title: params.title, data: params.data, best: null, createdAt: now }, ...(db.quizzes ?? [])];
      save(db);
      return id;
    }
    case "listQuizzes":
      return (db.quizzes ?? []).filter((q) => q.pageId === params.pageId);
    case "setQuizBest": {
      const quiz = (db.quizzes ?? []).find((q) => q.id === params.id);
      if (quiz) quiz.best = Math.max(quiz.best ?? 0, params.score);
      save(db);
      return true;
    }
    case "addCards": {
      const cards = (params.cards ?? []).map((c: any) => ({ id: crypto.randomUUID(), pageId: params.pageId, front: c.front, back: c.back, due: now, interval: 0, ease: 2.5, reps: 0, lapses: 0 }));
      db.cards = [...(db.cards ?? []), ...cards];
      save(db);
      return cards.length;
    }
    case "dueCards":
      return (db.cards ?? [])
        .filter((c) => c.due <= now)
        .map((c) => ({ ...c, pageTitle: db.pages.find((p) => p.id === c.pageId)?.title ?? null, pageIcon: db.pages.find((p) => p.id === c.pageId)?.icon ?? null }));
    case "updateCard": {
      const card = (db.cards ?? []).find((c) => c.id === params.id);
      if (card) Object.assign(card, params);
      save(db);
      return true;
    }
    case "deleteCard":
      db.cards = (db.cards ?? []).filter((c) => c.id !== params.id);
      save(db);
      return true;
    case "cardStats":
      return { total: (db.cards ?? []).length, due: (db.cards ?? []).filter((c) => c.due <= now).length, perPage: {} };
    case "listEvents":
      return ((db as any).events ?? []).filter((e: any) => !e.deleted);
    case "saveEvent": {
      const event = params.event ?? params;
      const events = ((db as any).events ??= []);
      const id = event.id || crypto.randomUUID();
      const existing = events.find((e: any) => e.id === id);
      if (existing) Object.assign(existing, event, { id });
      else events.push({ ...event, id });
      save(db);
      return id;
    }
    case "deleteEvent": {
      const event = ((db as any).events ?? []).find((e: any) => e.id === params.id);
      if (event) event.deleted = true;
      save(db);
      return true;
    }
    case "listRuns":
      return [...((db as any).runs ?? [])].sort((a: any, b: any) => b.createdAt - a.createdAt).slice(0, params.limit ?? 200);
    case "saveRun": {
      const run = params.run ?? params;
      const runs = ((db as any).runs ??= []);
      const existing = runs.find((r: any) => r.id === run.id);
      if (existing) Object.assign(existing, run);
      else runs.push({ createdAt: now, ...run });
      save(db);
      return true;
    }
    case "deleteRun":
      (db as any).runs = ((db as any).runs ?? []).filter((r: any) => r.id !== params.id && r.thread !== params.id);
      save(db);
      return true;
    case "listVersions":
    case "listTrash":
      return method === "listTrash"
        ? db.pages.filter((p) => p.deleted).map((p) => ({ id: p.id, parentId: p.parentId, title: p.title, icon: p.icon, deletedAt: now }))
        : [];
    case "restorePage": {
      const page = db.pages.find((p) => p.id === params.id);
      if (page) page.deleted = false;
      save(db);
      return true;
    }
    case "snapshot":
    case "backupNow":
    case "revealBackups":
      return true;
    case "runCode":
      return { stdout: "[1] 4.5\nMoyenne calculée.\n", stderr: "", status: 0, seconds: 0.4, images: [] };
    case "corpus":
      return db.pages.filter((p) => !p.deleted).map((p) => `${p.title}.\n${p.plain || p.content}`).join("\n");
    case "exportDocument":
    case "copyRichHTML":
    case "openURL":
    case "setInlinePredictions":
      return true;
    case "getPref":
      return (db as any).prefs?.[params.key] ?? null;
    case "setPref":
      (db as any).prefs = { ...((db as any).prefs ?? {}), [params.key]: params.value };
      save(db);
      return true;
    case "addTask": {
      let page = params.pageId ? db.pages.find((p) => p.id === params.pageId) : db.pages.find((p) => p.title === "Tâches" && !p.parentId && !p.deleted);
      if (!page) {
        page = { id: crypto.randomUUID(), parentId: null, title: "Tâches", icon: "✅", content: "[]", plain: "", sort: 99, updatedAt: now };
        db.pages.push(page);
      }
      const blocks = JSON.parse(page.content || "[]");
      const blockId = crypto.randomUUID();
      blocks.push({ id: blockId, type: "checkListItem", props: { checked: false }, content: [{ type: "text", text: params.text, styles: {} }], children: [] });
      page.content = JSON.stringify(blocks);
      save(db);
      return { pageId: page.id, blockId };
    }
    case "allTasks": {
      const tasks: any[] = [];
      for (const page of db.pages.filter((p) => !p.deleted)) {
        const walk = (blocks: any[]) =>
          blocks.forEach((b) => {
            if (b.type === "checkListItem") {
              const text = (b.content ?? []).map((c: any) => c.text ?? "").join("");
              if (text.trim()) tasks.push({ pageId: page.id, pageTitle: page.title, pageIcon: page.icon, blockId: b.id, text, checked: Boolean(b.props?.checked) });
            }
            walk(b.children ?? []);
          });
        try {
          walk(JSON.parse(page.content || "[]"));
        } catch {
          // contenu illisible
        }
      }
      return tasks;
    }
    case "setTaskChecked": {
      const page = db.pages.find((p) => p.id === params.pageId);
      if (!page) return false;
      const blocks = JSON.parse(page.content || "[]");
      const walk = (list: any[]) =>
        list.forEach((b) => {
          if (b.id === params.blockId) b.props = { ...b.props, checked: params.checked };
          walk(b.children ?? []);
        });
      walk(blocks);
      page.content = JSON.stringify(blocks);
      save(db);
      return true;
    }
    case "getState":
      return db.state;
    case "setState":
      db.state = params.state;
      save(db);
      return true;
    case "confirm":
      return window.confirm(`${params.title}\n${params.message}`);
    default:
      return null;
  }
}
