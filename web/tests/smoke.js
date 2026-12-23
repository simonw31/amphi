// Tests de fumée d'Amphi, exécutés dans la page par scripts/webtest.swift (vrai WebKit, hors écran).
// Lancer : ./scripts/test.sh (voir l'en-tête du script).
//
// Chaque scénario part d'une page fraîchement chargée avec un stockage préparé : le harnais note sa
// progression dans sessionStorage, recharge la page, et le lanceur réinjecte ce fichier qui reprend
// au test suivant. Hors écran, requestAnimationFrame peut ne jamais se déclencher : on attend
// uniquement avec setTimeout.
// Dans un scénario, les tests s'enchaînent sur la même page (chacun part de l'état laissé par le
// précédent) : pour en isoler un, filtrer plutôt sur le nom du scénario (AMPHI_TEST_ONLY="Démo").

// ---------------------------------------------------------------------------
// Harnais

const STATE_KEY = "webtest-state";
const MOCK_KEY = "amphi-mock";
const all = [];
let declaring = null;

/** Scénario : une page chargée depuis `url` sur un localStorage vidé (clear) puis rempli (local). */
function scenario(name, setup, body) {
  declaring = { name, ...setup };
  body();
  declaring = null;
}

function test(name, fn, { timeout = 15000 } = {}) {
  all.push({ scenario: declaring, name: `${declaring.name} › ${name}`, fn, timeout });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class AssertionError extends Error {}

function assert(condition, message = "assertion fausse") {
  if (!condition) throw new AssertionError(message);
}

function assertEqual(actual, expected, message = "") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new AssertionError(`${message ? `${message} : ` : ""}attendu ${e}, obtenu ${a}`);
}

function assertIncludes(haystack, needle, message = "") {
  if (!String(haystack).includes(needle))
    throw new AssertionError(`${message ? `${message} : ` : ""}« ${String(haystack).slice(0, 300)} » ne contient pas « ${needle} »`);
}

/** Attend qu'une fonction renvoie une valeur vraie (sondage par setTimeout, pas de rAF). */
async function waitFor(fn, { timeout = 5000, interval = 40, message = "condition" } = {}) {
  const end = Date.now() + timeout;
  let lastError;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() > end) throw new AssertionError(`délai dépassé (${timeout} ms) : ${typeof message === "function" ? message() : message}${lastError ? ` (${lastError.message})` : ""}`);
    await sleep(interval);
  }
}

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Premier élément `sel` dont le texte contient `text`. */
const byText = (sel, text, root = document) => $$(sel, root).find((el) => el.textContent.includes(text)) ?? null;

const waitForSelector = (sel, opts = {}) =>
  waitFor(() => (opts.text ? byText(sel, opts.text) : $(sel)), { message: `${sel}${opts.text ? ` « ${opts.text} »` : ""}`, ...opts });

/** Clic complet : certains menus réagissent à mousedown, d'autres à click. */
function click(el) {
  assert(el, "élément à cliquer introuvable");
  const opts = { bubbles: true, cancelable: true, composed: true, view: window, button: 0 };
  el.dispatchEvent(new PointerEvent("pointerdown", opts));
  el.dispatchEvent(new MouseEvent("mousedown", opts));
  el.dispatchEvent(new PointerEvent("pointerup", opts));
  el.dispatchEvent(new MouseEvent("mouseup", opts));
  el.dispatchEvent(new MouseEvent("click", opts));
}

/** Touche clavier (keydown puis keyup) sur l'élément actif. */
function key(name, mods = {}, target = document.activeElement ?? document.body) {
  const code = name.length === 1 ? (/[a-z]/i.test(name) ? `Key${name.toUpperCase()}` : name === " " ? "Space" : "") : name;
  const init = { key: name, code, bubbles: true, cancelable: true, composed: true, ...mods };
  const down = new KeyboardEvent("keydown", init);
  target.dispatchEvent(down);
  target.dispatchEvent(new KeyboardEvent("keyup", init));
  return down;
}

