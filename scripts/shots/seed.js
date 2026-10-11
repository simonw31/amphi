// Données de démonstration pour les captures du README (exécuté dans la page, mode ?demo).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await wait(80);
  }
  return false;
};
await until(() => !document.documentElement.classList.contains("booting") && document.querySelector(".sidebar"));
document.getElementById("splash")?.remove();
document.documentElement.classList.remove("booting");
// Une capture est une image fixe : animations et transitions coupées (une fenêtre hors écran ne les fait pas avancer).
const still = document.createElement("style");
still.textContent = "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}.smooth-caret-bar{display:none!important}";
document.head.appendChild(still);

const { call } = await import("/src/bridge.ts");
const t = (text, styles = {}) => ({ type: "text", text, styles });
const P = (...c) => ({ type: "paragraph", content: c });
const H = (level, text) => ({ type: "heading", props: { level }, content: text });
const LI = (...c) => ({ type: "bulletListItem", content: c });
const CO = (icon, tone, ...c) => ({ type: "callout", props: { icon, tone }, content: c });
const author = (name) => t(name, { bold: true, textColor: "purple" });

const strategy = [
  P(t("Séance consacrée aux "), t("écoles de pensée stratégique", { bold: true }), t(" et au diagnostic externe.")),
  CO("📖", "purple", t("Stratégie", { bold: true }), t(" : choix des domaines d'activité et allocation des ressources pour créer un avantage concurrentiel durable.")),
  H(2, "Les écoles de pensée"),
  {
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [[t("Écoles prescriptives", { bold: true })], [t("Écoles descriptives", { bold: true })]] },
        { cells: [[t("Conception — "), author("Andrews"), t(" : SWOT")], [t("Entrepreneuriale — "), author("Schumpeter")]] },
        { cells: [[t("Planification — "), author("Ansoff")], [t("Apprentissage — "), author("Mintzberg"), t(" : stratégie émergente")]] },
        { cells: [[t("Positionnement — "), author("Porter"), t(" : 3 stratégies génériques")], [t("Pouvoir — "), author("Cyert et March")]] },
      ],
    },
  },
  H(2, "Les 5 forces de Porter"),
  LI(t("Rivalité entre concurrents")),
  LI(t("Menace des nouveaux entrants")),
  LI(t("Pouvoir de négociation des fournisseurs et des clients")),
  LI(t("Menace des produits de substitution")),
  CO("🔥", "red", t("À l'examen", { bold: true }), t(" : toujours partir du diagnostic externe avant de recommander une stratégie.")),
  { type: "chart", props: { kind: "bar", title: "Chiffre d'affaires et résultat", unit: "M€", data: "Année;Chiffre d'affaires;Résultat\n2022;118;12\n2023;135;15\n2024;148;19\n2025;164;17" } },
  H(2, "À retenir"),
  { type: "checkListItem", props: { checked: true }, content: [t("Relire le cas Airbnb")] },
  { type: "checkListItem", props: { checked: false }, content: [t("Préparer le QCM du prochain TD")] },
];

const finance = [
  P(t("Le "), t("besoin en fonds de roulement", { bold: true }), t(" finance le cycle d'exploitation : stocks + créances clients − dettes fournisseurs.")),
  { type: "math", props: { latex: "\\text{BFR} = \\text{Stocks} + \\text{Créances} - \\text{Dettes fournisseurs}" } },
  H(2, "Valeur actuelle nette"),
  { type: "math", props: { latex: "\\text{VAN} = \\sum_{t=1}^{n} \\frac{F_t}{(1+r)^t} - I_0" } },
  CO("💡", "blue", t("Une VAN positive crée de la valeur pour l'actionnaire.")),
  P(t("Contrôle le 12/11 sur les chapitres 1 à 3.")),
];

const droit = [
  P(t("Objectif examen (Janvier) : 10 points de questions de cours + 10 points de cas pratique.")),
  H(2, "La cessation des paiements"),
  CO("📖", "purple", t("Impossibilité de faire face au passif exigible avec l'actif disponible (art. L. 631-1).")),
  P(t("À l'examen, ne jamais confondre l'administrateur et le mandataire judiciaire.")),
  P(t("Dossier à rendre pour le 3 novembre.")),
];

const plain = (blocks) =>
  blocks
    .map((b) => {
      const c = b.content;
      if (Array.isArray(c)) return c.map((x) => x.text ?? "").join("");
      if (typeof c === "string") return c;
      return "";
    })
    .join("\n");

async function page(parentId, title, icon, blocks, view = "doc") {
  const p = await call("createPage", { parentId, title, icon, content: "", view });
  const content = view === "board" ? JSON.stringify(blocks) : JSON.stringify(blocks);
  await call("savePage", { id: p.id, title, icon, content, plain: view === "board" ? "" : plain(blocks) });
  return p.id;
}

