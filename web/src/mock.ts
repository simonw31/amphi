// Remplace l'app Mac quand l'interface tourne dans un simple navigateur (développement).
import { emitNative, type Page } from "./bridge";

type Db = {
  pages: (Page & { plain: string; deleted?: boolean })[];
  state: string | null;
  quizzes?: any[];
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
    return { pages: [], state: null };
  }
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
      return db.pages.filter((p) => !p.deleted).map(meta);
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
