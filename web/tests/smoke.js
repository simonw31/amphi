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

/** Attend que l'app ait démarré (barre latérale ou accueil du premier lancement) et que l'écran de lancement soit
 *  parti : sous WebKitGTK, les raccourcis clavier ne sont pas encore écoutés avant. */
const booted = () =>
  waitFor(() => $(".sidebar .tree, .ob") && !document.documentElement.classList.contains("booting"), { timeout: 10000, message: "démarrage de l'app" });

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
      // Page encore en plein chargement (tout premier scénario) : la recharger trop tôt fait échouer des imports
      // sous WebKitGTK (« Importing a module script failed », code non coloré).
      await booted().catch(() => undefined);
      await sleep(500);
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
    // Les pages s'affichent tout de suite, les documents un instant après, au-dessus.
    await waitFor(() => $(".sp-panel .np-label")?.textContent === "Documents de ce cours", { message: "les documents du cours d'abord" });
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

// ---------------------------------------------------------------------------
// L'interface autour de l'éditeur : navigation, focus, palette, tâches, dates

const interfaceDb = () => {
  const now = Date.now() / 1000;
  const page = (id, title, parentId, sort, more = {}) => ({
    id,
    parentId,
    title,
    icon: "",
    content: JSON.stringify([{ id: `${id}-1`, type: "paragraph", props: {}, content: [{ type: "text", text: `Texte de ${title}`, styles: {} }], children: [] }]),
    plain: `Texte de ${title}`,
    sort,
    updatedAt: now - sort,
    view: "doc",
    ...more,
  });
  const card = (n) => ({ id: `k${n}`, pageId: "a", front: `Question ${n}`, back: `Réponse ${n}`, due: now - 10, interval: 0, ease: 2.5, reps: 0, lapses: 0 });
  return {
    state: JSON.stringify({ currentId: "a", expanded: ["f"], sidebar: true }),
    prefs: {},
    pages: [
      page("a", "Alpha", null, 1),
      page("b", "Bravo", null, 2),
      page("f", "Dossier", null, 3, { view: "folder", content: "", plain: "" }),
      page("c", "Charlie", "f", 1),
      page("z", "Zoé", "f", 2),
    ],
    files: [{ id: "x1", pageId: "f", name: "cours.pdf", ext: "pdf", size: 10, createdAt: now }],
    cards: [card(1), card(2), card(3)],
  };
};

scenario("Interface", { url: "/?demo", local: { [MOCK_KEY]: JSON.stringify(interfaceDb()) } }, () => {
  const command = (name) => window.amphiNative({ type: "command", name });
  const saved = (id) => mockDb().pages.find((p) => p.id === id);
  const inEditor = () => document.activeElement?.closest(".scroll .bn-editor");

  test("aller sur Tâches puis revenir garde ce qui vient d'être tapé", async () => {
    await booted();
    await openSidebarPage("Alpha");
    await caretAtEnd();
    await typeText(" AJOUT");
    command("tasks");
    await waitForSelector(".tk-new-input");
    await openSidebarPage("Alpha");
    assertIncludes(editorDom().textContent, "Texte de Alpha AJOUT", "au retour");
    await caretAtEnd();
    await typeText("!");
    await waitFor(() => saved("a").content.includes("AJOUT!"), { message: "texte complet enregistré" });
  });

  test("Échap rend le curseur à la note (palette, recherche, réglages, nouvelle page)", async () => {
    for (const [name, sel] of [["palette", ".palette"], ["quickSearch", ".quick-search"], ["settings", ".sx-dialog.st"], ["newPage", ".np-panel"]]) {
      await caretAtEnd();
      command(name);
      const target = await waitForSelector(sel);
      await waitFor(() => target.contains(document.activeElement), { message: `${name} reçoit le clavier` });
      key("Escape");
      await waitFor(() => !$(sel) && inEditor(), { message: `curseur rendu après ${name}` });
    }
  });

  test("renommer une page ouverte : l'ancien titre ne revient pas à la frappe suivante", async () => {
    const row = await waitForSelector(".tree-row", { text: "Alpha" });
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }));
    click(await waitForSelector(".menu-item", { text: "Renommer" }));
    const input = await waitForSelector(".overlay input");
    fill(input, "Omega");
    click(await waitForSelector(".overlay button", { text: "Renommer" }));
    await waitFor(() => $(".page-title").value === "Omega", { message: "titre dans l'éditeur" });
    await waitFor(() => saved("a").title === "Omega", { message: "titre enregistré sans rien taper" });
    await caretAtEnd();
    await typeText("?");
    await waitFor(() => saved("a").content.includes("AJOUT!?"), { message: "frappe enregistrée" });
    assertEqual(saved("a").title, "Omega", "titre gardé");
  });

  test("la même page ne reste jamais ouverte des deux côtés", async () => {
    const row = await waitForSelector(".tree-row", { text: "Bravo" });
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true }));
    await waitForSelector(".side-pane .bn-editor");
    await openSidebarPage("Bravo");
    await waitFor(() => !$(".side-pane"), { message: "volet refermé" });
  });

  test("palette : ↵ tapé avant la fin de la recherche ouvre la note trouvée", async () => {
    const before = mockDb().pages.length;
    command("palette");
    const input = await waitForSelector(".palette input");
    fill(input, "texte de char");
    await sleep(10);
    key("Enter", {}, input);
    await waitFor(() => $(".page-title")?.value === "Charlie", { message: "Charlie ouverte" });
    assertEqual(mockDb().pages.length, before, "aucune page créée");
  });

  test("palette : ↵ d'une saisie composée ne valide rien, la recherche ignore les accents", async () => {
    command("palette");
    const input = await waitForSelector(".palette input");
    fill(input, "zoe");
    await waitFor(() => $(".palette-item.selected")?.textContent.includes("Zoé"), { message: "Zoé trouvée" });
    key("Enter", { isComposing: true }, input);
    await sleep(100);
    assert($(".palette"), "palette encore ouverte");
    key("Escape", {}, input);
    await waitFor(() => !$(".palette"), { message: "palette fermée" });
  });

  test("Réviser : taper dans la palette ne note pas les cartes", async () => {
    command("review");
    await waitForSelector(".rv-card");
    command("palette");
    const input = await waitForSelector(".palette input");
    for (const k of [" ", "3", " ", "3"]) {
      key(k, {}, input);
      await sleep(40);
    }
    key("Escape", {}, input);
    assertEqual(mockDb().cards.filter((c) => c.reps > 0).length, 0, "cartes notées");
  });

  test("tâches : double ↵ n'ajoute qu'une tâche, « demain » garde sa date, le compteur suit", async () => {
    command("tasks");
    const input = await waitForSelector(".tk-new-input");
    fill(input, "Relire demain");
    await sleep(10);
    // Une touche ↵ simulée n'envoie pas le formulaire : on l'envoie deux fois, comme un double appui.
    input.form.requestSubmit();
    await sleep(0);
    input.form.requestSubmit();
    const row = await waitForSelector(".tk-row", { text: "Relire demain" });
    await sleep(100);
    assertEqual(input.value, "", "champ vidé");
    assertEqual($$(".tk-row").length, 1, "une seule tâche");
    assert(/Relire demain — \d\d\/\d\d/.test(row.textContent), "date écrite à côté");
    await waitFor(() => $(".sidebar-nav .count")?.textContent === "1", { message: "compteur à 1" });
    click($(".tk-row .tk-box"));
    await waitFor(() => !$(".sidebar-nav .count"), { message: "compteur à zéro" });
  });

  test("dossier : Échap annule un renommage, plusieurs pages remontent ensemble", async () => {
    click(await waitForSelector(".tree-row", { text: "Dossier" }));
    click(await waitForSelector(".tile", { text: "cours.pdf" }));
    await sleep(60);
    key("F2", {}, $(".explorer-items"));
    const input = await waitForSelector(".tile input");
    fill(input, "autre");
    key("Escape", {}, input);
    await waitFor(() => !$(".tile input"), { message: "champ fermé" });
    await sleep(80);
    assertEqual(mockDb().files[0].name, "cours.pdf", "nom inchangé");
    const values = { "text/amphi-items": JSON.stringify(["c", "z"]), "text/amphi-page": "c" };
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { getData: (type) => values[type] ?? "", types: Object.keys(values) } });
    $(".sidebar-section").dispatchEvent(drop);
    await waitFor(() => saved("c").parentId === null && saved("z").parentId === null, { message: "les deux pages à la racine" });
  });

  test("dates : changement d'heure, 29 février, fin d'année, dates impossibles", async () => {
    const { dueDate, datedTask, shortDay } = await import("/src/dates.ts");
    const day = (d) => (d ? [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()] : null);
    assertEqual(day(dueDate("demain", new Date(2026, 9, 25, 12))), [2026, 10, 26, 0], "lendemain du passage à l'heure d'hiver");
    assertEqual(day(dueDate("demain", new Date(2026, 2, 29, 12))), [2026, 3, 30, 0], "lendemain du passage à l'heure d'été");
    assertEqual(day(dueDate("le 12/01", new Date(2026, 11, 31))), [2027, 1, 12, 0], "janvier vu de décembre");
    assertEqual(day(dueDate("pour le 20/12", new Date(2027, 0, 5))), [2026, 12, 20, 0], "décembre vu de janvier : en retard");
    assertEqual(day(dueDate("29/02", new Date(2026, 11, 1))), [2028, 2, 29, 0], "29 février");
    assertEqual(day(dueDate("le 12 octobre 2027", new Date(2026, 11, 1))), [2027, 10, 12, 0], "année écrite");
    assertEqual(day(dueDate("31/02", new Date(2026, 0, 5))), null, "31 février");
    assertEqual(day(dueDate("j'ai eu 15/20", new Date(2026, 0, 5))), null, "une note n'est pas une date");
    assertEqual(datedTask("Lire demain", null, new Date(2026, 11, 31)), "Lire demain — 01/01", "« demain » daté");
    assertEqual(shortDay(new Date(2028, 8, 1), new Date(2026, 11, 1)), "01/09/2028", "année ajoutée si besoin");
  });

  noNewErrors();
});