// Tableau blanc : une carte mentale de la démarche stratégique.
let n = 0;
const id = () => `el${++n}`;
const base = { angle: 0, strokeColor: "#1e1e1e", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, isDeleted: false, link: null, locked: false, updated: 1, version: 1 };
const els = [];
function box(x, y, w, h, label, bg, shape = "rectangle", size = 22) {
  const sid = id();
  const tid = id();
  els.push({ ...base, id: sid, type: shape, x, y, width: w, height: h, backgroundColor: bg, roundness: { type: 3 }, seed: n * 97, versionNonce: n * 13, boundElements: [{ id: tid, type: "text" }] });
  const lines = label.split("\n");
  const th = lines.length * size * 1.25;
  const tw = Math.max(...lines.map((l) => l.length)) * size * 0.55;
  els.push({ ...base, id: tid, type: "text", x: x + (w - tw) / 2, y: y + (h - th) / 2, width: tw, height: th, backgroundColor: "transparent", roundness: null, seed: n * 31, versionNonce: n * 7, boundElements: null, text: label, originalText: label, fontSize: size, fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId: sid, lineHeight: 1.25, autoResize: true });
  return { x, y, w, h };
}
function arrow(a, b) {
  const x1 = a.x + a.w / 2, y1 = a.y + a.h / 2, x2 = b.x + b.w / 2, y2 = b.y + b.h / 2;
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
  const sx = x1 + ux * (Math.abs(ux) * a.w / 2 + Math.abs(uy) * a.h / 2 + 8), sy = y1 + uy * (Math.abs(ux) * a.w / 2 + Math.abs(uy) * a.h / 2 + 8);
  const ex = x2 - ux * (Math.abs(ux) * b.w / 2 + Math.abs(uy) * b.h / 2 + 8), ey = y2 - uy * (Math.abs(ux) * b.w / 2 + Math.abs(uy) * b.h / 2 + 8);
  els.push({ ...base, id: id(), type: "arrow", x: sx, y: sy, width: Math.abs(ex - sx), height: Math.abs(ey - sy), backgroundColor: "transparent", roundness: { type: 2 }, seed: n * 53, versionNonce: n * 3, boundElements: null, points: [[0, 0], [ex - sx, ey - sy]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", elbowed: false });
}
const center = box(430, 260, 260, 110, "Démarche\nstratégique", "#ffec99", "ellipse", 26);
const a = box(80, 60, 230, 90, "Diagnostic\nexterne (PESTEL)", "#a5d8ff");
const b = box(800, 60, 230, 90, "Diagnostic\ninterne (VRIO)", "#b2f2bb");
const c = box(80, 470, 230, 90, "Choix\nstratégiques", "#d0bfff");
const d = box(800, 470, 230, 90, "Mise en œuvre\net contrôle", "#ffc9c9");
[a, b, c, d].forEach((x) => arrow(center, x));
els.push({ ...base, id: id(), type: "text", x: 330, y: 600, width: 460, height: 25, backgroundColor: "transparent", roundness: null, seed: 1234, versionNonce: 99, boundElements: null, text: "« Les 5 forces » → menaces et opportunités", originalText: "« Les 5 forces » → menaces et opportunités", fontSize: 20, fontFamily: 5, textAlign: "center", verticalAlign: "top", containerId: null, lineHeight: 1.25, autoResize: true, strokeColor: "#868e96" });
const scene = { type: "excalidraw", version: 2, source: "amphi", elements: els, appState: { viewBackgroundColor: "#ffffff", gridSize: 20 }, files: {} };

const courses = await call("listPages");
const cours = courses.find((p) => p.title === "Cours")?.id ?? null;
const strat = courses.find((p) => p.title.startsWith("Stratégie"))?.id;
if (strat) await call("savePage", { id: strat, title: "Stratégie — séance 4", icon: "♟️", content: JSON.stringify(strategy), plain: plain(strategy) });
const fin = courses.find((p) => p.title.startsWith("Finance"))?.id;
if (fin) await call("savePage", { id: fin, title: "Finance d'entreprise", icon: "💶", content: JSON.stringify(finance), plain: plain(finance) });
await page(cours, "Droit des entreprises en difficulté", "⚖️", droit);
await page(cours, "Carte mentale — stratégie", "", scene, "board");
const rendre = await call("createPage", { parentId: null, title: "À rendre", icon: "📬", content: "", view: "folder" });
await page(rendre.id, "Dossier de groupe — cas Airbnb", "", [P(t("Analyse PESTEL, Porter et recommandations."))]);
await call("setPref", { key: "streak.days", value: JSON.stringify(Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })) });
await (await import("/src/streak.ts")).reloadStreak();
await call("setPref", { key: "home.exams", value: JSON.stringify([{ id: "e1", name: "Partiel — Stratégie", date: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10) }, { id: "e2", name: "Contrôle — Finance", date: new Date(Date.now() + 32 * 864e5).toISOString().slice(0, 10) }]) });
await call("addTask", { pageId: null, text: "Relire le chapitre sur le BFR demain" });
await call("addTask", { pageId: null, text: "Envoyer le plan de l'exposé au groupe" });
window.__shot = { call, wait, until, t };
