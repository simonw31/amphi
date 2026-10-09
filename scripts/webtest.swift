// Lance les tests d'interface dans le vrai moteur WebKit de l'app (WKWebView hors écran).
// swiftc -O scripts/webtest.swift -o build/webtest
// build/webtest <url> <fichier de tests.js> [délai max en secondes, 300 par défaut]
//
// Le fichier de tests est injecté comme module dans chaque page chargée (il peut donc recharger la page
// et reprendre où il en était, via sessionStorage). Il publie son état dans window.__webtest :
//   { results: [{ name, ok, error, ms }], done: bool }
// Avant les scripts de la page, sessionStorage["webtest-prep"] = { clear: bool, local: { clé: valeur } }
// est appliqué au localStorage : un scénario peut ainsi démarrer sur un stockage vide ou préparé.
import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 3, let url = URL(string: args[1]) else {
    FileHandle.standardError.write("usage : webtest <url> <tests.js> [délai max en s]\n".data(using: .utf8)!)
    exit(64)
}
let testPath = URL(fileURLWithPath: args[2])
let timeout = args.count > 3 ? Double(args[3]) ?? 300 : 300
guard let testSource = try? String(contentsOf: testPath, encoding: .utf8) else {
    FileHandle.standardError.write("fichier de tests illisible : \(testPath.path)\n".data(using: .utf8)!)
    exit(66)
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.appearance = NSAppearance(named: .darkAqua)

// Avant tout script de la page : erreurs capturées et stockage préparé par le scénario.
let prelude = """
(() => {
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
})();
"""

// Le fichier de tests, en module (import() de /src/... résolu par rapport à la page).
let sourceLiteral = String(data: try! JSONSerialization.data(withJSONObject: [testSource], options: []), encoding: .utf8)!
let injector = """
(() => {
  const s = document.createElement("script");
  s.type = "module";
  s.textContent = \(sourceLiteral)[0];
  document.head.appendChild(s);
})();
"""

let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
// Une page hors écran est « cachée » : WebKit espace alors ses minuteries (jusqu'à ~1 s) et les tests
// se traînent. Réglages privés, appliqués seulement s'ils existent.
for (selector, key) in [("_setHiddenPageDOMTimerThrottlingEnabled:", "hiddenPageDOMTimerThrottlingEnabled"),
                        ("_setHiddenPageDOMTimerThrottlingAutoIncreases:", "hiddenPageDOMTimerThrottlingAutoIncreases"),
                        ("_setPageVisibilityBasedProcessSuppressionEnabled:", "pageVisibilityBasedProcessSuppressionEnabled")]
    where config.preferences.responds(to: NSSelectorFromString(selector)) {
    config.preferences.setValue(false, forKey: key)
}
// Pas d'App Nap pendant les tests.
let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "tests WebKit")
config.userContentController.addUserScript(WKUserScript(source: prelude, injectionTime: .atDocumentStart, forMainFrameOnly: true))
config.userContentController.addUserScript(WKUserScript(source: injector, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 860), configuration: config)
let window = NSWindow(contentRect: NSRect(x: -20000, y: -20000, width: 1280, height: 860),
                      styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = web
window.orderBack(nil)

func out(_ s: String) {
    FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!)
}

var printed = 0
var failures = 0
let started = Date()

// Interroge la page régulièrement : affiche chaque test terminé, puis le bilan.
func poll() {
    web.evaluateJavaScript("JSON.stringify(window.__webtest ? { results: window.__webtest.results, done: window.__webtest.done } : null)") { value, _ in
        if let text = value as? String, let data = text.data(using: .utf8),
           let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let results = state["results"] as? [[String: Any]] ?? []
            while printed < results.count {
                let r = results[printed]
                let name = r["name"] as? String ?? "?"
                let ms = (r["ms"] as? NSNumber)?.intValue ?? 0
                if r["ok"] as? Bool == true {
                    out("  ✓ \(name) (\(ms) ms)")
                } else {
                    failures += 1
                    out("  ✗ \(name) (\(ms) ms)")
                    for line in (r["error"] as? String ?? "").split(separator: "\n", omittingEmptySubsequences: false).prefix(12) {
                        out("      \(line)")
                    }
                }
                printed += 1
            }
            if state["done"] as? Bool == true {
                let seconds = String(format: "%.1f", Date().timeIntervalSince(started))
                out("")
                out(failures == 0 ? "✓ \(printed) tests réussis en \(seconds) s" : "✗ \(failures) échec(s) sur \(printed) tests (\(seconds) s)")
                exit(failures == 0 ? 0 : 1)
            }
        }
        if Date().timeIntervalSince(started) > timeout {
            out("✗ délai dépassé (\(Int(timeout)) s) après \(printed) tests")
            exit(2)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { poll() }
    }
}

final class Navigation: NSObject, WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        out("✗ page inaccessible : \(error.localizedDescription)")
        exit(2)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        out("✗ le processus WebKit s'est arrêté")
        exit(2)
    }
}
let navigation = Navigation()
web.navigationDelegate = navigation
out("Tests WebKit : \(testPath.lastPathComponent) sur \(url.absoluteString)")
web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { poll() }
app.run()