// ---------------------------------------------------------------------------
// Rien de ce qui est écrit ne se perd : chaque retour sur une page repart de ce qui est enregistré

scenario("Notes gardées", { url: "/?demo", local: { [MOCK_KEY]: JSON.stringify(interfaceDb()) } }, () => {
  const command = (name) => window.amphiNative({ type: "command", name });
  const saved = (id) => mockDb().pages.find((p) => p.id === id);
  /** Écrit dans la base derrière le dos de l'interface, comme un agent. */
  const rewrite = (id, changes) => {
    const db = mockDb();
    Object.assign(db.pages.find((p) => p.id === id), changes);
    localStorage.setItem(MOCK_KEY, JSON.stringify(db));
  };
  const main = () => $(".scroll .bn-editor");
  /** Composant React (classe) au-dessus d'un élément, qui répond au critère. */
  const component = (el, wanted) => {
    let fiber = el[Object.keys(el).find((k) => k.startsWith("__reactFiber"))];
    while (fiber && !(fiber.stateNode?.setState && wanted(fiber.stateNode))) fiber = fiber.return;
    return fiber.stateNode;
  };
  /** Écran protégé en erreur, comme après un souci d'affichage : le bouton « Réessayer » apparaît. */
  const crash = (el) => component(el, (c) => c.state && "error" in c.state).setState({ error: new Error("essai") });
  let text = "Texte de Alpha";
  const write = async (word) => {
    // La page vient de s'ouvrir : elle prend le clavier avant qu'on place le curseur.
    await sleep(300);
    await caretAtEnd();
    await typeText(word);
    text += word;
  };
  const checkBack = async (where) => {
    await waitFor(main, { message: `retour depuis ${where}` });
    assertEqual(main().textContent, text, `retour depuis ${where}`);
  };

  test("aller-retour par le même raccourci, tout de suite après la frappe", async () => {
    await booted();
    await openSidebarPage("Alpha");
    for (const name of ["home", "review", "tasks", "planning", "agents", "toggleView"]) {
      await write(` ${name}`);
      command(name);
      await waitFor(() => !main(), { message: `${name} affiché` });
      command(name);
      await checkBack(name);
    }
    await write(" corbeille");
    command("trash");
    await waitFor(() => !main(), { message: "corbeille affichée" });
    click(await waitForSelector(".crumb button"));
    await checkBack("la corbeille");
    await write(" fichier");
    window.amphiNative({ type: "openFile", id: "x1" });
    await waitFor(() => !main(), { message: "fichier affiché" });
    click(await waitForSelector(".crumb button"));
    await checkBack("un fichier");
    await write(" fin");
    await waitFor(() => saved("a").content.includes("agents toggleView corbeille fichier fin"), { message: "tout est enregistré" });
  });

  test("aller-retour après l'enregistrement : titre, icône et texte suivent", async () => {
    fill($(".page-title"), "Alpha bis");
    await write(" plus tard");
    await waitFor(() => saved("a").content.includes("plus tard") && saved("a").title === "Alpha bis", { message: "enregistré" });
    command("agents");
    await waitFor(() => !main(), { message: "Agents affiché" });
    // Un agent modifie la page pendant ce temps.
    rewrite("a", { icon: "🧭", content: saved("a").content.replace("plus tard", "plus tard, vu par l'agent") });
    text += ", vu par l'agent";
    command("agents");
    await checkBack("Agents");
    assertEqual($(".page-title").value, "Alpha bis", "titre");
    await write(".");
    await waitFor(() => saved("a").content.includes("vu par l'agent."), { message: "enregistré" });
    assertEqual([saved("a").title, saved("a").icon], ["Alpha bis", "🧭"], "titre et icône gardés");
  });

  test("« Réessayer » après un souci d'affichage repart de ce qui est enregistré", async () => {
    await write(" avant");
    crash($(".page-title"));
    click(await waitForSelector(".scroll .guard button"));
    await checkBack("l'erreur");
    // Même chose dans le volet de droite.
    const row = await waitForSelector(".tree-row", { text: "Bravo" });
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true }));
    const side = () => $(".side-pane .bn-editor");
    await waitFor(side, { message: "Bravo à droite" });
    const line = $$(".bn-inline-content", side()).findLast((el) => el.textContent);
    side().focus();
    window.getSelection().selectAllChildren(line);
    window.getSelection().collapseToEnd();
    await sleep(60);
    await typeText(" À DROITE");
    crash($(".side-pane .file-bar"));
    click(await waitForSelector(".side-pane .guard button"));
    await waitFor(side, { message: "volet revenu" });
    assertEqual(side().textContent, "Texte de Bravo À DROITE", "volet");
  });

  test("volet de droite : la version écrite par un agent s'affiche", async () => {
    rewrite("b", { content: saved("b").content.replace("Texte", "Nouveau texte") });
    window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: ["b"] }));
    await waitFor(() => $(".side-pane .bn-editor")?.textContent === "Nouveau texte de Bravo À DROITE", { message: "volet rechargé" });
    command("closeSide");
    await waitFor(() => !$(".side-pane"), { message: "volet fermé" });
  });

  test("photo reçue après un changement de page : rangée dans la page où elle a été prise", async () => {
    const url = (n) => `data:image/gif;base64,R0lGODlhAQABAAAAACw=#${n}`;
    const photo = (n, pageId) => window.amphiNative({ type: "insertImage", url: url(n), pageId });
    await openSidebarPage("Bravo");
    await caretAtEnd();
    photo(1, "a");
    photo(2, "a");
    await waitFor(() => saved("a").content.includes(url(1)) && saved("a").content.includes(url(2)), { message: "deux photos dans Alpha" });
    assertIncludes(saved("a").content, "vu par l'agent. avant", "texte d'Alpha intact");
    assert(!saved("b").content.includes("image/gif"), "rien dans Bravo");
    assertEqual($(".page-title").value, "Bravo", "on reste sur Bravo");
    photo(3, "b");
    await waitFor(() => saved("b").content.includes(url(3)), { message: "photo de la page ouverte" });
    // La page visée n'existe plus : une nouvelle page la reçoit.
    const before = mockDb().pages.length;
    photo(4, "disparue");
    await waitFor(() => mockDb().pages.some((p) => p.content.includes(url(4))), { message: "photo gardée" });
    assertEqual(mockDb().pages.length, before + 1, "une nouvelle page");
    assertEqual($(".page-title").value, "Bravo", "toujours sur Bravo");
  });

  test("tableau blanc : dessin et titre gardés après un aller-retour, jamais remplacés par une tâche", async () => {
    command("newPage");
    click(await waitForSelector(".np-card", { text: "Tableau blanc" }));
    await waitForSelector(".board .excalidraw canvas.interactive", { timeout: 15000, message: "Excalidraw chargé" });
    const board = () => mockDb().pages.find((p) => p.view === "board");
    const shapes = () => (board().content ? JSON.parse(board().content).elements.filter((e) => !e.isDeleted).length : 0);
    // Excalidraw ignore les glissers simulés : on ajoute la forme par sa propre fonction, qui prévient comme un tracé.
    const draw = async (x) => {
      const canvas = await waitForSelector(".board canvas.interactive", { timeout: 15000 });
      await sleep(400);
      const app = component(canvas, (c) => c.updateScene);
      const shape = { id: `forme-${x}`, type: "rectangle", x, y: 100, width: 80, height: 60, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: x, version: 1, versionNonce: x, index: `a${x % 10}`, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false };
      app.updateScene({ elements: [...app.getSceneElements(), shape] });
      await sleep(60);
    };
    await draw(201);
    fill($(".board-title"), "Schéma");
    command("agents");
    await waitFor(() => !$(".board"), { message: "Agents affiché" });
    command("agents");
    await draw(342);
    assertEqual($(".board-title").value, "Schéma", "titre au retour");
    await waitFor(() => shapes() === 2, { message: () => `deux formes (${shapes()})` });

    command("tasks");
    const input = await waitForSelector(".tk-new-input");
    const select = $(".tk-new select");
    assert(!byText("option", "Schéma", select), "tableau absent de la liste");
    // La page choisie devient un tableau entre-temps : l'app refuse, on le dit et le texte reste.
    select.value = "c";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const content = board().content;
    rewrite("c", { view: "board", content });
    fill(input, "Relire");
    await sleep(20);
    input.form.requestSubmit();
    await waitForSelector(".tk .sx-note.error, .tk-new + .sx-note.error");
    assertEqual(input.value, "Relire", "texte gardé");
    assertEqual(saved("c").content, content, "dessin intact");
  });

  noNewErrors();
});

