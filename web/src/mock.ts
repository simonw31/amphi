// Remplace l'app Mac quand l'interface tourne dans un simple navigateur (développement).
import { emitNative, type Page } from "./bridge";

type Db = { pages: (Page & { plain: string; deleted?: boolean })[]; state: string | null };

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