/** Saisie dans un champ contrôlé par React (input, textarea). */
function fill(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Zone éditable de BlockNote dans la page principale. */
const editorDom = () => $(".scroll .bn-editor[contenteditable='true']");

/** Place le curseur à la fin du dernier bloc de texte de l'éditeur. */
async function caretAtEnd() {
  const dom = await waitFor(editorDom, { message: "éditeur BlockNote" });
  dom.focus();
  const inline = $$(".bn-inline-content", dom).pop();
  assert(inline, "aucun bloc de texte dans l'éditeur");
  const range = document.createRange();
  range.selectNodeContents(inline);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  // ProseMirror lit la sélection sur selectionchange.
  await sleep(60);
  return dom;
}

/** Tape du texte caractère par caractère, comme au clavier (déclenche les menus « / » et « @ »). */
async function typeText(text) {
  for (const ch of text) {
    document.execCommand("insertText", false, ch);
    await sleep(15);
  }
  await sleep(60);
}

/** Nouveau bloc vide à la fin de la page, curseur dedans. */
async function newBlock() {
  await caretAtEnd();
  key("Enter");
  await sleep(80);
}

const mockDb = () => JSON.parse(localStorage.getItem(MOCK_KEY) ?? "null");

/** Erreurs JavaScript de la page (capturées par le lanceur avant le chargement). L'avertissement
 *  « ResizeObserver loop » est bénin (une mise en page relancée dans la même image), on l'ignore. */
const pageErrors = () => (window.__webtestErrors ?? []).filter((e) => !/Download the React DevTools|ResizeObserver loop/.test(e));

/** Attend que l'app ait démarré (barre latérale ou accueil du premier lancement). */
const booted = () => waitFor(() => $(".sidebar .tree, .ob"), { timeout: 10000, message: "démarrage de l'app" });

const openSidebarPage = async (title) => {
  const row = await waitForSelector(".tree-row", { text: title });
  click(row);
  await waitFor(() => $(".page-title")?.value === title, { message: `page « ${title} » ouverte` });
  await sleep(150);
};

async function runAll() {
  let state;
  try {
    state = JSON.parse(sessionStorage.getItem(STATE_KEY) ?? "null");
  } catch {
    state = null;
  }
  if (!state) state = { results: [], next: 0, loaded: null, only: new URLSearchParams(location.search).get("webtest-only") ?? "" };
  const publish = (done = false) => {
    window.__webtest = { results: state.results, done };
    sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
  };
  const wanted = (t) => !state.only || t.name.toLowerCase().includes(state.only.toLowerCase());
  publish();
  for (let i = state.next; i < all.length; i++) {
    const t = all[i];
    if (!wanted(t)) continue;
    if (state.loaded !== t.scenario.name) {
      // Nouveau scénario : stockage préparé avant les scripts de l'app, puis rechargement.
      state.loaded = t.scenario.name;
      state.next = i;
      publish();
      sessionStorage.setItem("webtest-prep", JSON.stringify({ clear: true, local: t.scenario.local ?? {} }));
      location.href = t.scenario.url;
      return;
    }
    const started = Date.now();
    let error = null;
    try {
      await Promise.race([t.fn(), sleep(t.timeout).then(() => Promise.reject(new AssertionError(`délai du test dépassé (${t.timeout} ms)`)))]);
    } catch (e) {
      error = e instanceof AssertionError ? e.message : `${e?.message ?? e}\n${e?.stack ?? ""}`.trim();
    }
    state.results.push({ name: t.name, ok: !error, error, ms: Date.now() - started });
    state.next = i + 1;
    publish();
  }
  sessionStorage.removeItem(STATE_KEY);
  window.__webtest = { results: state.results, done: true };
}

// ---------------------------------------------------------------------------
// Tests

const noNewErrors = () => test("aucune erreur JavaScript pendant le scénario", async () => assertEqual(pageErrors(), [], "erreurs JavaScript"));

scenario("Démo", { url: "/?demo" }, () => {
  test("l'app démarre sans erreur", async () => {
    await booted();
    await waitForSelector(".page-title");
    assert(!$(".ob"), "l'accueil du premier lancement ne doit pas s'afficher avec des pages");
    assertEqual(pageErrors(), [], "erreurs JavaScript");
  });

  test("la barre latérale liste les pages de démonstration", async () => {
    const titles = await waitFor(() => {
      const list = $$(".tree-row .tree-title").map((el) => el.textContent);
      return list.includes("Stratégie — séance 4") && list;
    });
    for (const t of ["Cours", "Stratégie — séance 4", "Finance d'entreprise"]) assert(titles.includes(t), `« ${t} » absente de ${JSON.stringify(titles)}`);
    assertEqual($(".page-title").value, "Stratégie — séance 4", "page ouverte au démarrage (état sauvegardé)");
  });

  test("ouvrir une page et taper du texte l'enregistre", async () => {
    await openSidebarPage("Finance d'entreprise");
    assert($(".tree-row.active")?.textContent.includes("Finance d'entreprise"), "la page ouverte est surlignée");
    await caretAtEnd();
    await typeText("Le BFR se finance");
    // Enregistrement après 400 ms sans frappe.
    const page = await waitFor(() => {
      const p = mockDb()?.pages.find((x) => x.id === "p2");
      return p?.content.includes("Le BFR se finance") && p;
    }, { timeout: 3000, message: "texte enregistré dans le stockage simulé" });
    assertIncludes(page.plain, "Le BFR se finance", "texte brut pour la recherche");
    await waitFor(() => $(".save-dot.saved"), { message: "pastille « Enregistré »" });
  });

  test("« / » ouvre le menu des blocs", async () => {
    await newBlock();
    await typeText("/");
    const menu = await waitForSelector(".bn-suggestion-menu", { message: "menu « / »" });
    for (const item of ["Graphique", "Schéma", "Demander à l'IA"]) assert(byText(".bn-suggestion-menu-item", item, menu), `entrée « ${item} » absente`);
    await typeText("graph");
    // Filtré par la saisie : le graphique reste, le schéma (sans alias « graph ») disparaît.
    await waitFor(() => byText(".bn-suggestion-menu-item", "Graphique") && !byText(".bn-suggestion-menu-item", "Schéma"), { message: "menu filtré" });
    key("Escape");
    await waitFor(() => !$(".bn-suggestion-menu"), { message: "menu fermé par Échap" });
    // On efface « /graph » pour laisser la page propre.
    for (let i = 0; i < 6; i++) document.execCommand("delete");
  });

  test("« @ » insère un lien de page, et la page citée affiche « Citée dans »", async () => {
    await newBlock();
    await typeText("Voir @Strat");
    const item = await waitForSelector(".bn-suggestion-menu-item", { text: "Stratégie — séance 4", message: "page proposée par « @ »" });
    click(item);
    const chip = await waitForSelector(".scroll .bn-editor .page-link", { message: "lien de page inséré" });
    assertEqual(chip.dataset.pageId, "demo");
    assertIncludes(chip.textContent, "Stratégie — séance 4");
    await waitFor(() => mockDb()?.pages.find((x) => x.id === "p2")?.content.includes('"pageId":"demo"'), { timeout: 3000, message: "lien enregistré" });
    // Clic sur le lien : ouvre la page citée, qui liste la page qui la cite.
    click(chip);
    await waitFor(() => $(".page-title")?.value === "Stratégie — séance 4", { message: "page citée ouverte par le lien" });
    const back = await waitForSelector(".backlinks", { text: "Citée dans", timeout: 4000 });
    assertIncludes(back.textContent, "Finance d'entreprise");
  });

  test("⌘K ouvre la palette et trouve une page", async () => {
    document.activeElement?.blur?.();
    key("k", { metaKey: true }, document.body);
    const input = await waitForSelector(".palette-input input", { message: "palette ouverte" });
    fill(input, "finance");
    const item = await waitForSelector(".palette-item", { text: "Finance d'entreprise", message: "page trouvée" });
    // Recherche dans le texte des notes (tapé plus haut).
    fill(input, "se finance");
    await waitForSelector(".palette-item", { text: "Finance d'entreprise", message: "page trouvée par son contenu" });
    key("Enter", {}, input);
    await waitFor(() => !$(".palette"), { message: "palette fermée" });
    await waitFor(() => $(".page-title")?.value === "Finance d'entreprise", { message: "page ouverte depuis la palette" });
    assert(item, "résultat");
  });

  test("enregistrer le cours depuis le micro de la barre du haut ajoute une puce", async () => {
    const mic = await waitForSelector(".topbar .rec-toggle");
    assert(!$(".rec-chip"), "pas d'enregistrement au départ");
    click(mic);
    await waitFor(() => $(".topbar .rec-toggle.on"), { message: "enregistrement en cours" });
    await sleep(1500);
    click($(".topbar .rec-toggle"));
    await waitFor(() => !$(".topbar .rec-toggle.on"), { message: "enregistrement arrêté" });
    const chip = await waitForSelector(".attachments .rec-chip", { timeout: 4000, message: "puce de l'enregistrement" });
    assertEqual(mockDb().recordings?.length, 1, "enregistrement rangé");
    const seconds = Math.floor(mockDb().recordings[0].duration);
    assert(seconds >= 1, `durée enregistrée (${mockDb().recordings[0].duration} s)`);
    assertIncludes(chip.textContent, `0:0${seconds}`, "durée affichée sur la puce");
    assertEqual(mockDb().recordings[0].pageId, "p2", "relié à la page ouverte");
  });

  test("Agents : une question reçoit une réponse écrite en direct puis finale", async () => {
    click(byText(".sidebar-nav button", "Agents"));
    const input = await waitForSelector(".ax-input", { message: "écran Agents" });
    input.focus();
    fill(input, "Quelle différence entre BFR et trésorerie ?");
    key("Enter", {}, input);
    await waitForSelector(".ax-live", { timeout: 6000, message: "texte en cours d'écriture" });
    const answer = await waitForSelector(".ax-answer", { timeout: 15000, message: "réponse finale" });
    await waitFor(() => !$(".ax-live"), { message: "fin du direct" });
    assertIncludes(answer.textContent, "Version retravaillée");
    assert(byText(".ax-answer button", "Essayer avec"), "actions de la réponse");
  }, { timeout: 25000 });

  test("les écrans principaux s'ouvrent depuis la barre latérale", async () => {
    const screens = [
      ["Accueil", ".scroll .home", "Accueil"],
      ["Planning", ".scroll .plan-week, .scroll [class^='plan']", "Planning"],
      ["Tâches", ".scroll .tk", "Tâches"],
      ["Réviser", ".scroll .rv", "Révision"],
    ];
    for (const [button, selector, crumb] of screens) {
      click(byText(".sidebar-nav button", button));
      await waitForSelector(selector, { message: `écran ${button}` });
      assertIncludes($(".breadcrumbs").textContent, crumb, `fil d'Ariane de ${button}`);
    }
    click($(".sidebar .trash-link"));
    await waitForSelector(".scroll .bin", { text: "Corbeille", message: "corbeille" });
    click($(".sidebar-foot-row .icon-button[title^='Réglages']"));
    const settings = await waitForSelector(".sx-dialog.st", { message: "réglages" });
    click(settings.closest(".sx-overlay"));
    await waitFor(() => !$(".sx-dialog.st"), { message: "réglages fermés" });
  });

  test("un dossier affiche ses fichiers et ses pages", async () => {
    click(await waitForSelector(".tree-row", { text: "Cours" }));
    const explorer = await waitForSelector(".folder-page .explorer", { message: "vue dossier" });
    assertEqual($(".folder-title").value, "Cours");
    await waitFor(() => explorer.textContent.includes("Slides séance 4.pptx"), { message: "fichiers du dossier" });
    for (const name of ["Cours 3 - Stratégie concurrentielle.pdf", "Cas Tereos.docx", "Stratégie — séance 4", "Finance d'entreprise"]) assertIncludes(explorer.textContent, name);
    assert($(".topbar .segmented.icons button.on[title^='Dossier']"), "bascule Document/Dossier sur « Dossier »");
  });

  test("barre du haut : précédent et suivant, menus, écran divisé, renommage", async () => {
    const title = () => $(".page-title")?.value ?? $(".folder-title")?.value;
    // Historique : … → Finance d'entreprise (palette) → Cours (dossier).
    click($(".topbar .icon-button[title^='Page précédente']"));
    await waitFor(() => title() === "Finance d'entreprise", { message: "retour à la page précédente" });
    assert(!$(".topbar .icon-button[title^='Page suivante']").disabled, "« suivant » actif après un retour");
    click($(".topbar .icon-button[title^='Page suivante']"));
    await waitFor(() => title() === "Cours", { message: "page suivante" });
    click($(".topbar .icon-button[title^='Page précédente']"));
    await waitFor(() => title() === "Finance d'entreprise", { message: "retour à la page" });

    click($(".topbar-button.ai"));
    const dropdown = await waitForSelector(".topbar .dropdown", { message: "menu Produire" });
    for (const label of ["Mettre en forme joliment", "Fiche de révision", "Quiz", "Flashcards", "Diapos → notes"]) assertIncludes(dropdown.textContent, label);
    key("Escape", {}, document.body);
    await waitFor(() => !$(".topbar .dropdown"), { message: "menu Produire fermé par Échap" });

    click($(".topbar .icon-button[title=\"Plus d'options\"]"));
    const menu = await waitForSelector(".context-menu", { message: "menu Plus d'options" });
    assertIncludes(menu.textContent, "Historique de la page");
    click(byText(".context-menu .menu-item", "Ouvrir une page ou un PDF à côté"));
    const input = await waitForSelector(".sp-search input", { message: "sélecteur « Ouvrir à côté »" });
    fill(input, "Stratégie");
    // Les documents passent avant les pages : on choisit la page elle-même.
    click(await waitForSelector(".sp-row", { text: "Stratégie — séance 4" }));
    await waitForSelector(".side-pane .file-bar-name", { text: "Stratégie — séance 4", message: "volet de droite" });
    assert($(".content.split"), "écran divisé");
    assertEqual(title(), "Finance d'entreprise", "la page principale ne change pas");
    click($(".side-pane .icon-button[title^='Fermer']"));
    await waitFor(() => !$(".side-pane"), { message: "volet fermé" });

    // ⌥⌘N : nouveau dossier, puis la fenêtre de renommage.
    key("n", { metaKey: true, altKey: true }, document.body);
    const field = await waitForSelector(".rename-dialog input", { message: "fenêtre Renommer" });
    assertEqual(field.value, "Nouveau dossier");
    field.value = "Partiels";
    click($(".rename-dialog button[type='submit']"));
    await waitFor(() => !$(".rename-dialog"), { message: "fenêtre fermée" });
    await waitForSelector(".tree-row .tree-title", { text: "Partiels", message: "dossier renommé dans la barre latérale" });
    await waitFor(() => $(".folder-title")?.value === "Partiels", { message: "en-tête du dossier à jour" });
    assertEqual(mockDb().pages.find((p) => p.title === "Partiels")?.parentId, "cours", "créé à côté de la page ouverte");
  });

  test("export Markdown d'une page complète", async () => {
    const { buildMarkdown } = await import("/src/exportDoc.ts");
    const page = mockDb().pages.find((p) => p.id === "demo");
    const md = buildMarkdown([{ id: page.id, title: page.title, icon: page.icon, blocks: JSON.parse(page.content), depth: 0 }]);
    assert(md.length > 200, `Markdown trop court (${md.length})`);
    assert(md.startsWith("# ♟️ Stratégie — séance 4"), `titre : ${md.slice(0, 60)}`);
    for (const part of ["analyse concurrentielle", "```chart", "```mermaid", "```math", "```python", "**BFR**"]) assertIncludes(md, part);
    // Le graphique reste réimportable : JSON valide dans le bloc ```chart.
    const chart = md.match(/```chart\n([\s\S]*?)\n```/)?.[1];
    assertEqual(JSON.parse(chart).kind, "bar", "graphique exporté");
    // Sous-page : titre de niveau 2.
    assert(buildMarkdown([{ id: "x", title: "Annexe", icon: "", blocks: [], depth: 1 }]).startsWith("## Annexe"), "profondeur → niveau de titre");
  });

  noNewErrors();
});

scenario("Premier lancement", { url: "/" }, () => {
  test("stockage vide : l'accueil s'affiche", async () => {
    await booted();
    await waitForSelector(".ob", { message: "accueil du premier lancement" });
    assertEqual($$(".tree-row").length, 0, "aucune page avant l'accueil");
    assertIncludes($(".ob-next").textContent, "Commencer");
  });

  test("terminer l'accueil crée « Prise en main » et les cours choisis", async () => {
    click($(".ob-next"));
    await waitForSelector(".ob-suggest button", { text: "Stratégie", message: "étape des cours" });
    click(byText(".ob-suggest button", "Stratégie"));
    const input = $(".ob-field input");
    fill(input, "Comptabilité");
    key("Enter", {}, input);
    await waitFor(() => $$(".ob-chip").length === 2, { message: "deux cours choisis" });
    for (let i = 0; i < 3; i++) {
      click($(".ob-next"));
      await sleep(120);
    }
    await waitFor(() => $(".ob-next")?.textContent.includes("Ouvrir Amphi"), { message: "dernière étape" });
    click($(".ob-next"));
    await waitFor(() => !$(".ob"), { message: "accueil fermé" });
    await waitFor(() => $(".page-title")?.value === "Prise en main", { message: "page « Prise en main » ouverte" });
    const titles = await waitFor(() => {
      const list = $$(".tree-row .tree-title").map((el) => el.textContent);
      return list.includes("Comptabilité") && list;
    }, { message: "cours visibles dans la barre latérale (dossier déplié)" });
    for (const t of ["Prise en main", "Cours", "Stratégie", "Comptabilité"]) assert(titles.includes(t), `« ${t} » absente de ${JSON.stringify(titles)}`);
    const db = mockDb();
    const folder = db.pages.find((p) => p.title === "Cours" && !p.parentId);
    assertEqual(folder?.view, "folder", "« Cours » est un dossier");
    assertEqual(db.pages.filter((p) => p.parentId === folder.id).map((p) => [p.title, p.icon]), [["Stratégie", "🧭"], ["Comptabilité", "📒"]]);
    assert(JSON.parse(db.prefs.onboarding).welcomed, "accueil marqué comme vu");
    assert(editorDom()?.textContent.length > 100, "la page de prise en main a du contenu");
  });

  noNewErrors();
});

scenario("OneNote", { url: "/?demo" }, () => {
  const runImport = async () => {
    document.activeElement?.blur?.();
    key("k", { metaKey: true }, document.body);
    const input = await waitForSelector(".palette-input input", { message: "palette ouverte" });
    fill(input, "OneNote");
    await waitForSelector(".palette-item", { text: "depuis OneNote", message: "commande d'import trouvée" });
    key("Enter", {}, input);
    const token = await waitForSelector(".on-token input", { message: "assistant OneNote ouvert" });
    fill(token, "jeton-de-test");
    click(byText(".on-primary", "Se connecter"));
    await waitForSelector(".on-row", { text: "Stratégie de l'entreprise", message: "sections listées" });
    click(byText(".on-primary", "Importer"));
    return waitForSelector(".on-verdict", { timeout: 15000, message: "bilan de l'import" });
  };

  test("importe Semestre 1 avec la structure et la mise en forme", async () => {
    await booted();
    const verdict = await runImport();
    assertIncludes(verdict.textContent, "3 pages importées sur 3");
    assertIncludes(verdict.textContent, "Tout le texte est là");
    const db = mockDb();
    const byId = Object.fromEntries(db.pages.map((p) => [p.id, p]));
    const path = (p) => (p ? [...path(byId[p.parentId]), p.title] : []);
    const td = db.pages.find((p) => p.title === "TD 1");
    assertEqual(path(td).join(" › "), "Cours › Semestre 1 › Stratégie de l'entreprise › CM 1 › TD 1", "sous-page rangée sous sa page");
    const blocks = JSON.parse(db.pages.find((p) => p.title === "CM 1").content);
    assert(blocks.some((b) => b.type === "checkListItem"), "case à cocher OneNote");
    assert(blocks.some((b) => (b.content ?? []).some?.((c) => c.styles?.backgroundColor === "yellow")), "surlignage jaune");
    click(byText(".on-primary", "Voir mes cours"));
    await waitFor(() => !$(".on-dialog"), { message: "assistant fermé" });
  });

  test("un deuxième import met à jour sans doublon", async () => {
    const before = mockDb().pages.length;
    await runImport();
    assertEqual(mockDb().pages.length, before, "nombre de pages inchangé");
    click(byText(".on-primary", "Voir mes cours"));
  });

  noNewErrors();
});

scenario("Édition", { url: "/?demo" }, () => {
  const items = (type) => $$(`.scroll .bn-editor [data-content-type="${type}"]`);
  const inlineOf = (type, text) => items(type).map((el) => el.querySelector(".bn-inline-content")).find((el) => el?.textContent === text);
  async function caretIn(el, atEnd = true) {
    editorDom().focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(!atEnd);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    await sleep(80);
  }
  async function numberedList() {
    key("Enter");
    await sleep(60);
    await typeText("deux");
    key("Enter");
    await sleep(60);
    await typeText("trois");
    await sleep(100);
  }
  const numbers = () => items("numberedListItem").map((el) => `${el.getAttribute("data-index")}:${el.querySelector(".bn-inline-content")?.textContent}`);

  test("liste numérotée : Entrée au milieu garde la numérotation", async () => {
    await booted();
    // Page neuve : le scénario ne dépend pas de la page de démo ouverte.
    document.activeElement?.blur?.();
    // L'app s'ouvre sur l'accueil : ⌘N crée la page depuis n'importe quel écran.
    await sleep(300);
    key("n", { metaKey: true }, document.body);
    // ⌘N ouvre le sélecteur « Nouvelle page » : ↵ choisit « Notes ».
    const pickerPanel = await waitForSelector(".np-panel", { message: "sélecteur de nouvelle page" });
    key("Enter", {}, pickerPanel);
    await waitFor(() => $(".page-title")?.value === "" && $$(".scroll .bn-editor .bn-block-content").length === 1, { message: "page neuve ouverte" });
    editorDom().focus();
    await caretIn($(".scroll .bn-editor .bn-inline-content"));
    await typeText("1. un");
    await numberedList();
    await caretIn(inlineOf("numberedListItem", "deux"));
    key("Enter");
    await sleep(80);
    await typeText("insérée");
    await waitFor(() => numbers().join(",") === "1:un,2:deux,3:insérée,4:trois", { message: `numérotation ${numbers().join(",")}` });
  });

  test("photo au milieu d'une liste numérotée : sous la puce, la numérotation continue", async () => {
    await caretIn(inlineOf("numberedListItem", "deux"));
    window.amphiNative({ type: "insertImage", url: "amphi://asset/test-photo.jpg", pageId: null });
    await sleep(300);
    assertEqual(numbers().join(","), "1:un,2:deux,3:insérée,4:trois", "numérotation après la photo");
    const deux = items("numberedListItem").find((el) => el.textContent === "deux").closest(".bn-block");
    assert(deux.querySelector('.bn-block-group [data-content-type="image"]'), "la photo est rangée sous la puce « deux »");
  });

  test("coller une image dans une puce : sous la puce, la liste reste entière", async () => {
    await newBlock();
    await typeText("- point A");
    key("Enter");
    await sleep(60);
    await typeText("point B");
    await caretIn(inlineOf("bulletListItem", "point A"));
    const done = window.amphiPaste({ html: '<p><img src="amphi://asset/capture.png"></p>', images: 1, source: "images" });
    assert(done, "collage pris en charge par l'éditeur");
    await sleep(300);
    const a = items("bulletListItem").find((el) => el.textContent === "point A").closest(".bn-block");
    assert(a.querySelector('.bn-block-group [data-content-type="image"]'), "image sous « point A »");
    assertEqual(items("bulletListItem").map((el) => el.textContent).filter(Boolean).join(","), "point A,point B", "puces intactes");
  });

  test("coller une image sur une puce vide : elle va sous la puce précédente, on continue la liste", async () => {
    await caretIn(inlineOf("bulletListItem", "point B"));
    key("Enter");
    await sleep(80);
    window.amphiPaste({ html: '<p><img src="amphi://asset/capture2.png"></p>', images: 1, source: "images" });
    await sleep(300);
    const b = items("bulletListItem").find((el) => el.textContent === "point B").closest(".bn-block");
    assert(b.querySelector('.bn-block-group [data-content-type="image"]'), "image sous « point B »");
    const sel = window.getSelection();
    const host = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest("[data-content-type]");
    assertEqual(host?.getAttribute("data-content-type"), "bulletListItem", "curseur resté sur une puce");
  });

  test("curseur : position juste après du gras et en début de ligne", async () => {
    const { caretPoint } = await import("/src/SmoothCaret.tsx");
    await newBlock();
    await typeText("avant ");
    key("b", { metaKey: true });
    await typeText("gras");
    key("b", { metaKey: true });
    await typeText(" après");
    await sleep(100);
    const line = $$(".scroll .bn-editor .bn-inline-content").find((el) => el.textContent === "avant gras après");
    assert(line, "ligne tapée");
    const strong = line.querySelector("strong, b, [data-style-type='bold']") ?? line;
    // Juste après le gras : la position est entre deux nœuds (là où WebKit ne donne parfois aucun rectangle).
    const range = document.createRange();
    range.setStartAfter(strong);
    range.collapse(true);
    const point = caretPoint(range, line);
    const glyph = document.createRange();
    const text = [...strong.childNodes].find((n) => n.nodeType === 3) ?? strong.firstChild;
    glyph.setStart(text, text.data.length - 1);
    glyph.setEnd(text, text.data.length);
    const expected = glyph.getBoundingClientRect().right;
    assert(point, "position trouvée");
    assert(Math.abs(point.x - expected) < 3, `x=${point.x} attendu ≈ ${expected}`);
    assert(point.x > line.getBoundingClientRect().left + 20, "pas renvoyé au début de la ligne");
    // Début de ligne.
    const start = document.createRange();
    start.selectNodeContents(line);
    start.collapse(true);
    const p0 = caretPoint(start, line);
    assert(p0 && Math.abs(p0.x - line.getBoundingClientRect().left) < 4, `début de ligne x=${p0?.x}`);
  });

  test("frappe : chaque touche est traitée en moins de 16 ms (une image d'écran)", async () => {
    if (!$(".page-title")) await openSidebarPage("Stratégie — séance 4");
    await newBlock();
    const times = [];
    for (const ch of "Le besoin en fonds de roulement finance le cycle d'exploitation") {
      const t = performance.now();
      document.execCommand("insertText", false, ch);
      times.push(performance.now() - t);
      await sleep(12);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    const worst = times[Math.floor(times.length * 0.95)];
    window.__typing = { median, worst };
    assert(median < 8 && worst < 16, `médiane ${median.toFixed(1)} ms, 95e centile ${worst.toFixed(1)} ms`);
  });

  noNewErrors();
});

scenario("Mise en page", { url: "/?demo" }, () => {
  const PITCH = 297 * (96 / 25.4) + 28;
  const MARGIN = 20 * (96 / 25.4);

  test("la vue « Mise en page » affiche des feuilles A4", async () => {
    await booted();
    // L'app s'ouvre sur l'accueil : on ouvre d'abord la page de démo.
    await openSidebarPage("Stratégie — séance 4");
    const button = await waitForSelector('[title^="Mise en page"]', { message: "bouton Mise en page" });
    click(button);
    const page = await waitForSelector(".page.sheet-mode", { message: "page en feuilles" });
    await waitForSelector(".sheet", { message: "au moins une feuille" });
    const width = page.getBoundingClientRect().width / (parseFloat(getComputedStyle(page).zoom) || 1);
    assert(Math.abs(width - 793.7) < 2, `largeur A4 : ${width}`);
    assertEqual(localStorage.getItem("amphi-sheet"), "1", "choix retenu");
  });

  test("un saut de page envoie la suite en haut de la feuille suivante", async () => {
    await caretAtEnd();
    key("Enter");
    await sleep(80);
    await typeText("/saut");
    await waitForSelector(".bn-suggestion-menu-item", { text: "Saut de page", message: "« Saut de page » dans le menu /" });
    key("Enter");
    await sleep(150);
    await typeText("Suite sur une nouvelle feuille");
    window.dispatchEvent(new Event("resize"));
    const page = $(".page.sheet-mode");
    await waitFor(() => $$(".bn-inline-content", page).find((el) => el.textContent === "Suite sur une nouvelle feuille"), { message: "texte après le saut" });
    let seen = "";
    await waitFor(() => {
      // L'éditeur redessine la ligne : on la recherche à chaque mesure.
      const line = $$(".bn-inline-content", page).find((el) => el.textContent === "Suite sur une nouvelle feuille");
      if (!line) return false;
      const ratio = page.getBoundingClientRect().width / 793.7;
      const top = (line.getBoundingClientRect().top - page.getBoundingClientRect().top) / ratio;
      const offset = top % PITCH;
      seen = `haut=${top.toFixed(0)} dans la feuille=${offset.toFixed(0)} feuilles=${$$(".sheet").length} règles=${($("style[data-sheet]")?.textContent ?? "").split("\n").filter(Boolean).length} sauts=${$$("[data-page-break]").length}`;
      return top > PITCH && offset >= MARGIN - 2 && offset < MARGIN + 60;
    }, { timeout: 4000, message: () => `le texte commence en haut d'une nouvelle feuille (${seen})` });
    assert($$(".sheet").length >= 2, "au moins deux feuilles");
  });

  test("le saut de page passe dans l'export (PDF et Word)", async () => {
    const { buildPrintHTML } = await import("/src/exportDoc.ts");
    const title = $(".page-title").value;
    const blocks = await waitFor(() => {
      const page = mockDb().pages.find((p) => p.title === title);
      const list = page ? JSON.parse(page.content || "[]") : [];
      return list.some((b) => b.type === "pageBreak") && list;
    }, { message: "bloc « pageBreak » enregistré" });
    const html = await buildPrintHTML([{ title, icon: "", blocks, depth: 0 }]);
    assertIncludes(html, "forced-break");
    click(await waitForSelector('[title^="Document"]'));
    await waitFor(() => !$(".page.sheet-mode"), { message: "retour à la vue document" });
  });

  noNewErrors();
});

scenario("Nouvelle page", { url: "/?demo" }, () => {
  test("le sélecteur crée un tableau blanc (Excalidraw) et le garde", async () => {
    await booted();
    await sleep(300);
    key("n", { metaKey: true }, document.body);
    const panel = await waitForSelector(".np-panel", { message: "sélecteur" });
    assertEqual($$(".np-card").map((c) => c.querySelector(".np-title").textContent), ["Notes", "Tableau blanc", "Feuilles A4", "Dossier"], "les quatre types");
    key("2", {}, panel);
    await waitForSelector(".board .excalidraw", { timeout: 15000, message: "Excalidraw chargé" });
    await waitFor(() => $(".tree-row.active .board-glyph"), { message: "icône de tableau dans la barre latérale" });
    assert(!$(".np-panel"), "le sélecteur se ferme");
  });

  test("un modèle crée une page déjà structurée", async () => {
    key("n", { metaKey: true }, document.body);
    const panel = await waitForSelector(".np-panel", { message: "sélecteur" });
    key("5", {}, panel); // Cours magistral
    await waitFor(() => /^CM \d\d\/\d\d$/.test($(".page-title")?.value ?? ""), { message: "page « CM jj/mm » ouverte" });
    await waitFor(() => $$(".scroll .bn-editor h2").length >= 4, { message: "les titres du modèle" });
    assertEqual($$(".scroll .bn-editor h2")[0].textContent, "Plan du cours", "premier titre");
  });

  test("Échap ferme le sélecteur sans rien créer", async () => {
    const before = $$(".tree-row").length;
    key("n", { metaKey: true }, document.body);
    const panel = await waitForSelector(".np-panel", { message: "sélecteur" });
    key("Escape", {}, panel);
    await waitFor(() => !$(".np-panel"), { message: "sélecteur fermé" });
    assertEqual($$(".tree-row").length, before, "aucune page créée");
  });
});

scenario("Écran divisé", { url: "/?demo" }, () => {
  test("un PDF du cours s'ouvre à côté, et un passage cité renvoie à sa page", async () => {
    await booted();
    await openSidebarPage("Stratégie — séance 4");
    click(await waitForSelector(".split-button", { message: "bouton « Ouvrir à côté »" }));
    const panel = await waitForSelector(".sp-panel", { message: "sélecteur « Ouvrir à côté »" });
    await waitFor(() => $$(".sp-row").length > 0, { message: "documents proposés" });
    assertEqual($(".sp-panel .np-label").textContent, "Documents de ce cours", "les documents du cours d'abord");
    assert($(".sp-row .np-title").textContent.endsWith(".pdf"), "un PDF en premier");
    key("Enter", {}, panel);
    const cite = await waitForSelector(".side-pane .cite", { message: "PDF à côté, avec « Citer dans mes notes »" });
    window.__pdfPage = 7;
    window.__pdfSelection = "La chaîne de valeur décompose l'entreprise en activités.";
    click(cite);
    const quote = await waitFor(() => $$(".scroll .bn-editor [data-content-type=quote]").find((q) => q.textContent.includes("chaîne de valeur")), { message: "passage cité dans la note" });
    assertEqual(quote.querySelector(".file-ref-page")?.textContent, "p. 7", "lien vers la page du PDF");
    // Le titre ne garde pas une hauteur démesurée quand la page rétrécit.
    assert($(".content > .scroll .page-title").getBoundingClientRect().height < 200, "titre à sa taille en écran divisé");
  });
});

scenario("Modules", { url: "/?demo" }, () => {
  test("pasteClean : HTML de Word et Google Docs nettoyé", async () => {
    const { cleanPastedHTML, textToBlocks } = await import("/src/pasteClean.ts");
    const word = `<html><head><style>p{}</style></head><body><!--[if gte mso 9]><xml></xml><![endif]-->
      <p class="MsoTitle">Stratégie</p>
      <p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·</span>Rivalité</p>
      <p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·</span>Substituts</p>
      <p style="color:red"><span style="font-weight:bold">BFR</span> : besoin</p></body></html>`;
    const out = cleanPastedHTML(word);
    assertIncludes(out, "<h1>Stratégie</h1>", "titre Word");
    assert(/<ul><li>Rivalité<\/li><li>Substituts<\/li><\/ul>/.test(out), `liste Word reconstruite : ${out}`);
    assertIncludes(out, "<b>BFR</b>", "gras en CSS → <b>");
    assert(!/style=|class=|mso|<!--/.test(out), `attributs Office retirés : ${out}`);
    const gdocs = cleanPastedHTML(`<b style="font-weight:normal;" id="docs-internal-guid-1"><p><span style="font-style:italic">Note</span></p></b>`);
    assertEqual(gdocs, "<p><span><i>Note</i></span></p>", "enveloppe Google Docs retirée");

    const blocks = textToBlocks("Introduction au cours\nsuite de la phrase.\n\n• Premier point\n• Second point\nqui continue\n1. Étape\n1. Étape");
    assertEqual(blocks.map((b) => b.type), ["paragraph", "bulletListItem", "bulletListItem", "numberedListItem"]);
    assertEqual(blocks[0].content, "Introduction au cours suite de la phrase.", "ligne coupée recollée");
    assertEqual(blocks[2].content, "Second point qui continue", "puce sur deux lignes");
  });

  test("richMarkdown : blocs ```chart, ```mermaid, ```math et encadrés", async () => {
    const { enrichBlocks } = await import("/src/richMarkdown.ts");
    const code = (language, text) => ({ type: "codeBlock", props: { language }, content: [{ type: "text", text, styles: {} }] });
    const out = enrichBlocks([
      code("mermaid", "flowchart LR\n  A-->B"),
      code("math", " E = mc^2 "),
      code("chart", '{"kind":"line","title":"CA","data":"A;1"}'),
      code("chart", "pas du json"),
      code("python", "print(1)"),
      {
        type: "quote",
        content: [
          { type: "text", text: "[!definition] ", styles: {} },
          { type: "text", text: "BFR", styles: { bold: true } },
          { type: "text", text: " : besoin", styles: {} },
        ],
        children: [{ type: "bulletListItem", content: [], children: [code("latex", "x")] }],
      },
    ]);
    assertEqual(out[0], { type: "diagram", props: { code: "flowchart LR\n  A-->B" } });
    assertEqual(out[1], { type: "math", props: { latex: "E = mc^2" } });
    assertEqual(out[2].props, { kind: "line", title: "CA", unit: "", data: "A;1" });
    assertEqual(out[3].type, "codeBlock", "JSON invalide : bloc de code conservé");
    assertEqual(out[4].type, "codeBlock", "code ordinaire conservé");
    assertEqual(out[5].type, "callout");
    assertEqual(out[5].props, { icon: "📖", tone: "purple" });
    assertEqual(out[5].content.map((c) => c.text), ["BFR", " : besoin"], "marqueur [!definition] retiré");
    assertEqual(out[5].children[0].children[0].type, "math", "enfants enrichis aussi");
  });

  test("prediction : complète le mot et propose le suivant", async () => {
    const { CourseModel } = await import("/src/prediction.ts");
    assertEqual(new CourseModel("trop court").suggest("trop "), null, "pas de suggestion sans assez de texte");
    const text = Array.from({ length: 6 }, () => "La stratégie concurrentielle repose sur l'avantage concurrentiel. Le besoin en fonds de roulement finance l'exploitation.").join(" ");
    const model = new CourseModel(text);
    assert(model.size >= 30, "modèle entraîné");
    assertEqual(model.suggest("La stratégie concurr"), "entielle", "complétion du mot en cours");
    assertEqual(model.suggest("Le besoin en fonds de "), "roulement", "mot suivant");
    assertEqual(model.suggest("Zèbre"), null, "aucun mot du cours ne commence ainsi");
    assertEqual(model.suggest("La stratégie "), "concurrentielle", "mot suivant d'après les deux précédents");
    assertEqual(model.suggest("Le besoin en fonds de ro"), null, "moins de 3 lettres : rien");
    assertEqual(model.suggest("Conc"), "urrentielle", "majuscule tapée conservée");
  });

  test("Échéances : repérées dans les notes, sans confondre avec le vocabulaire du cours ni les dates historiques", async () => {
    const { detectDeadlines, detectExamPoints } = await import("/src/deadlines.ts");
    const today = new Date(2026, 9, 10);
    const plain = [
      "Pour le partiel un truc du genre QCM.",
      "Contrôle le 12/11 sur les chapitres 1 à 3.",
      "Dossier à rendre pour le 3 novembre.",
      "Objectif examen (Janvier) : 10 points de cours + 10 points de cas pratique.",
      "Le contrôle au fond vérifie la viabilité de l'entreprise.",
      "Règle stricte d'examen : jamais de plan de cession global en sauvegarde.",
      "Jugement rendu en audience publique.",
      "La loi du 26 juillet 2005 a créé la sauvegarde.",
      "Porter (1980) distingue cinq forces.",
      "Sociétés d'économie mixte : capital public partiel.",
      "T – Temporellement défini : assorti d'une échéance (deadline) ferme.",
      "À l'examen, ne jamais confondre l'AJ et le MJ.",
    ].join("\n");
    const found = detectDeadlines([{ id: "p", parentId: null, title: "Cours 3 28/09", plain }], today);
    assertEqual(
      found.map((d) => `${d.label}:${d.date ?? d.hint ?? "à dater"}`),
      ["Rendu:2026-11-03", "Contrôle:2026-11-12", "Partiel:à dater", "Examen:janvier"],
      "seules les vraies échéances, avec leur date ou un indice",
    );
    const inFolder = detectDeadlines(
      [
        { id: "f", parentId: null, title: "À rendre", plain: "" },
        { id: "g", parentId: "f", title: "Travaux de groupe", plain: "Analyse du cas Airbnb" },
      ],
      today,
    );
    assertEqual(inFolder.map((d) => `${d.label}:${d.sentence}`), ["Rendu:Travaux de groupe"], "une page rangée dans « À rendre » est un rendu");
    assertEqual(detectExamPoints([{ id: "p", parentId: null, title: "x", plain }]).length, 2, "points signalés pour l'examen");
  });

  test("Auteurs : repérés pendant la prise de notes, sans prendre un prénom ou une entreprise pour un auteur", async () => {
    const { findAuthors } = await import("/src/authors.ts");
    const names = (t) => findAuthors(t).map((h) => h.name);
    assertEqual(names("Selon Mintzberg (1987), la stratégie émerge."), ["Mintzberg"], "année entre parenthèses");
    assertEqual(names("Cyert et March (1963) parlent de coalitions."), ["Cyert et March"], "paire d'auteurs");
    assertEqual(names("Le modèle de Porter (Porter, 1980)."), ["Porter", "Porter"], "contexte et citation");
    assertEqual(names("Herbert Simon (1947) et la rationalité limitée."), ["Herbert Simon"], "prénom et nom");
    assertEqual(names("Airbnb (2008) a disrupté l'hôtellerie."), [], "une entreprise n'est pas un auteur");
    assertEqual(names("Simon m'a prêté ses notes. Rendez-vous chez Paul."), [], "un prénom seul n'est pas un auteur");
    assertEqual(names("Article L. 631-1 du Code de commerce (2005)."), [], "un texte de loi n'est pas un auteur");
  });

  test("IA sur une sélection : une question reçoit une explication, pas une modification", async () => {
    const { isQuestion } = await import("/src/ai.ts");
    const questions = [
      "Explique-moi ce schéma",
      "c'est quoi la cessation des paiements ?",
      "Pourquoi le CAC déclenche une alerte",
      "Que veut dire LCAG ?",
      "Donne-moi un exemple concret",
      "Quelle est la différence entre sauvegarde et redressement ?",
      "je comprends pas ce passage",
    ];
    const edits = ["Fais-en un tableau", "Reformule en plus court", "peux-tu reformuler ?", "Mets ça en tableau ?", "Version plus courte", "Comment reformuler ça ?", "Corrige les fautes"];
    for (const q of questions) assert(isQuestion(q), `question : « ${q} »`);
    for (const e of edits) assert(!isQuestion(e), `modification : « ${e} »`);
  });

  test("agentEdits : un agent modifie une page, puis on annule", async () => {
    const { call } = await import("/src/bridge.ts");
    const E = await import("/src/agentEdits.ts");
    const text = (t) => [{ type: "text", text: t, styles: {} }];
    const content = [
      { id: "aaaaaaaa-0000-4000-8000-000000000001", type: "paragraph", props: {}, content: text("Avant"), children: [] },
      { id: "bbbbbbbb-0000-4000-8000-000000000002", type: "codeBlock", props: { language: "text" }, content: text("A --> ?? B"), children: [] },
    ];
    const page = await call("createPage", { parentId: null, title: "Test agent", icon: "", content: JSON.stringify(content) });
    const pages = await call("listPages");
    const src = await E.anchoredSource(pages.find((p) => p.id === page.id));
    const pk = page.id.replace(/-/g, "").slice(0, 8);
    assert(src.text.includes(`⟦${pk}:bbbbbb⟧\n\`\`\`text`), "repère devant le schéma");
    assert(E.wantsEdit("Tu peux remplacer directement dans les fichiers concernés ?"), "demande de modification reconnue");
    assert(!E.wantsEdit("Explique-moi la cessation des paiements"), "simple question non concernée");
    const { summary, edits } = E.parseEdits(
      `- Schéma refait.\n<<<EDIT page=${pk} bloc=bbbbbb action=replace>>>\n\`\`\`text\nA\n│\n▼\nB\n\`\`\`\n<<<FIN EDIT>>>\n<<<EDIT page=${pk} bloc=zzzzzz action=delete>>>\n<<<FIN EDIT>>>`,
    );
    assertEqual([summary, edits.length], ["- Schéma refait.", 2], "résumé et modifications séparés");
    const edited = await E.applyEdits(edits, pages);
    assertEqual([edited[0].applied, edited[0].missed], [1, 1], "bloc inconnu compté comme manqué");
    const after = JSON.parse((await call("getPage", { id: page.id })).content);
    assertEqual([after.length, after[0].id, after[1].type, after[1].props.language], [2, content[0].id, "codeBlock", "text"], "seul le schéma change");
    await E.undoEdits(edited);
    const back = JSON.parse((await call("getPage", { id: page.id })).content);
    assertEqual(back[1].content[0].text, "A --> ?? B", "annulation : la page revient à l'identique");
  });

  test("agentsCore : budget des sources partagé équitablement", async () => {
    const { allot, fitSources, shrink, BUDGET } = await import("/src/agentsCore.tsx");
    assertEqual(allot([10, 100, 1000], 300), [10, 100, 190], "petites sources entières, la grande prend le reste");
    assertEqual(allot([500, 500], 300), [150, 150], "partage égal");
    const small = [{ title: "A", text: "court" }];
    const fit = fitSources(small);
    assertEqual([fit.truncated, fit.total, fit.sources[0].text], [false, 5, "court"], "sous le budget : rien ne change");
    const big = [
      { title: "Petit", text: "x".repeat(1000) },
      { title: "Gros", text: "Une phrase. ".repeat(20000) },
      { title: "Moyen", text: "y".repeat(BUDGET / 2) },
    ];
    const cut = fitSources(big);
    assert(cut.truncated, "sources raccourcies");
    assertEqual(cut.sources[0].text.length, 1000, "la petite source passe entière");
    assertIncludes(cut.sources[1].text, "[… tronqué", "mention de la coupe");
    const sent = cut.sources.reduce((n, s) => n + s.text.replace(/\n\n\[… tronqué[^\]]*\]$/, "").length, 0);
    assert(sent <= BUDGET, `budget respecté (${sent} > ${BUDGET})`);
    const shrunk = shrink("Une phrase. ".repeat(20), 100);
    assertEqual(shrunk.split("\n\n")[0], "Une phrase. ".repeat(8).trim(), "coupe en fin de phrase");
  });

  noNewErrors();
});

// Édition des blocs : clavier, menus « / » et « @ », collage, souris. Une page préparée par test.
const blocsPages = (() => {
  const text = (value) => (value ? [{ type: "text", text: value, styles: {} }] : []);
  const block = (type, value = "", props = {}, children = []) => ({ type, props, content: text(value), children });
  const line = (value = "") => block("paragraph", value);
  const table = { type: "table", content: { type: "tableContent", rows: [{ cells: [text("a"), text("b")] }, { cells: [text("c"), text("d")] }] } };
  const image = { type: "image", props: { url: "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>') } };
  const pages = {
    "Code inconnu": [block("codeBlock", "x = 1", { language: "matlab" }), line("fin")],
    Séparateur: [line("avant"), line(), line("fin")],
    "Menu tableau": [table, line("fin")],
    "Menu enfants": [line("avant"), block("paragraph", "", {}, [line("enfant")]), line("fin")],
    "Menu numéros": [block("numberedListItem", "un"), block("numberedListItem", "deux "), block("numberedListItem", "trois")],
    "Milieu de mot": [line("vide"), line()],
    Accents: [line()],
    Phrase: [line()],
    Tabulation: [block("codeBlock", "a = 1\nb = 2", { language: "python" }), line("fin")],
    "Hors page": [line("premier")],
    "Tout image": [image, line("un"), image],
    "Tout mêlé": [block("callout", "note"), { type: "chart" }, table, block("codeBlock", "x", { language: "r" }), line("fin")],
    "Collé phrase": [line("avant"), line("fin")],
    "Collé case": [table, line("fin")],
    "Collé encadré": [block("callout"), line("fin")],
    "Collé image": [line("avant")],
    "Collé Word": [line()],
    "Clic droit": [line("un"), { type: "chart" }, line("deux")],
    Poignée: [line("un"), line("deux"), line("trois")],
    Légende: [line("un"), image, line("deux")],
    "Bas de page": [...Array.from({ length: 14 }, (_, i) => line(`ligne ${i}`)), line("fin")],
  };
  const now = Date.now() / 1000;
  return {
    state: JSON.stringify({ currentId: "b0", expanded: [], sidebar: true }),
    files: [],
    pages: Object.entries(pages).map(([title, blocks], i) => ({
      id: `b${i}`,
      parentId: null,
      title,
      icon: "",
      content: JSON.stringify(blocks.map((b, k) => ({ id: `b${i}-${k}`, ...b }))),
      plain: "",
      sort: i,
      updatedAt: now,
    })),
  };
})();

scenario("Blocs", { url: "/?demo", local: { [MOCK_KEY]: JSON.stringify(blocsPages) } }, () => {
  const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  const tiptap = () => editorDom().editor;
  /** La page en texte : un bloc par élément, les enfants entre accolades. */
  const shape = (node = tiptap().getJSON().content[0]) =>
    (node.content ?? [])
      .map((container) => {
        const [content, group] = container.content;
        const read = (n) => (n.type === "text" ? n.text : n.type === "tableRow" ? `${(n.content ?? []).map(read).join("|")}/` : (n.content ?? []).map(read).join(""));
        const name = { paragraph: "", codeBlock: "code:", bulletListItem: "-", numberedListItem: "1." }[content.type] ?? `${content.type}:`;
        return `${name}${read(content)}${group ? `{${shape(group)}}` : ""}`;
      })
      .join(" ; ");
  const looks = (expected, message = "") => waitFor(() => shape() === expected, { timeout: 2000, message: () => `${message} attendu « ${expected} », obtenu « ${shape()} »` });
  /** Ouvre une page, curseur à la fin du bloc qui contient exactement ce texte. */
  const open = async (title, at) => {
    await booted();
    await openSidebarPage(title);
    await waitFor(() => editorDom()?.editor, { message: "éditeur prêt" });
    if (at !== undefined) await caret(at);
  };
  const caret = async (at, to) => {
    let pos = null;
    tiptap().state.doc.descendants((node, before) => {
      if (pos === null && node.isTextblock && node.textContent === at) pos = before + 1 + node.content.size;
    });
    assert(pos !== null, `bloc « ${at} » introuvable`);
    tiptap().commands.focus();
    tiptap().commands.setTextSelection(to === undefined ? pos : { from: pos - at.length + to[0], to: pos - at.length + to[1] });
    await sleep(80);
  };
  const press = async (name, mods) => {
    key(name, mods);
    await sleep(80);
  };
  const menuItems = () => $$(".bn-suggestion-menu-item").filter((el) => el.id.startsWith("bn-suggestion-menu-item-"));
  const pick = async (query) => {
    await typeText(`/${query}`);
    await waitFor(() => menuItems().length, { message: `menu « /${query} »` });
    await press("Enter");
  };
  const inPage = () => editorDom().contains(document.activeElement);
  const paste = async (html, images = 0) => {
    assert(window.amphiPaste({ html, images, source: "html" }), "collage pris en charge par l'éditeur");
    await sleep(150);
  };

  test("code dans un langage inconnu : la page s'ouvre et se modifie", async () => {
    await open("Code inconnu", "x = 1");
    await typeText("0");
    await looks("code:x = 10 ; fin");
    await caret("fin");
    await press("Enter");
    await typeText("``` y");
    await looks("code:x = 10 ; fin ; code:y", "« ``` » sans langage :");
  });

  test("« --- » : on écrit sous le séparateur, et ⌘Z marche", async () => {
    await open("Séparateur", "");
    await typeText("---");
    await looks("avant ; divider: ;  ; fin");
    await typeText("suite");
    await looks("avant ; divider: ; suite ; fin");
    for (let i = 0; i < 4 && shape() !== "avant ;  ; fin"; i++) await press("z", mod);
    await looks("avant ;  ; fin", "annulé :");
  });

  test("menu « / » : un tableau, des blocs rangés et une numérotation restent entiers", async () => {
    await open("Menu tableau", "a");
    await typeText(" ");
    await pick("saut");
    await typeText("suite");
    await looks("table:a |b/c|d/ ; pageBreak: ; suite ; fin");
    await open("Menu enfants", "");
    await pick("graph");
    await typeText("suite");
    await looks("avant ; chart:{enfant} ; suite ; fin");
    await open("Menu numéros", "deux ");
    await pick("graph");
    const last = $$(".scroll .bn-editor [data-content-type='numberedListItem']").pop();
    assertEqual(last.getAttribute("data-index"), "3", "numéro de « trois »");
  });

  test("« / » et « @ » au milieu d'un mot n'ouvrent pas de menu", async () => {
    await open("Milieu de mot", "");
    for (const value of ["le 12/05", "et/ou", "https://exemple.fr/cours", "prof@ecole.fr"]) {
      await typeText(value);
      assertEqual($$(".bn-suggestion-menu").length, 0, `menu après « ${value} »`);
      await press("Enter");
    }
    await looks("vide ; le 12/05 ; et/ou ; https://exemple.fr/cours ; prof@ecole.fr ; ");
  });

  test("menus : accents, aucun résultat, phrase après « @ »", async () => {
    await open("Accents", "");
    await typeText("/équation");
    await waitFor(() => menuItems().length, { message: "« /équation » trouve la formule" });
    await press("Escape");
    assert(inPage(), "Échap garde le curseur dans la page");
    await press("Enter");
    await typeText("/zzzz");
    await sleep(100);
    await press("Enter");
    await typeText("suite");
    await looks("/équation ; /zzzz ; suite");
    await open("Phrase", "");
    await typeText("@demain on voit le chapitre trois ensemble");
    await sleep(100);
    await press("Enter");
    await typeText("suite");
    await looks("@demain on voit le chapitre trois ensemble ; suite");
  });

  test("menu « / » en bas de l'écran : ouvert au-dessus, pas tassé", async () => {
    // Page courte : environ 200 px sous la dernière ligne, assez pour deux entrées, bien plus de place au-dessus.
    await open("Bas de page", "fin");
    await typeText(" /");
    const menu = await waitForSelector(".bn-suggestion-menu");
    await waitFor(() => menuItems().length, { message: "entrées du menu" });
    await sleep(300);
    const box = menu.getBoundingClientRect();
    assert(box.height > 250, `menu de ${box.top} à ${box.bottom}`);
    await press("Escape");
  });

  test("⇥ : décale le code sélectionné, et ne sort jamais de la page", async () => {
    await open("Tabulation", "fin");
    await caret("a = 1\nb = 2", [0, 11]);
    await press("Tab");
    await looks("code:  a = 1\n  b = 2 ; fin");
    await press("Tab", { shiftKey: true });
    await looks("code:a = 1\nb = 2 ; fin");
    await open("Hors page", "premier");
    assert(key("Tab").defaultPrevented, "⇥ gardé par l'éditeur");
    assert(key("Tab", { shiftKey: true }).defaultPrevented, "⇧⇥ gardé par l'éditeur");
  });

  test("⌘A prend toute la page, images et graphiques compris", async () => {
    for (const title of ["Tout image", "Tout mêlé"]) {
      await open(title, title === "Tout image" ? "un" : "fin");
      const before = shape();
      await press("a", mod);
      await press("Backspace");
      assert(!/image|chart|table|code/.test(shape()), `${title} : reste « ${shape()} »`);
      await press("z", mod);
      await looks(before, "annulé :");
    }
  });

  test("collage enrichi : dans la phrase, la case ou l'encadré, à la place de la sélection", async () => {
    await open("Collé phrase", "avant");
    await caret("avant", [1, 4]);
    await paste("<p>un <b>mot</b></p>");
    await looks("aun mott ; fin");
    await open("Collé case", "a");
    await paste("<p>un mot</p>");
    await looks("table:aun mot|b/c|d/ ; fin");
    await open("Collé encadré", "");
    await paste("<p>Un</p><p>Deux</p>");
    await looks("callout:Un ; Deux ; fin");
  });

  test("collage : on écrit sous l'image, et les citations de Word restent", async () => {
    await open("Collé image", "avant");
    await paste('<p><img src="amphi://asset/capture.png"></p>', 1);
    await typeText("suite");
    await looks("avant ; image: ; suite");
    await open("Collé Word", "");
    await paste('<p class="MsoNormal">Selon <w:Sdt Citation="t"><span>(Porter, 1985)</span></w:Sdt>, la valeur.</p>');
    await looks("Selon (Porter, 1985), la valeur.");
  });

  test("clic droit sur un graphique : menu, suppression, et la frappe continue", async () => {
    await open("Clic droit", "un");
    const chart = await waitForSelector(".scroll .chart-block");
    chart.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 300 }));
    click(await waitForSelector(".context-menu .menu-item", { text: "Supprimer" }));
    await looks("un ; deux");
    await waitFor(inPage, { message: "curseur revenu dans la page" });
    await press("z", mod);
    await looks("un ; chart: ; deux", "annulé :");
  });

  test("poignée › Supprimer : le curseur revient dans la page, ⌘Z marche", async () => {
    await open("Poignée", "trois");
    const line = $$(".scroll .bn-editor .bn-inline-content").find((el) => el.textContent === "un");
    const r = line.getBoundingClientRect();
    line.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: r.left + 5, clientY: r.top + 5 }));
    await waitForSelector(".bn-side-menu button");
    click($$(".bn-side-menu button").pop());
    click(await waitForSelector(".bn-menu-item", { text: "Supprimer" }));
    await looks("deux ; trois");
    await waitFor(inPage, { message: "curseur revenu dans la page" });
    await press("z", mod);
    await looks("un ; deux ; trois", "annulé :");
  });

  test("légende d'une image : elle s'écrit en entier", async () => {
    await open("Légende", "un");
    let at = null;
    tiptap().state.doc.descendants((node, before) => {
      if (node.type.name === "image") at = before;
    });
    tiptap().commands.setNodeSelection(at);
    click(await waitForSelector(".bn-toolbar button[aria-label*='légende']"));
    const field = () => $("input[name='file-caption']");
    await waitFor(field, { message: "champ de la légende" });
    for (const value of ["m", "ma", "ma légende"]) {
      fill(field(), value);
      await sleep(80);
      assert(field(), `champ encore ouvert après « ${value} »`);
    }
    await waitFor(() => $(".bn-file-caption")?.textContent === "ma légende", { message: "légende affichée" });
  });

  noNewErrors();
});

runAll();