const FRAPPE_DB = (() => {
  const t = (text, styles = {}) => [{ type: "text", text, styles }];
  const row = (...cells) => ({ cells: cells.map((c) => t(c)) });
  const lignes = Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, type: "paragraph", content: t(`Ligne ${i} du cours de stratégie, avec un peu de texte.`) }));
  const lexique = "La stratégie concurrentielle repose sur l'avantage. La stratégie concurrentielle vise les prix. Le tableau de bord aide. Le tableau de bord suit. ".repeat(3);
  const page = (id, title, content, sort) => ({ id, parentId: null, title, icon: "", content: JSON.stringify(content), plain: "", sort, updatedAt: 1 });
  return JSON.stringify({
    state: JSON.stringify({ currentId: "f1", expanded: [], sidebar: true }),
    prefs: { "ui.settings": JSON.stringify({ v: 3, openHome: false, prediction: "amphi" }) },
    pages: [
      page("f1", "Notes", [{ id: "a", type: "paragraph", content: t("Première ligne.") }, { id: "g", type: "chart", props: { title: "CA" } }, { id: "x", type: "paragraph", content: t(lexique) }, { id: "h", type: "heading", props: { level: 1 }, content: [] }, { id: "v", type: "paragraph", content: [] }], 1),
      page("f2", "Tableau", [{ id: "t", type: "table", content: { type: "tableContent", rows: [row("A", "B"), row("C", "D")] } }, { id: "z", type: "paragraph", content: t("fin") }], 2),
      page("f3", "Longue", lignes, 3),
    ],
    files: [],
  });
})();

