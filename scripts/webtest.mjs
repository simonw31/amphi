// Équivalent Linux de scripts/webtest.swift : mêmes tests (web/tests/*.js), sans Mac.
//
//   node scripts/webtest.mjs <url> <tests.js> [délai max en s, 300]
//
//   AMPHI_ENGINE=webkit (défaut)  WebKitGTK piloté par WebKitWebDriver, le moteur le plus proche de l'app
//                                 (apt-get install -y webkit2gtk-driver xvfb)
//   AMPHI_ENGINE=chromium         Chromium de Playwright
//
// ./scripts/test.sh s'en sert tout seul quand swiftc est absent.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { createRequire } from "node:module";

const [url, testPath, limit = "300"] = process.argv.slice(2);
if (!url || !testPath) {
  console.error("usage : webtest.mjs <url> <tests.js> [délai max en s]");
  process.exit(64);
}
const engine = process.env.AMPHI_ENGINE ?? "webkit";
const source = readFileSync(testPath, "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Même préparation que webtest.swift : erreurs capturées, stockage préparé par le scénario.
const prelude = `(() => {
  if (window.__webtestErrors) return;
  window.__webtestErrors = [];
  const keep = (msg) => { try { window.__webtestErrors.push(String(msg).slice(0, 500)); } catch {} };
  window.addEventListener("error", (e) => keep(e.message || e.error));
  window.addEventListener("unhandledrejection", (e) => keep("Promesse rejetée : " + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));
  const origError = console.error;
  console.error = (...a) => { keep(a.map((x) => (x && x.stack) || String(x)).join(" ")); origError.apply(console, a); };
  try {
    const prep = JSON.parse(sessionStorage.getItem("webtest-prep") || "null");
    if (prep) {
      sessionStorage.removeItem("webtest-prep");
      if (prep.clear) localStorage.clear();
      for (const [k, v] of Object.entries(prep.local || {})) localStorage.setItem(k, v);
    }
  } catch (e) { keep("webtest-prep : " + e); }
})();`;

const inject = `(() => {
  if (window.__webtestInjected || !document.head) return;
  window.__webtestInjected = true;
  const s = document.createElement("script");
  s.type = "module";
  s.textContent = ${JSON.stringify(source)};
  document.head.appendChild(s);
})();`;
const read = `return JSON.stringify(window.__webtest ? { results: window.__webtest.results, done: window.__webtest.done } : null)`;

/** Chromium : script d'avant-page natif. */
async function chromium() {
  let pw;
  try {
    pw = createRequire(import.meta.url)("playwright");
  } catch {
    pw = createRequire(process.execPath)("playwright");
  }
  const browser = await pw.chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: "dark" });
  await page.addInitScript(prelude);
  page.on("domcontentloaded", () => page.evaluate(inject).catch(() => {}));
  await page.goto(url);
  return { poll: () => page.evaluate(`(() => { ${read} })()`), close: () => browser.close() };
}

/** WebKitGTK : WebDriver n'a pas de script d'avant-page, un petit relais HTTP l'ajoute donc au HTML servi par Vite. */
async function webkit() {
  const http = await import("node:http");
  const target = new URL(url);
  const relay = http.createServer((req, res) => {
    const headers = { ...req.headers, host: target.host, "accept-encoding": "identity" };
    const up = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers }, (r) => {
      if (!String(r.headers["content-type"]).includes("text/html")) {
        res.writeHead(r.statusCode, r.headers);
        return r.pipe(res);
      }
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        const html = Buffer.concat(chunks).toString().replace(/<head[^>]*>/i, (m) => `${m}<script>${prelude}</script>`);
        const h = { ...r.headers, "cache-control": "no-store" };
        delete h["content-length"];
        delete h.etag;
        res.writeHead(r.statusCode, h);
        res.end(html);
      });
    });
    up.on("error", (e) => {
      console.error(`relais : ${req.url} : ${e.message}`);
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    req.pipe(up);
  });
  await new Promise((r) => relay.listen(0, "127.0.0.1", r));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const display = `:${100 + Math.floor(Math.random() * 900)}`;
  const xvfb = spawn("Xvfb", [display, "-screen", "0", "1400x1000x24"], { stdio: "ignore" });
  await sleep(500);
  const env = { ...process.env, DISPLAY: display, GDK_BACKEND: "x11", LIBGL_ALWAYS_SOFTWARE: "1", no_proxy: "127.0.0.1,localhost", NO_PROXY: "127.0.0.1,localhost" };
  for (const k of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) delete env[k];
  const driver = spawn("WebKitWebDriver", [`--port=${port}`], { stdio: "ignore", env });
  driver.on("error", () => {
    console.error("WebKitWebDriver introuvable : apt-get install -y webkit2gtk-driver xvfb (ou AMPHI_ENGINE=chromium)");
    process.exit(2);
  });
  const wd = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, body: body ? JSON.stringify(body) : undefined });
    const { value } = await res.json();
    if (value?.error) throw new Error(`${value.error} : ${value.message}`);
    return value;
  };
  for (let i = 0; i < 50; i++) {
    try {
      await wd("GET", "/status");
      break;
    } catch {
      await sleep(100);
    }
  }
  const { sessionId } = await wd("POST", "/session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { args: ["--automation"] } } } });
  const s = `/session/${sessionId}`;
  const exec = (script) => wd("POST", `${s}/execute/sync`, { script, args: [] });
  await wd("POST", `${s}/window/rect`, { width: 1280, height: 900 }).catch(() => {});
  await wd("POST", `${s}/url`, { url: `http://127.0.0.1:${relay.address().port}${target.pathname}${target.search}` });
  return {
    poll: async () => {
      await exec(inject);
      return exec(read);
    },
    close: async () => {
      await wd("DELETE", s).catch(() => {});
      driver.kill();
      xvfb.kill();
      relay.close();
      relay.closeAllConnections();
    },
  };
}

console.log(`Tests ${engine} : ${basename(testPath)} sur ${url}`);
const started = Date.now();
const session = await (engine === "chromium" ? chromium() : webkit());
let printed = 0;
let failures = 0;
let code = 2;
while (Date.now() - started < Number(limit) * 1000) {
  // Pendant un rechargement, l'évaluation peut échouer : on réessaie au tour suivant.
  const state = JSON.parse((await session.poll().catch(() => null)) ?? "null");
  for (; state && printed < state.results.length; printed++) {
    const r = state.results[printed];
    console.log(`  ${r.ok ? "✓" : "✗"} ${r.name} (${r.ms} ms)`);
    if (!r.ok) {
      failures++;
      for (const line of String(r.error ?? "").split("\n").slice(0, 12)) console.log(`      ${line}`);
    }
  }
  if (state?.done) {
    code = failures ? 1 : 0;
    break;
  }
  await sleep(250);
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(code === 2 ? `✗ délai dépassé (${limit} s) après ${printed} tests` : failures ? `\n✗ ${failures} échec(s) sur ${printed} tests (${seconds} s)` : `\n✓ ${printed} tests réussis en ${seconds} s`);
await session.close();
process.exit(code);
