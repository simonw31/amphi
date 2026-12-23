// Remplace l'app Mac quand l'interface tourne dans un simple navigateur (développement).
import { emitNative, type Page } from "./bridge";

type Db = {
  pages: (Page & { plain: string; deleted?: boolean })[];
  state: string | null;
  quizzes?: any[];
  files?: any[];
  cards?: any[];
};

function fakeAgentReply(prompt: string, system = ""): string {
  if (system.includes("Mermaid")) return 'flowchart LR\n  A["Diagnostic"] --> B["Choix stratégique"] --> C["Mise en œuvre"]\n  C --> D["Contrôle"]';
  if (system.includes("tuteur"))
    return (
      "**La stratégie émergente** est celle qui se dessine au fil des actions, sans avoir été planifiée à l'avance.\n\n" +
      "- Pour **Mintzberg**, la stratégie réalisée mélange la stratégie *délibérée* (le plan) et la stratégie *émergente* (ce qui naît des décisions du terrain).\n" +
      "- Elle s'oppose à l'école de la **planification** (Ansoff), où tout est pensé avant d'agir.\n" +
      "- Exemple : une entreprise qui découvre un nouveau marché grâce à un produit vendu par hasard à l'étranger.\n\n" +
      "> À l'examen, cite la distinction *délibérée / émergente* et donne un exemple."
    );
  if (prompt.includes("Transcris en LaTeX")) return "\\frac{\\partial f}{\\partial x} = \\sqrt{x^2 + 1}";
  // « Modifier mes pages » : remplace le premier schéma (bloc de code) trouvé, sinon ajoute après le premier bloc.
  if (prompt.includes("<<<EDIT page=")) {
    const anchors = [...prompt.matchAll(/⟦(\w+):(\w+)⟧\n(```)?/g)];
    const target = anchors.find((m) => m[3]) ?? anchors[0];
    if (!target) return "Je n'ai trouvé aucune page à modifier.";
    const action = target[3] ? "replace" : "insert_after";
    return (
      "- Schéma refait en plus lisible.\n\n" +
      `<<<EDIT page=${target[1]} bloc=${target[2]} action=${action}>>>\n` +
      "```text\nACTIF DISPONIBLE\n      │  comparé à\n      ▼\nPASSIF EXIGIBLE\n```\n<<<FIN EDIT>>>"
    );
  }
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
  if (prompt.includes("fiche de révision"))
    return (
      "## L'essentiel\n- Le **BFR** mesure l'argent immobilisé par le cycle d'exploitation *(Source : Finance d'entreprise)*.\n" +
      "- La **VAN** dit si un investissement crée de la valeur : positive = on investit.\n\n" +
      "## Notions clés\n| Notion | Formule | À retenir |\n|---|---|---|\n" +
      "| BFR | Stocks + créances − dettes fournisseurs | Un BFR qui gonfle pèse sur la trésorerie |\n" +
      "| VAN | Σ flux actualisés − investissement | Sensible au taux d'actualisation |\n\n" +
      "## Pièges à éviter\n> [!attention] Ne pas confondre **BFR** et **trésorerie** : un BFR élevé n'est pas une dette.\n\n" +
      "## Questions pour s'entraîner\n1. Que se passe-t-il si les délais clients s'allongent ? — Le BFR augmente.\n2. Une VAN nulle signifie quoi ? — Le projet rapporte exactement le taux exigé."
    );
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
  // Tests : window.amphiMockSpy voit chaque appel. Il peut le faire échouer en levant une erreur (disque plein…),
  // ou répondre à la place du faux pont en renvoyant une valeur.
  const answer = (window as any).amphiMockSpy?.(method, params);
  if (answer !== undefined) return answer;
  const db = load();
  const now = Date.now() / 1000;
  switch (method) {
    case "listPages":
      return db.pages
        .filter((p) => !p.deleted)
        .map((p) => ({ ...meta(p), fileCount: (db.files ?? []).filter((f) => f.pageId === p.id && !f.deleted).length }));
    case "getPage":
      return db.pages.find((p) => p.id === params.id && !p.deleted) ?? null;
    // Enregistrement du cours simulé : niveau du micro, phrases qui arrivent, réécoute.
    case "recStart": {
      const id = crypto.randomUUID();
      const lines = [
        "Bonjour à tous, aujourd'hui on parle du besoin en fonds de roulement.",
        "Le BFR, c'est les stocks plus les créances clients, moins les dettes fournisseurs.",
        "Retenez bien cette formule, elle tombe tous les ans au partiel.",
        "Passons à la trésorerie nette : fonds de roulement moins BFR.",
      ];
      const rec = { id, pageId: params.pageId ?? null, fileId: crypto.randomUUID(), title: params.title, createdAt: now, duration: 0, segments: [] as any[], marks: "{}" };
      (db as any).recordings = [...((db as any).recordings ?? []), rec];
      let t = 0;
      const tick = window.setInterval(() => {
        t += 0.1;
        rec.duration = t;
        emitNative({ type: "recorder", level: 0.35 + Math.random() * 0.6, time: t } as any);
        const i = Math.floor(t / 4);
        if (i < lines.length && t % 4 < 0.1 && t > 1) {
          const prev = lines[i - 1];
          if (prev) {
            const seg = { start: (i - 1) * 4, end: i * 4, text: prev };
            rec.segments.push(seg);
            emitNative({ type: "recorder", segments: [seg], partial: "" } as any);
          }
        } else if (i < lines.length) {
          const words = lines[i].split(" ");
          emitNative({ type: "recorder", partial: words.slice(0, Math.max(1, Math.round(((t % 4) / 4) * words.length))).join(" ") } as any);
        }
      }, 100);
      (window as any).__recTick = tick;
      (window as any).__rec = rec;
      save(db);
      window.setTimeout(() => emitNative({ type: "recorder", state: "recording", id, time: 0 } as any), 300);
      return { id, fileId: rec.fileId };
    }
    case "recPause":
    case "recResume":
      emitNative({ type: "recorder", state: params && method === "recPause" ? "paused" : "recording" } as any);
      return true;
    case "recStop": {
      window.clearInterval((window as any).__recTick);
      const rec = (window as any).__rec;
      emitNative({ type: "recorder", state: "idle", id: null } as any);
      if (rec) (db as any).recordings = [...((db as any).recordings ?? []).filter((x: any) => x.id !== rec.id), rec];
      save(db);
      return rec ? { id: rec.id, duration: rec.duration, segments: rec.segments.length } : null;
    }
    case "listRecordings":
      return ((db as any).recordings ?? []).filter((r: any) => r.pageId === params.pageId);
    case "getRecording": {
      const r = ((db as any).recordings ?? []).find((x: any) => x.id === params.id);
      return r ? { ...r, segments: JSON.stringify(r.segments) } : null;
    }
    case "saveRecordingMarks": {
      const r = ((db as any).recordings ?? []).find((x: any) => x.id === params.id);
      if (r) r.marks = params.marks;
      const live = (window as any).__rec;
      if (live?.id === params.id) live.marks = params.marks;
      save(db);
      return true;
    }
    case "deleteRecording":
      (db as any).recordings = ((db as any).recordings ?? []).filter((x: any) => x.id !== params.id);
      save(db);
      return true;
    case "playRecording": {
      const r = ((db as any).recordings ?? []).find((x: any) => x.id === params.id);
      window.clearInterval((window as any).__playTick);
      let time = params.at ?? (window as any).__playTime ?? 0;
      (window as any).__playTick = window.setInterval(() => {
        time += 0.25 * (params.rate ?? 1);
        (window as any).__playTime = time;
        emitNative({ type: "playback", id: params.id, playing: time < (r?.duration ?? 0), time, duration: r?.duration ?? 0 } as any);
      }, 250);
      return true;
    }
    case "pausePlayback":
      window.clearInterval((window as any).__playTick);
      emitNative({ type: "playback", id: (window as any).__rec?.id ?? null, playing: false, time: (window as any).__playTime ?? 0, duration: (window as any).__rec?.duration ?? 0 } as any);
      return true;
    case "seekPlayback":
      (window as any).__playTime = params.at;
      return true;
    // Import OneNote simulé : deux sections du groupe « Semestre 1 », une sous-page, une image.
    case "onenoteTree":
      if (!params.token || params.token === "bad") throw new Error("Le jeton Microsoft a expiré ou n'est pas valable. Recopie-le depuis Graph Explorer.");
      return [
        {
          id: "nb1",
          name: "Mon bloc-notes",
          sections: [{ id: "s0", name: "Notes rapides", pages: [{ id: "p0", title: "Idées", level: 0 }] }],
          groups: [
            {
              id: "g1",
              name: "Semestre 1",
              groups: [],
              sections: [
                { id: "s1", name: "Stratégie de l'entreprise", pages: [{ id: "p1", title: "CM 1", level: 0 }, { id: "p2", title: "TD 1", level: 1 }] },
                { id: "s2", name: "Entreprise en difficulté", pages: [{ id: "p3", title: "Cours 1", level: 0 }] },
              ],
            },
          ],
        },
      ];
    case "onenotePage":
      await new Promise((r) => setTimeout(r, 300));
      return {
        html: `<html><head><title>${params.id}</title></head><body><div style="position:absolute;top:120px;left:40px"><h1>Partie ${params.id}</h1><p>Texte <span style="background-color:yellow">surligné</span> et <span style="font-weight:bold">gras</span>.</p><p data-tag="to-do">Relire</p><ul><li>Point A</li></ul></div></body></html>`,
        images: params.id === "p1" ? 1 : 0,
        failedImages: 0,
        attachments: 0,
      };
    case "backlinks":
      return db.pages
        .filter((p) => !p.deleted && p.id !== params.id && String(p.content ?? "").includes(`"pageId":"${params.id}"`))
        .map((p) => ({ id: p.id, title: p.title, icon: p.icon }));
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
    case "allFiles":
      return (db.files ?? []).filter((f: any) => !f.deleted);
    case "pdfGoTo":
      (window as any).__pdfPage = params.page;
      return true;
    case "pdfAnchor":
      return { page: (window as any).__pdfPage ?? 1, pages: 12, selection: (window as any).__pdfSelection ?? "" };
    case "pageTexts":
      return db.pages
        .filter((p) => !p.deleted)
        .map((p: any) => ({ id: p.id, parentId: p.parentId, title: p.title, plain: p.plain ?? "", updatedAt: p.updatedAt ?? now }));
    case "restoreFile": {
      const file = (db.files ?? []).find((f: any) => f.id === params.id) as any;
      if (file) delete file.deleted;
      save(db);
      return true;
    }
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
    case "agentModels": {
      const efforts = ["low", "medium", "high", "xhigh", "max"];
      return {
        claude: { models: [{ id: "opus", name: "Opus (le plus capable)", efforts }, { id: "sonnet", name: "Sonnet (rapide)", efforts }], default: {} },
        codex: { models: [{ id: "gpt-5.6-sol", name: "GPT-5.6-Sol", efforts: [...efforts, "ultra"] }, { id: "gpt-6-sol", name: "GPT-6-Sol", efforts: [...efforts, "ultra"] }], default: { model: "gpt-5.6-sol", effort: "high" } },
      };
    }
    case "agentStatus":
      return { claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } };
    case "runAgent": {
      // Comme Claude : une étape, puis le texte mot à mot, puis la fin.
      const text = fakeAgentReply(String(params.prompt), String(params.system ?? ""));
      const words = text.split(/(?<=\s)/);
      window.setTimeout(() => emitNative({ type: "agentProgress", id: params.id, step: "think" } as any), 600);
      words.forEach((_, i) =>
        window.setTimeout(() => emitNative({ type: "agentProgress", id: params.id, text: words.slice(0, i + 1).join("") } as any), 1500 + i * 60),
      );
      window.setTimeout(() => emitNative({ type: "agentDone", id: params.id, ok: true, text } as any), 1700 + words.length * 60);
      return true;
    }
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
      return ((db as any).versions ?? [])
        .filter((v: any) => v.pageId === params.pageId)
        .sort((a: any, b: any) => b.id - a.id)
        .map((v: any) => ({ id: v.id, title: v.title, createdAt: v.createdAt, size: v.content.length }));
    case "getVersion":
      return ((db as any).versions ?? []).find((v: any) => v.id === params.id) ?? null;
    case "listTrash":
      return db.pages.filter((p) => p.deleted).map((p) => ({ id: p.id, parentId: p.parentId, title: p.title, icon: p.icon, deletedAt: now }));
    case "restorePage": {
      // Comme l'app : la page revient avec ses sous-pages et ses fichiers.
      const back = new Set([params.id as string]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const p of db.pages) if (p.parentId && back.has(p.parentId) && !back.has(p.id)) (back.add(p.id), (grew = true));
      }
      db.pages.forEach((p) => back.has(p.id) && (p.deleted = false));
      (db.files ?? []).forEach((f: any) => f.pageId && back.has(f.pageId) && delete f.deleted);
      save(db);
      return true;
    }
    case "snapshot": {
      const page = db.pages.find((p) => p.id === params.pageId);
      if (!page?.content) return true;
      const versions = ((db as any).versions ??= []);
      versions.push({ id: versions.length + 1, pageId: page.id, title: page.title, content: page.content, createdAt: now });
      save(db);
      return true;
    }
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
      let page = params.pageId ? db.pages.find((p) => p.id === params.pageId) : db.pages.find((p) => p.title === "Tâches" && !p.parentId && !p.deleted && p.view !== "board");
      // Comme l'app Mac : jamais de tâche dans un tableau blanc, elle remplacerait le dessin.
      if (page?.view === "board") throw new Error("Impossible d'ajouter une tâche à cette page");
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