scenario("Frappe", { url: "/", local: { [MOCK_KEY]: FRAPPE_DB } }, () => {
  const inlineIn = (id, root = ".scroll") => $(`${root} .bn-block-outer[data-id="${id}"] .bn-inline-content`);
  const bar = () => $(".smooth-caret-bar");
  async function caretIn(el, atEnd = true) {
    el.closest(".bn-editor").focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(!atEnd);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    await sleep(80);
  }
  /** Le trait n'est dessiné que dans une fenêtre active qui produit des images : hors écran, on ne peut pas le juger. */
  const drawn = () => document.hasFocus() && Promise.race([new Promise((r) => requestAnimationFrame(() => r(true))), sleep(600).then(() => false)]);
  /** Écart entre le trait dessiné et la fin du texte `el`. */
  const gap = (el) => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null;
    while (text.nextNode()) last = text.currentNode;
    const range = document.createRange();
    range.setStart(last, last.data.length - 1);
    range.setEnd(last, last.data.length);
    const end = range.getBoundingClientRect();
    const at = bar().getBoundingClientRect();
    return Math.max(Math.abs(at.left + 1 - end.right), Math.abs(at.top + at.height / 2 - end.top - end.height / 2));
  };

  test("le curseur suit le texte quand la page bouge sans frappe", async () => {
    await booted();
    const line = await waitFor(() => inlineIn("a"), { message: "page de notes" });
    await caretIn(line);
    if (!(await drawn())) return;
    const root = document.documentElement.style;
    await waitFor(async () => (await caretIn(line), bar().classList.contains("on") && gap(line) < 3), { message: () => `curseur au bout de la ligne (écart ${gap(line)})` });
    root.setProperty("--editor-size", "22px");
    await waitFor(() => gap(line) < 3, { timeout: 1500, message: () => `après un changement de police (écart ${gap(line)})` });
    root.setProperty("--page-width", "600px");
    await waitFor(() => gap(line) < 3, { timeout: 1500, message: () => `après un changement de largeur (écart ${gap(line)})` });
    root.setProperty("--editor-size", "16px");
    root.setProperty("--page-width", "820px");
    await sleep(100);
  });

  test("un champ dans un graphique garde un curseur visible", async () => {
    click(await waitForSelector(".chart-edit"));
    const field = await waitForSelector(".chart-editor input");
    field.focus();
    await sleep(80);
    const color = getComputedStyle(field).caretColor;
    assert(color !== "transparent" && !/, 0\)$/.test(color), `curseur natif visible (${color})`);
    assert(!bar().classList.contains("on"), "pas de trait dessiné ailleurs");
    click($(".chart-edit"));
  });

  test("texte fantôme : à la taille du titre, absent quand le menu « / » est ouvert", async () => {
    const heading = inlineIn("h");
    await caretIn(heading);
    await typeText("la concur");
    const ghost = await waitForSelector(".ghost-text", { timeout: 3000 });
    assertEqual(getComputedStyle(ghost).fontSize, getComputedStyle(heading).fontSize, "taille du fantôme");
    key("Tab");
    await waitFor(() => inlineIn("h").textContent === "la concurrentielle", { message: () => `suggestion acceptée (${inlineIn("h").textContent})` });
    await caretIn(inlineIn("v"));
    await typeText("/tab");
    await waitForSelector(".bn-suggestion-menu");
    await sleep(600);
    assert(!$(".ghost-text"), "pas de fantôme sous le menu");
    key("Escape");
    for (let i = 0; i < 4; i++) document.execCommand("delete");
    await sleep(100);
  });

  test("jamais deux suggestions, et aucune sous un menu, une bulle ou à côté du curseur", async () => {
    const ghosts = () => $$(".ghost-text").length;
    const line = () => inlineIn("v");
    const empty = async () => {
      await caretIn(line());
      for (let i = 0; i < 20 && line().textContent; i++) document.execCommand("delete");
    };
    /** Tape un début de mot connu et attend la suggestion. */
    const suggest = async () => {
      await empty();
      await typeText("la concur");
      await waitFor(() => ghosts() === 1, { timeout: 3000, message: () => `une suggestion (${ghosts()})` });
    };
    const gone = (why) => waitFor(() => ghosts() === 0, { timeout: 300, message: `plus de suggestion : ${why}` });
    const box = (css, className = "") => {
      const el = document.createElement("div");
      el.style.cssText = css;
      el.className = className;
      return el;
    };

    await suggest();
    const bubble = box("position:fixed;inset:0;z-index:50");
    document.body.append(bubble);
    await gone("une bulle la recouvre");
    bubble.remove();

    await suggest();
    const menu = box("", "bn-suggestion-menu");
    document.body.append(menu);
    await gone("un menu s'ouvre à côté");
    menu.remove();

    await suggest();
    const push = box("height:26px");
    $(".page-header").append(push);
    await gone("le texte a bougé");
    push.remove();

    // Feuille réduite : la suggestion reste au bout du texte (elle partait à gauche, sur autre chose).
    const page = line().closest(".page");
    page.style.zoom = "0.6";
    await suggest();
    const end = document.createRange();
    end.selectNodeContents(line());
    const away = Math.abs($(".ghost-text").getBoundingClientRect().left - end.getBoundingClientRect().right);
    page.style.zoom = "";
    assert(away < 3, `suggestion collée au texte d'une feuille réduite (écart ${away})`);

    // Une suggestion se prépare, puis on part écrire le titre : elle ne sort pas quand même.
    await empty();
    await typeText("la concur");
    $(".page-title").focus();
    await sleep(600);
    assertEqual(ghosts(), 0, "rien pendant qu'on écrit le titre");

    await empty();
    await typeText("@");
    await waitForSelector(".bn-suggestion-menu");
    await sleep(600);
    assertEqual(ghosts(), 0, "rien sous le menu « @ »");
    key("Escape");
    await empty();
    await sleep(100);
  });

  test("la prédiction de macOS se tait quand celle d'Amphi est choisie", () => {
    assertEqual(document.documentElement.getAttribute("writingsuggestions"), "false");
  });

  test("un auteur n'est mis en forme qu'une fois la ligne quittée, et ⌘Z n'y touche pas", async () => {
    const styled = () => $$('.scroll [data-style-type="textColor"]').map((e) => e.textContent);
    await caretIn(inlineIn("v"));
    await typeText("Selon Mintzberg");
    await sleep(2800);
    assertEqual(styled(), [], "rien ne bouge sous le curseur");
    await typeText(" et la suite");
    assert(!inlineIn("v").querySelector("strong"), "la suite reste en texte normal");
    await caretIn(inlineIn("a"));
    await waitFor(() => styled().join() === "Mintzberg", { timeout: 4000, message: () => `auteur en couleur (${styled()})` });
    document.execCommand("insertText", false, "Z");
    await sleep(80);
    const mac = /Mac/.test(navigator.platform);
    key("z", { metaKey: mac, ctrlKey: !mac }, editorDom());
    await waitFor(() => !inlineIn("a").textContent.includes("Z"), { message: "la frappe est annulée" });
    assertEqual(styled(), ["Mintzberg"], "la mise en forme reste");
  });

  test("renommer la page ouverte tient, même si l'on continue à taper", async () => {
    const row = byText(".tree-row", "Notes");
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 200 }));
    click(await waitFor(() => $$("button").find((b) => /^Renommer/.test(b.textContent.trim())), { message: "menu Renommer" }));
    const name = await waitForSelector('input[name="name"]', { message: "fenêtre Renommer" });
    fill(name, "Notes du lundi");
    name.form.requestSubmit();
    await waitFor(() => $(".page-title").value === "Notes du lundi", { message: () => `titre affiché (${$(".page-title").value})` });
    await caretIn(inlineIn("a"));
    await typeText("!");
    await sleep(700);
    assertEqual(mockDb().pages.find((p) => p.id === "f1").title, "Notes du lundi", "titre enregistré");
  });

  test("↑ dans un tableau en tête de page ne saute pas au titre depuis la 2e ligne", async () => {
    await openSidebarPage("Tableau");
    const cells = await waitFor(() => { const c = $$(".scroll .bn-editor td, .scroll .bn-editor th"); return c.length === 4 && c; }, { message: "tableau" });
    const cellText = (i) => cells[i].querySelector("p") ?? cells[i];
    await caretIn(cellText(2), false);
    key("ArrowUp");
    await sleep(60);
    assert(document.activeElement !== $(".page-title"), "on reste dans le tableau");
    await caretIn(cellText(0), false);
    key("ArrowUp");
    await sleep(60);
    assert(document.activeElement === $(".page-title"), "depuis la 1re ligne : le titre");
  });

  test("Entrée qui valide un accent dans le titre ne quitte pas le titre", async () => {
    const title = $(".page-title");
    title.focus();
    key("Enter", { isComposing: true, keyCode: 229 }, title);
    await sleep(60);
    assert(document.activeElement === title, "toujours dans le titre");
  });

  test("taper en bas d'écran fait défiler sans cacher le curseur", async () => {
    await openSidebarPage("Longue");
    const scroll = $(".scroll");
    const limit = scroll.getBoundingClientRect().bottom;
    const lines = await waitFor(() => { const l = $$(".scroll .bn-inline-content"); return l.length > 30 && l; }, { message: "page longue" });
    await caretIn(lines.filter((e) => e.getBoundingClientRect().bottom < limit - 6).pop());
    await sleep(400);
    if (!(await drawn())) return;
    const top = scroll.scrollTop;
    let hidden = 0;
    for (let i = 0; i < 4; i++) {
      key("Enter", {}, editorDom());
      for (let k = 0; k < 6; k++) {
        await sleep(20);
        if (!bar().classList.contains("on") || document.documentElement.classList.contains("is-scrolling")) hidden++;
      }
    }
    assert(scroll.scrollTop > top, "la page a défilé");
    assertEqual(hidden, 0, "le curseur reste visible");
  });

  test("une page ouverte dans le volet de droite passe à gauche au lieu de s'ouvrir deux fois", async () => {
    byText(".tree-row", "Tableau").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 200 }));
    click(await waitFor(() => $$("button").find((b) => /côté/.test(b.textContent) && b.closest("[class*=menu]")), { message: "menu « Ouvrir à côté »" }));
    const right = await waitFor(() => inlineIn("z", ".side-pane"), { message: "page à droite" });
    await caretIn(right);
    await typeText(" droite");
    await openSidebarPage("Tableau");
    assert(!$(".side-pane"), "un seul éditeur pour cette page");
    assertEqual(inlineIn("z").textContent, "fin droite", "ce qui vient d'être tapé à droite est là");
  });

  /** Les `times` prochains enregistrements de page échouent, comme sur un disque plein. */
  const failSaves = (times) => {
    window.amphiMockSpy = (method) => {
      if (method === "savePage" && times-- > 0) throw new Error("disque plein");
    };
  };

  test("enregistrement raté en quittant la page : au retour le texte est là, et rien ne l'écrase ensuite", async () => {
    const stored = () => JSON.parse(mockDb().pages.find((p) => p.id === "f1").content)[0].content.map((c) => c.text).join("");
    await openSidebarPage("Notes du lundi");
    const start = (await waitFor(() => inlineIn("a"), { message: "page de notes" })).textContent;
    const back = async (root, open) => {
      await open();
      return waitFor(() => inlineIn("a", root), { message: "page rouverte" });
    };
    // 1. On change de page, puis on revient, alors que rien ne s'enregistre.
    await caretIn(inlineIn("a"));
    failSaves(Infinity);
    await typeText(" un");
    await openSidebarPage("Longue");
    let line = await back(".scroll", () => openSidebarPage("Notes du lundi"));
    assertEqual(line.textContent, `${start} un`, "au retour sur la page");
    // 2. On y ajoute un mot, puis on la rouvre à droite.
    await caretIn(line);
    await typeText(" deux");
    await openSidebarPage("Longue");
    line = await back(".side-pane", async () => {
      byText(".tree-row", "Notes du lundi").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 200 }));
      click(await waitFor(() => $$("button").find((b) => /côté/.test(b.textContent) && b.closest("[class*=menu]")), { message: "menu « Ouvrir à côté »" }));
    });
    assertEqual(line.textContent, `${start} un deux`, "dans le volet de droite");
    assert(!stored().includes(" un"), "rien n'est encore enregistré");
    // 3. L'enregistrement remarche : le dernier texte gagne, aucune ancienne tentative ne revient.
    await caretIn(line);
    failSaves(0);
    await typeText(" trois");
    await waitFor(() => stored() === `${start} un deux trois`, { message: () => `dernier texte enregistré (${stored()})` });
    await sleep(4500);
    assertEqual(stored(), `${start} un deux trois`, "toujours là après les nouvelles tentatives");
    // 4. Sans rien retaper ni revenir, le texte gardé finit par être enregistré.
    await caretIn(line);
    failSaves(Infinity);
    await typeText(" quatre");
    await openSidebarPage("Longue");
    click(await waitForSelector(".side-pane [title^='Fermer']"));
    await waitFor(() => !$(".side-pane"), { message: "volet fermé" });
    failSaves(0);
    await waitFor(() => stored() === `${start} un deux trois quatre`, { timeout: 12000, message: () => `enregistré tout seul (${stored()})` });
  }, { timeout: 40000 });

  test("texte pas encore enregistré : renommage, tâche et modification d'un agent ne le perdent pas", async () => {
    const { call, saveText } = await import("/src/bridge.ts");
    const row = () => mockDb().pages.find((p) => p.id === "f3");
    const text = (words) => JSON.stringify([{ id: "k", type: "paragraph", content: [{ type: "text", text: words, styles: {} }] }]);
    const type = (words) => saveText({ id: "f3", title: "Longue", icon: "", content: text(words), plain: words });
    failSaves(Infinity);
    assertEqual(await type("tapé"), false, "enregistrement raté");
    assertEqual((await call("getPage", { id: "f3" })).content, text("tapé"), "relire rend le dernier texte");
    let refused = false;
    await call("addTask", { pageId: "f3", text: "tâche" }).catch(() => (refused = true));
    assert(refused, "tâche refusée plutôt qu'écrasée à la tentative suivante");
    await call("renamePage", { id: "f3", title: "Longue bis", icon: "" });
    failSaves(0);
    await waitFor(() => row().content === text("tapé"), { timeout: 8000, message: "enregistré tout seul" });
    assertEqual(row().title, "Longue bis", "le nouveau titre reste");
    // Un agent repart du dernier texte et l'enregistre : la tentative en attente s'efface devant lui.
    failSaves(1);
    await type("tapé encore");
    await call("savePage", { id: "f3", title: "Longue bis", icon: "", content: text("tapé encore, vu par l'agent"), plain: "" });
    await sleep(2600);
    assertEqual(row().content, text("tapé encore, vu par l'agent"), "rien n'écrase l'agent");
  }, { timeout: 25000 });

  test("prédiction : l'apprentissage par morceaux donne les mêmes suggestions", async () => {
    const { CourseModel } = await import("/src/prediction.ts");
    const text = Array.from({ length: 400 }, (_, i) => `La stratégie concurrentielle numéro ${i} vise la valeur perçue.`).join("\n");
    const whole = new CourseModel(text);
    const slow = new CourseModel();
    await slow.learnGently(text);
    assertEqual(slow.size, whole.size, "autant de mots appris");
    assertEqual(slow.suggest("la strat"), "égie", "mot complété");
  });

  noNewErrors();
});

// ---------------------------------------------------------------------------
// IA et données : réponses de l'IA et agents pendant qu'on écrit, enregistrement, tableau blanc, import, export

scenario("IA et données", { url: "/?demo" }, () => {
  /** Comme `test`, puis rend le faux pont à lui-même, même si le test échoue. */
  const check = (name, fn, options) =>
    test(
      name,
      () =>
        Promise.resolve(fn()).finally(() => {
          window.amphiMockSpy = null;
        }),
      options,
    );
  const native = (e) => window.amphiNative(e);
  const cmd = async (name) => {
    native({ type: "command", name });
    await sleep(350);
  };
  const bridge = () => import("/src/bridge.ts");
  const aiMod = () => import("/src/ai.ts");
  const T = (t, styles = {}) => [{ type: "text", text: t, styles }];
  const P = (id, t) => ({ id, type: "paragraph", props: {}, content: T(t), children: [] });
  async function makePage(title, blocks, extra = {}) {
    const { call } = await bridge();
    const page = await call("createPage", { parentId: null, title, icon: "", content: typeof blocks === "string" ? blocks : JSON.stringify(blocks), ...extra });
    window.dispatchEvent(new CustomEvent("amphi-pages-changed"));
    await sleep(150);
    return page;
  }
  async function openPage(page) {
    window.dispatchEvent(new CustomEvent("amphi-open-page", { detail: page.id }));
    await waitFor(() => $(".page-title")?.value === page.title, { message: `page « ${page.title} » ouverte` });
    await sleep(250);
  }
  const newPage = async (title, blocks) => {
    const p = await makePage(title, blocks);
    await openPage(p);
    return p;
  };
  const stored = (page) => mockDb().pages.find((p) => p.id === page.id);
  const storedText = (page) =>
    (stored(page).content ? JSON.parse(stored(page).content) : [])
      .map((b) => (Array.isArray(b.content) ? b.content.map((c) => c.text ?? "").join("") : `<${b.type}>`))
      .filter(Boolean)
      .join("|");
  async function caretInText(text, root = document) {
    const el = $$(".bn-editor .bn-inline-content", root).find((e) => e.textContent.includes(text));
    assert(el, `bloc « ${text} » introuvable`);
    el.closest(".bn-editor").focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    await sleep(80);
  }
  const flush = () => window.amphiFlush();
  const IMP = { id: "rephrase", label: "Reformuler", icon: "↻", instruction: "x" };
  async function job(page, blockIds, opts = {}) {
    const ai = await aiMod();
    holdAgent();
    return ai.startJob({
      pageId: page.id,
      kind: "block",
      blockIds,
      mode: "replace",
      action: IMP,
      custom: "",
      label: "Reformuler",
      engine: "claude",
      request: { system: "", prompt: "x", images: [], attachImages: false },
      ...opts,
    });
  }
  const done = (id, text) => native({ type: "agentDone", id, ok: true, text });
  const editorText = () =>
    $$(".scroll .bn-editor .bn-inline-content")
      .map((e) => e.textContent)
      .filter(Boolean)
      .join("|");

  /** Empêche le faux agent de répondre tout seul : le test choisit quand et quoi. */
  const holdAgent = () => (window.amphiMockSpy = (m) => (m === "runAgent" ? true : undefined));
  /** Trace une formule à la main et lance sa conversion ; rend la tâche en cours. */
  async function drawFormula() {
    const ai = await aiMod();
    await cmd("drawMath");
    const c = await waitForSelector(".mink-canvas");
    const r = c.getBoundingClientRect();
    const at = (x, y) => ({ bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y, pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, isPrimary: true });
    c.setPointerCapture = () => {};
    c.hasPointerCapture = () => false;
    c.dispatchEvent(new PointerEvent("pointerdown", at(20, 20)));
    for (let i = 1; i < 9; i++) c.dispatchEvent(new PointerEvent("pointermove", at(20 + i * 8, 20 + i * 5)));
    c.dispatchEvent(new PointerEvent("pointerup", at(90, 60)));
    await sleep(100);
    click(byText(".mink-foot button", "Convertir"));
    await sleep(300);
    return waitFor(() => ai.getJobs().find((x) => x.label === "Formule manuscrite"));
  }
  async function draw(dx = 0) {
    click(await waitForSelector('[data-testid="toolbar-freedraw"]', { timeout: 9000 }));
    await sleep(120);
    const c = $("canvas.interactive");
    const r = c.getBoundingClientRect();
    const o = (x, y) => ({
      bubbles: true,
      cancelable: true,
      clientX: r.left + 300 + dx + x,
      clientY: r.top + 250 + y,
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
      isPrimary: true,
    });
    c.setPointerCapture = () => {};
    c.dispatchEvent(new PointerEvent("pointermove", { ...o(0, 0), buttons: 0 }));
    c.dispatchEvent(new PointerEvent("pointerdown", o(0, 0)));
    for (let i = 1; i < 8; i++) {
      window.dispatchEvent(new PointerEvent("pointermove", o(i * 9, i * 6)));
      await sleep(20);
    }
    window.dispatchEvent(new PointerEvent("pointerup", { ...o(70, 50), buttons: 0 }));
    await sleep(120);
  }
  const strokes = (p) => {
    try {
      return JSON.parse(stored(p).content).elements.filter((e) => e.type === "freedraw" && !e.isDeleted).length;
    } catch {
      return 0;
    }
  };
  const openBoard = async (t) => {
    const p = await makePage(t, "", { view: "board" });
    window.dispatchEvent(new CustomEvent("amphi-open-page", { detail: p.id }));
    await waitFor(() => $(".board-title")?.value === t, { timeout: 9000 });
    await sleep(400);
    return p;
  };
  const L = (type, t, children = [], props = {}) => ({ type, props, content: T(t), children });
  async function docXml(blocks) {
    const D = await import("/src/exportDoc.ts");
    const b64 = await D.buildDocx([{ id: "x", title: "T", icon: "", blocks, depth: 0 }]);
    const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const v = new DataView(u.buffer);
    const out = {};
    let e = u.length - 22;
    while (v.getUint32(e, true) !== 0x06054b50) e--;
    let c = v.getUint32(e + 16, true);
    for (let n = v.getUint16(e + 10, true); n--;) {
      const size = v.getUint32(c + 20, true),
        nl = v.getUint16(c + 28, true),
        at = v.getUint32(c + 42, true),
        name = new TextDecoder().decode(u.subarray(c + 46, c + 46 + nl));
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = u.slice(start, start + size);
      if (/document\.xml$|numbering\.xml$/.test(name))
        out[name] = v.getUint16(c + 10, true)
          ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text()
          : new TextDecoder().decode(raw);
      c += 46 + nl + v.getUint16(c + 30, true) + v.getUint16(c + 32, true);
    }
    const doc = new DOMParser().parseFromString(out["word/document.xml"], "application/xml");
    return { doc, xml: out["word/document.xml"], num: out["word/numbering.xml"], bad: doc.querySelector("parsererror")?.textContent ?? "" };
  }
  const LINKS = [
    {
      type: "paragraph",
      props: {},
      content: [
        ...T("Voir "),
        { type: "pageLink", props: { pageId: "p2", title: "Finance" } },
        ...T(" et "),
        { type: "fileRef", props: { fileId: "f1", name: "CM4.pdf", page: 12 } },
      ],
      children: [],
    },
  ];
  const palette = async (q) => {
    document.activeElement?.blur?.();
    key("k", { metaKey: true }, document.body);
    const i = await waitForSelector(".palette-input input");
    fill(i, q);
    await waitForSelector(".palette-item", { text: "depuis OneNote" });
    key("Enter", {}, i);
  };
  const connectOneNote = async () => {
    await palette("OneNote");
    fill(await waitForSelector(".on-token input"), "jeton");
    click(byText(".on-primary", "Se connecter"));
    await waitForSelector(".on-row", { text: "Stratégie" });
    click(byText(".on-primary", "Importer"));
    await waitForSelector(".on-verdict", { timeout: 15000 });
  };

  check("l'app démarre", async () => {
    await booted();
    await sleep(600);
  });
  check("volet de droite : un agent modifie la page, la frappe suivante ne l'écrase pas", async () => {
    const E = await import("/src/agentEdits.ts");
    const { call } = await bridge();
    const right = await makePage("IA A3 droite", [P("c1c1c1c1", "un"), P("c2c2c2c2", "deux")]);
    await newPage("IA A3 gauche", [P("a1", "gauche")]);
    const row = await waitForSelector(".tree-row", { text: "IA A3 droite" });
    await cmd("openSide");
    await sleep(200);
    const item = await waitForSelector(".sp-row, .sp-item, .side-picker button, [role=option]", { text: "IA A3 droite", message: "choix" });
    click(item);
    await waitFor(() => $$(".bn-editor").length === 2, { message: "volet" });
    await sleep(300);
    const pk = right.id.replace(/-/g, "").slice(0, 8);
    await E.applyEdits([{ page: pk, block: "c1c1c1", action: "replace", markdown: "AGENT" }], await call("listPages"));
    await sleep(500);
    await caretInText("deux", $(".side, .side-pane") ?? document);
    await typeText("!");
    await sleep(600);
    await flush();
    assertEqual(storedText(right), "AGENT|deux!");
    await cmd("closeSide");
  });

  check("frappe pendant qu'un agent modifie la page : rien n'est perdu", async () => {
    const E = await import("/src/agentEdits.ts");
    const { call } = await bridge();
    const p = await newPage("IA A4", [P("c1c1c1c1", "un"), P("c2c2c2c2", "deux")]);
    const pk = p.id.replace(/-/g, "").slice(0, 8);
    await caretInText("deux");
    const run = E.applyEdits([{ page: pk, block: "c1c1c1", action: "replace", markdown: "AGENT" }], await call("listPages"));
    document.execCommand("insertText", false, "X");
    await run;
    await sleep(700);
    await flush();
    assertEqual(storedText(p), "AGENT|deuxX");
  });

  check("passage retouché avant d'accepter : la réponse se met dessous", async () => {
    holdAgent();
    const ai = await aiMod();
    const p = await newPage("IA A5", [P("b1", "texte"), P("b2", "fin")]);
    const ask = async (t, label) => {
      await caretInText(t);
      await cmd("aiBlock");
      const i = await waitForSelector(".ai-menu input");
      fill(i, label);
      await sleep(60);
      key("Enter", {}, i);
      await sleep(60);
      return ai
        .getJobs()
        .filter((x) => x.pageId === p.id)
        .pop();
    };
    const j = await ask("texte", "Reformuler");
    await caretInText("texte");
    await typeText(" AJOUTE");
    done(j.id, "réponse");
    await sleep(60);
    key("Enter", { metaKey: true });
    await sleep(150);
    const j2 = await ask("fin", "Reformuler");
    done(j2.id, "FIN");
    await sleep(60);
    key("Enter", { metaKey: true });
    await sleep(150);
    await flush();
    assertEqual(storedText(p), "texte AJOUTE|réponse|FIN");
  });

  check("annuler un agent garde ce qui a été écrit depuis", async () => {
    const E = await import("/src/agentEdits.ts");
    const { call } = await bridge();
    const p = await newPage("IA A6", [P("c1c1c1c1", "un"), P("c2c2c2c2", "deux")]);
    const pk = p.id.replace(/-/g, "").slice(0, 8);
    const edited = await E.applyEdits([{ page: pk, block: "c1c1c1", action: "replace", markdown: "AGENT" }], await call("listPages"));
    await sleep(500);
    await caretInText("deux");
    await typeText(" APRES");
    await flush();
    await E.undoEdits(edited);
    await sleep(500);
    assertEqual(storedText(p), "un|deux APRES");
  });

  check("élément supprimé avant d'accepter : la réponse n'est pas perdue", async () => {
    const ai = await aiMod();
    const p = await newPage("IA A7", [P("b1", "texte")]);
    const j = await job(p, ["zz"], { action: { ...IMP, id: "structured" }, target: "math" });
    done(j.id, "x^2");
    await sleep(50);
    await caretInText("texte");
    key("Enter", { metaKey: true });
    await sleep(150);
    assert(ai.getJobs().some((x) => x.id === j.id) && $(".toast"), "réponse perdue en silence");
  });

  check("formule rendue avec des $$ : nettoyée", async () => {
    const p = await newPage("IA A7b", [P("b1", "texte"), { id: "m1", type: "math", props: { latex: "x" }, children: [] }]);
    const j = await job(p, ["m1"], { action: { ...IMP, id: "structured" }, target: "math" });
    done(j.id, "$$x^2$$");
    await sleep(50);
    await caretInText("texte");
    key("Enter", { metaKey: true });
    await flush();
    assertEqual(JSON.parse(stored(p).content)[1].props.latex, "x^2");
  });

  check("relancer une demande n'affiche plus l'ancien texte", async () => {
    const ai = await aiMod();
    const p = await newPage("IA A8", [P("b1", "texte")]);
    const j = await job(p, ["b1"]);
    native({ type: "agentProgress", id: j.id, text: "ANCIEN" });
    native({ type: "agentDone", id: j.id, ok: false, error: "x" });
    const n = ai.retryJob(ai.getJobs().find((x) => x.id === j.id));
    const got = ai.getJobs().find((x) => x.id === n.id).partial ?? null;
    ai.cancelJob(n.id);
    assertEqual(got, null);
  });

  check("accepter une réponse s'annule en un geste, sans reprendre la frappe d'avant", async () => {
    const p = await newPage("IA A10", [P("b1", "texte"), P("b2", "fin")]);
    const j = await job(p, ["b1"]);
    await caretInText("fin");
    await typeText(" TAPE");
    done(j.id, "ligne 1\n\nligne 2");
    await sleep(50);
    key("Enter", { metaKey: true });
    await sleep(150);
    const after = editorText();
    key("z", { metaKey: true });
    key("z", { ctrlKey: true });
    await sleep(150);
    assertEqual([after, editorText()], ["ligne 1|ligne 2|fin TAPE", "texte|fin TAPE"]);
  });

  check("accepter une réponse laisse le curseur où on écrit", async () => {
    const p = await newPage("IA A10b", [P("b1", "texte"), P("b2", "fin")]);
    const j = await job(p, ["b1"]);
    await caretInText("fin");
    await typeText(" T");
    done(j.id, "ligne 1\n\nligne 2");
    await sleep(50);
    key("Enter", { metaKey: true });
    await sleep(150);
    await typeText("Z");
    assertEqual(editorText(), "ligne 1|ligne 2|fin TZ");
  });

  check("plusieurs ajouts d'un agent au même endroit gardent leur ordre", async () => {
    const E = await import("/src/agentEdits.ts");
    const { call } = await bridge();
    const p = await makePage("IA A11", [P("c1c1c1c1", "un"), P("c2c2c2c2", "deux")]);
    const pk = p.id.replace(/-/g, "").slice(0, 8);
    const r = await E.applyEdits(
      [
        { page: pk, block: "c1c1c1", action: "insert_after", markdown: "A" },
        { page: pk, block: "c1c1c1", action: "insert_after", markdown: "B" },
        { page: pk, block: "c2c2c2", action: "replace", markdown: "DEUX" },
        { page: pk, block: "c2c2c2", action: "insert_after", markdown: "C" },
      ],
      await call("listPages"),
    );
    assertEqual([storedText(p), r[0].applied, r[0].missed], ["un|A|B|DEUX|C", 4, 0]);
  });

  check("les encadrés et formules ajoutés par un agent ont un repère", async () => {
    const E = await import("/src/agentEdits.ts");
    const { call } = await bridge();
    const p = await makePage("IA A12", [P("c1c1c1c1", "un")]);
    const pk = p.id.replace(/-/g, "").slice(0, 8);
    await E.applyEdits([{ page: pk, block: "c1c1c1", action: "insert_after", markdown: "> [!attention] piege\n\n$$x$$" }], await call("listPages"));
    const src = await E.anchoredSource((await call("listPages")).find((x) => x.id === p.id));
    assert(!src.text.includes(":⟧"), src.text);
  });

  check("JSON entouré de texte et blocs non refermés", async () => {
    const { parseJsonReply, cleanMarkdown } = await aiMod();
    const t = (s) => {
      try {
        return parseJsonReply(s);
      } catch (e) {
        return String(e.message);
      }
    };
    assertEqual(
      [
        t('Voici {le} quiz : {"a":1}'),
        t('{"a":1} Note : {b}'),
        t('```json\n{"a":{"b":2}}\n```'),
        t('{"a":"x}y"} fin'),
        t('{"d":"l1\nl2"}'),
        cleanMarkdown("```markdown\n# T\n\ntexte"),
        cleanMarkdown("```md\na\n```\n"),
        cleanMarkdown("```python\nx\n```"),
      ],
      [{ a: 1 }, { a: 1 }, { a: { b: 2 } }, { a: "x}y" }, { d: "l1\nl2" }, "# T\n\ntexte", "a", "```python\nx\n```"],
    );
  });

  check("fiche produite : les encadrés sont de vrais encadrés", async () => {
    await newPage("IA A17", [P("b1", "Du contenu de cours assez long pour une fiche.")]);
    await cmd("aiSheet");
    const f = await waitFor(() => mockDb().pages.find((x) => x.title === "Fiche — IA A17"), { timeout: 12000, message: "fiche créée" });
    const types = JSON.parse(f.content).map((b) => b.type);
    assert(types.includes("callout"), `${types} ${f.content.slice(0, 900)}`);
  });

  check("formule manuscrite : le résultat arrive même si on a quitté la page", async () => {
    const ai = await aiMod();
    const p = await newPage("IA A9", [P("b1", "texte")]);
    await caretInText("texte");
    const j = await drawFormula();
    await newPage("IA A9 bis", [P("b1", "autre")]);
    done(j.id, "$$y^2$$");
    await sleep(400);
    assertEqual(JSON.parse(stored(p).content).find((b) => b.type === "math")?.props.latex, "y^2");
  });

  check("tout accepter s'annule en un geste", async () => {
    const p = await newPage("IA A13", [P("b1", "un"), P("b2", "deux"), P("b3", "fin")]);
    const a = await job(p, ["b1"]);
    const b = await job(p, ["b2"]);
    done(a.id, "UN");
    done(b.id, "DEUX");
    await caretInText("fin");
    key("Enter", { metaKey: true, shiftKey: true });
    await sleep(100);
    const after = editorText();
    key("z", { metaKey: true });
    key("z", { ctrlKey: true });
    await sleep(100);
    assertEqual([after, editorText()], ["UN|DEUX|fin", "un|deux|fin"]);
  });

  check("les compléments du cours vont en bas de la page", async () => {
    const p = await newPage("IA A14", [P("b1", "un"), P("b2", "deux")]);
    const j = await job(p, ["b2"], { mode: "insert", atEnd: true });
    await caretInText("deux");
    key("Enter");
    await typeText("trois");
    done(j.id, "COMPL");
    await sleep(50);
    key("Enter", { metaKey: true });
    await sleep(100);
    assertEqual(editorText(), "un|deux|trois|COMPL");
  });

  check("modification d'agent sans fin, puis réponse coupée", async () => {
    const E = await import("/src/agentEdits.ts");
    const r = E.parseEdits(
      "ok\n<<<EDIT page=aa bloc=b1 action=replace>>>\nun\n<<<EDIT page=aa bloc=b2 action=replace>>>\ndeux\n<<<FIN EDIT>>>\n<<<EDIT page=aa bloc=b3 action=replace>>>\ntro",
    );
    assertEqual([r.edits.map((e) => e.markdown), r.cut], [["un", "deux"], true]);
  });

  check("un agent lit les notes du moment", async () => {
    const C = await import("/src/agentsCore.tsx");
    const ai = await aiMod();
    const p = await newPage("IA A18", [P("b1", "ancien")]);
    const scope = { pages: [{ id: p.id, title: "IA A18", icon: "", children: false }], files: [] };
    C.createRun("ask", "Question une", scope);
    const j1 = await waitFor(() => ai.getJobs().find((x) => x.label === "Question une"));
    ai.cancelJob(j1.id);
    await caretInText("ancien");
    await typeText(" NOUVEAU");
    await sleep(500);
    C.createRun("ask", "Question deux", scope);
    const j2 = await waitFor(() => ai.getJobs().find((x) => x.label === "Question deux"));
    ai.cancelJob(j2.id);
    assertIncludes(j2.request.prompt, "ancien NOUVEAU");
  });

  check("arrêter puis relancer aussitôt : un seul agent", async () => {
    const C = await import("/src/agentsCore.tsx");
    const ai = await aiMod();
    const p = await makePage("IA A19", [P("b1", "x")]);
    const run = C.createRun("ask", "Question trois", { pages: [{ id: p.id, title: "IA A19", icon: "", children: false }], files: [] });
    C.cancelRun(run.id);
    C.relaunch(run.id);
    await sleep(300);
    const n = ai.getJobs().filter((x) => x.label === "Question trois").length;
    ai.getJobs()
      .filter((x) => x.kind === "agent")
      .forEach((x) => ai.cancelJob(x.id));
    assertEqual(n, 1);
  });

  check("bloc retouché pendant le travail d'un agent : gardé, la proposition dessous", async () => {
    const E = await import("/src/agentEdits.ts");
    const { call } = await bridge();
    const p = await newPage("IA A20", [P("c1c1c1c1", "un"), P("c2c2c2c2", "deux")]);
    const pages = await call("listPages");
    const read = new Map();
    await E.anchoredSource(
      pages.find((x) => x.id === p.id),
      read,
    );
    await caretInText("deux");
    await typeText("+");
    const pk = p.id.replace(/-/g, "").slice(0, 8);
    const r = await E.applyEdits(
      [
        { page: pk, block: "c1c1c1", action: "replace", markdown: "UN" },
        { page: pk, block: "c2c2c2", action: "replace", markdown: "DEUX" },
      ],
      pages,
      read,
    );
    await typeText("Z");
    const after = editorText();
    await flush();
    assertEqual([after, storedText(p), r[0].kept], ["UN|deux+Z|DEUX", "UN|deux+Z|DEUX", 1]);
    key("z", { metaKey: true });
    key("z", { ctrlKey: true });
    key("z", { metaKey: true });
    key("z", { ctrlKey: true });
    await sleep(100);
    assertEqual(editorText(), "un|deux+");
  });

  check("menu IA : ↵ et Échap pendant une composition", async () => {
    const ai = await aiMod();
    const p = await newPage("IA B1", [P("b1", "texte")]);
    await caretInText("texte");
    await cmd("aiBlock");
    const i = await waitForSelector(".ai-menu input");
    fill(i, "traduis en espagnol");
    await sleep(50);
    key("Enter", { isComposing: true }, i);
    key("Enter", { keyCode: 229 }, i);
    key("Escape", { isComposing: true }, i);
    await sleep(80);
    const open = Boolean($(".ai-menu"));
    const n = ai.getJobs().filter((x) => x.pageId === p.id).length;
    if (open) key("Escape", {}, $(".ai-menu input"));
    assertEqual([open, n], [true, 0]);
  });

  check("panneau IA : ↵ qui valide une composition, brouillon gardé", async () => {
    const ai = await aiMod();
    const p = await newPage("IA B2", [P("b1", "texte")]);
    const j = await job(p, ["b1"]);
    done(j.id, "R");
    const t = await waitForSelector(".aip-ask textarea");
    fill(t, "essai");
    await sleep(30);
    key("Enter", { keyCode: 229 }, t);
    await sleep(60);
    const v = t.value;
    const before = ai.getJobs().length;
    fill(t, "brouillon");
    await sleep(30);
    await cmd("home");
    await cmd("home");
    await sleep(200);
    assertEqual([v, $(".aip-ask textarea")?.value], ["essai", "brouillon"]);
  });

  check("panneau IA : la vue suit la réponse, sauf si on remonte", async () => {
    holdAgent();
    const p = await newPage("IA B4", [P("b1", "texte")]);
    const j = await job(p, ["b1"]);
    const scroll = await waitForSelector(".aip-scroll");
    await sleep(250);
    let t = "";
    for (let i = 0; i < 6; i++) {
      t += `ligne ${i}\n\n`.repeat(12);
      native({ type: "agentProgress", id: j.id, text: t });
      await sleep(40);
    }
    await sleep(60);
    const gap = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
    scroll.scrollTop = 50;
    scroll.dispatchEvent(new Event("scroll"));
    await sleep(80);
    native({ type: "agentProgress", id: j.id, text: t + "encore\n\n".repeat(10) });
    await sleep(100);
    const top = scroll.scrollTop;
    (await aiMod()).cancelJob(j.id);
    assertEqual([gap < 60, top], [true, 50], `ecart ${gap}`);
  });

  check("compositeur des agents : composition et brouillon gardé", async () => {
    await cmd("agents");
    const t = await waitForSelector(".ax-input");
    await sleep(200);
    fill(t, "ma question");
    await sleep(50);
    key("Enter", { keyCode: 229 }, t);
    key("Escape", { isComposing: true }, t);
    await sleep(60);
    const v = $(".ax-input")?.value;
    await cmd("home");
    await cmd("agents");
    await sleep(200);
    const w = $(".ax-input")?.value;
    fill($(".ax-input"), "");
    await sleep(30);
    assertEqual([v, w], ["ma question", "ma question"]);
  });

  check("conversation d'agent : la vue suit la réponse, le brouillon se vide à l'envoi", async () => {
    holdAgent();
    const ai = await aiMod();
    if (!$(".ax-input")) await cmd("agents");
    const t = await waitForSelector(".ax-input");
    fill(t, "Longue question");
    await sleep(60);
    click($(".ax-send"));
    const j = await waitFor(() => ai.getJobs().find((x) => x.label === "Longue question"));
    const scroll = await waitForSelector(".ax-thread");
    const el = scroll.closest(".ax-scroll");
    await sleep(300);
    let x = "";
    for (let i = 0; i < 12; i++) {
      x += `ligne ${i}\n\n`.repeat(6);
      native({ type: "agentProgress", id: j.id, text: x });
      await sleep(50);
    }
    await sleep(150);
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    ai.cancelJob(j.id);
    await sleep(80);
    click(byText(".ax-ghost", "Nouveau"));
    await sleep(150);
    assertEqual([gap < 60, $(".ax-input").value], [true, ""], `ecart ${gap}`);
    await cmd("agents");
  });

  check(
    "tableau blanc : le dernier trait est gardé au changement de page",
    async () => {
      const p = await openBoard("IA C1");
      await draw();
      await newPage("IA C1 bis", [P("b1", "x")]);
      await sleep(150);
      assertEqual(strokes(p), 1);
    },
    { timeout: 25000 },
  );

  check(
    "tableau blanc : un enregistrement en échec est repris",
    async () => {
      const p = await openBoard("IA C2");
      await draw();
      let fails = 0;
      window.amphiMockSpy = (m, q) => {
        if (m === "savePage" && q.id === p.id) {
          fails++;
          throw new Error("disque plein");
        }
      };
      await sleep(900);
      window.amphiMockSpy = null;
      const f = fails;
      await sleep(3500);
      assertEqual([f > 0, strokes(p)], [true, 1]);
    },
    { timeout: 25000 },
  );

  check(
    "tableau blanc : échec en quittant la page, le dessin revient",
    async () => {
      const p = await openBoard("IA C3");
      await draw();
      window.amphiMockSpy = (m, q) => {
        if (m === "savePage" && q.id === p.id) throw new Error("disque plein");
      };
      await newPage("IA C3 bis", [P("b1", "x")]);
      await sleep(300);
      window.amphiMockSpy = null;
      window.dispatchEvent(new CustomEvent("amphi-open-page", { detail: p.id }));
      await waitFor(() => $(".board-title")?.value === "IA C3");
      await sleep(500);
      await draw(120);
      await sleep(1500);
      assertEqual(strokes(p), 2);
    },
    { timeout: 25000 },
  );

  check("import : après un échec, la fenêtre le dit et se referme", async () => {
    window.amphiMockSpy = (m) => {
      if (m === "importDocuments") throw new Error("fichier illisible");
    };
    await cmd("importAsPage");
    await waitForSelector(".import-dialog");
    click(byText(".import-dialog .primary", "Choisir"));
    await sleep(200);
    window.amphiMockSpy = null;
    const shown = $(".import-dialog")?.textContent ?? "";
    click(byText(".import-dialog button", "Annuler"));
    await sleep(120);
    assertEqual([Boolean($(".import-dialog")), shown.includes("illisible")], [false, true]);
  });

  check(
    "enregistrement : double clic sur « Terminer », repères, compléments depuis l'accueil",
    async () => {
      const ai = await aiMod();
      const p = await newPage("IA E1", [P("b1", "notes")]);
      await cmd("record");
      await waitForSelector(".rec-btn.stop:not([disabled])");
      await sleep(4500);
      await caretInText("notes");
      await typeText("!");
      let stops = 0;
      window.amphiMockSpy = (m) => {
        if (m === "recStop") stops++;
      };
      const b = $(".rec-btn.stop");
      click(b);
      click(b);
      await sleep(500);
      window.amphiMockSpy = null;
      const rec = mockDb().recordings.find((r) => r.pageId === p.id);
      await cmd("home");
      await sleep(150);
      click(await waitForSelector(".toast button", { text: "Compléter" }));
      await sleep(900);
      const j = ai.getJobs().find((x) => x.label === "Compléments du cours");
      if (j) ai.cancelJob(j.id);
      assertEqual([stops, "b1" in JSON.parse(rec.marks || "{}"), Boolean(j)], [1, true, true], $(".toast")?.textContent);
    },
    { timeout: 25000 },
  );

  check("enregistrement : un micro perdu est annoncé, puis le micro qui prend le relais", async () => {
    await newPage("IA micro", [P("b1", "notes")]);
    await cmd("record");
    await waitForSelector(".rec-btn.stop:not([disabled])");
    const caption = () => $(".rec-caption").textContent;
    native({ type: "recorder", lost: true, level: 0 });
    await sleep(300);
    assert($(".rec-bar.lost"), "barre non signalée");
    assertIncludes(caption(), "ne répond plus");
    native({ type: "recorder", lost: false, mic: "AirPods de Léa" });
    await sleep(300);
    assert(!$(".rec-bar.lost"), "alerte restée");
    assertEqual(caption(), "Micro : AirPods de Léa");
    await waitFor(() => !caption().startsWith("Micro :"), { timeout: 6000, message: "nom du micro effacé" });
    click($(".rec-btn.stop"));
    await waitFor(() => !$(".rec-bar"), { message: "barre refermée" });
  });

  check("enregistrement : la liste est relue une fois la fin écrite", async () => {
    await newPage("IA G6", [P("b1", "notes")]);
    await cmd("record");
    await waitForSelector(".rec-btn.stop:not([disabled])");
    await sleep(400);
    const log = [];
    const real = mockDb;
    window.amphiMockSpy = (m) => {
      if (m === "recStop") {
        native({ type: "recorder", state: "idle" });
        return sleep(300).then(() => {
          log.push("fin");
          return { id: "x", duration: 65, segments: 0 };
        });
      }
      if (m === "listRecordings") log.push("liste");
    };
    click($(".rec-btn.stop"));
    await sleep(700);
    window.amphiMockSpy = null;
    window.clearInterval(window.__recTick);
    assertEqual(log.at(-1), "liste", log.join());
  });

  check("export PDF : liens de page et de document", async () => {
    const D = await import("/src/exportDoc.ts");
    const h = await D.buildPrintHTML([{ id: "x", title: "T", icon: "", blocks: LINKS, depth: 0 }]);
    const b = h.slice(h.indexOf("<body>"));
    assertIncludes(b, "Finance");
    assertIncludes(b, "CM4.pdf");
    assertIncludes(b, "p. 12");
  });

  check("export Word : liens de page et de document", async () => {
    const { doc } = await docXml(LINKS);
    assertIncludes(doc.documentElement.textContent, "Finance");
    assertIncludes(doc.documentElement.textContent, "CM4.pdf · p. 12");
  });

  check("export Markdown : liens de page et de document", async () => {
    const D = await import("/src/exportDoc.ts");
    const m = D.blocksMarkdown(LINKS);
    assertIncludes(m, "Finance");
    assertIncludes(m, "CM4.pdf");
  });

  check("export Word : une puce sous « 1. » ne fait pas repartir la liste", async () => {
    const { doc } = await docXml([L("numberedListItem", "un", [L("bulletListItem", "x")]), L("numberedListItem", "deux"), L("paragraph", "p"), L("numberedListItem", "autre")]);
    const ids = [...doc.getElementsByTagName("w:p")].filter((p) => /^(un|deux|autre)$/.test(p.textContent)).map((p) => p.getElementsByTagName("w:numId")[0]?.getAttribute("w:val"));
    assertEqual([ids[0] === ids[1], ids[1] === ids[2]], [true, false], ids.join());
  });

  check("export : numéro de départ d'une liste", async () => {
    const D = await import("/src/exportDoc.ts");
    const list = [L("numberedListItem", "cinq", [], { start: 5 }), L("numberedListItem", "six")];
    const h = await D.buildPrintHTML([{ id: "x", title: "T", icon: "", blocks: list, depth: 0 }]);
    assertIncludes(h.slice(h.indexOf("<body>")), '<ol start="5">');
    const { num } = await docXml(list);
    assertIncludes(num, 'w:start w:val="5"');
  });

  check("export Word : caractères de contrôle et spéciaux", async () => {
    const { bad, doc } = await docXml([
      L("paragraph", "a\u0001b\u000bc & <d> \u{1F600}"),
      { type: "codeBlock", props: { language: "text" }, content: T("x\u0002y"), children: [] },
    ]);
    assertEqual(bad, "");
    assertIncludes(doc.documentElement.textContent, "& <d> \u{1F600}");
  });

  check("export : couleurs, alignements, en-têtes, cellules fusionnées", async () => {
    const D = await import("/src/exportDoc.ts");
    const cell = (t, props = {}) => ({
      type: "tableCell",
      props: { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left", ...props },
      content: T(t),
    });
    const bl = [
      L("paragraph", "rouge", [], { textColor: "red", backgroundColor: "yellow" }),
      L("heading", "centre", [], { level: 2, textAlignment: "center" }),
      {
        type: "table",
        props: {},
        children: [],
        content: {
          type: "tableContent",
          headerCols: 1,
          columnWidths: [null, null],
          rows: [{ cells: [cell("tete"), cell("bleu", { textColor: "blue", textAlignment: "right" })] }, { cells: [cell("large", { colspan: 2 })] }],
        },
      },
    ];
    const h = await D.buildPrintHTML([{ id: "x", title: "T", icon: "", blocks: bl, depth: 0 }]);
    const b = h.slice(h.indexOf("<body>"));
    const { xml } = await docXml(bl);
    const missing = [];
    for (const w of ["color:#D44C47", "background:#FBF3DB", "text-align:center", "<th", "color:#337EA9", "text-align:right", 'colspan="2"'])
      if (!b.includes(w)) missing.push("html " + w);
    for (const w of ["D44C47", "FBF3DB", "337EA9", 'w:jc w:val="right"', 'w:gridSpan w:val="2"']) if (!xml.includes(w)) missing.push("docx " + w);
    assertEqual(missing, []);
  });

  check(
    "OneNote : réessayer range la sous-page sous sa page, sans doublon",
    async () => {
      const named = (title) => mockDb().pages.filter((p) => p.title === title);
      // TD 1 : la page n'est pas créée. Cours 1 : la page est créée, puis sa lecture échoue.
      window.amphiMockSpy = (m, q) => {
        if (m === "createPage" && q.title === "TD 1") throw new Error("coupure");
        if (m === "onenotePage" && q.id === "p3") throw new Error("coupure");
      };
      await connectOneNote();
      const before = [named("TD 1").length, named("Cours 1").length];
      const calls = [];
      window.amphiMockSpy = (m) => {
        calls.push(m);
      };
      click(byText(".on-ghost", "Réessayer"));
      await waitFor(() => $(".on-verdict") && !byText(".on-ghost", "Réessayer"), { timeout: 9000 });
      click($('.on-dialog [aria-label="Fermer"]'));
      await sleep(300);
      assertEqual(before, [0, 1], "état après la coupure");
      assertEqual([named("TD 1").length, named("Cours 1").length], [1, 1], "pas de doublon");
      assertEqual(mockDb().pages.find((p) => p.id === named("TD 1")[0].parentId)?.title, "CM 1", "sous-page sous sa page");
      assert(named("Cours 1")[0].content, "la page créée avant la coupure est remplie");
      assert(calls.lastIndexOf("listPages") > calls.lastIndexOf("savePage"), "liste des pages relue après l'import");
    },
    { timeout: 25000 },
  );

  check("flashcards : une réponse vide est signalée", async () => {
    const ai = await aiMod();
    await newPage("IA G3", [P("b1", "des notes assez longues pour produire des cartes. ".repeat(8))]);
    await cmd("aiCards");
    const j = await waitFor(() => ai.getJobs().find((x) => x.status === "running" || x.status === "queued"));
    done(j.id, '{"cards":[]}');
    await sleep(300);
    assert(!/0 flashcards/.test($(".toast")?.textContent ?? ""), $(".toast")?.textContent);
  });

  check("formule manuscrite : le dessin reste dans la page pendant la conversion", async () => {
    const ai = await aiMod();
    const p = await newPage("IA G5", [P("b1", "texte")]);
    await caretInText("texte");
    const j = await drawFormula();
    await flush();
    const during = JSON.parse(stored(p).content).some((b) => b.type === "image" && b.props.url);
    done(j.id, "x^2");
    await sleep(200);
    await flush();
    window.amphiMockSpy = null;
    const after = JSON.parse(stored(p).content);
    assertEqual([during, after.filter((b) => b.type === "image").length, after.find((b) => b.type === "math")?.props.latex], [true, 0, "x^2"]);
  });

  noNewErrors();
});

runAll();
