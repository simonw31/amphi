// Capture l'interface avec le moteur WebKit de l'app (fenêtre hors écran, données de démonstration).
// swift scripts/snap.swift <url> <sortie.png> [largeur] [hauteur] [dark|light] [js à exécuter avant]
import AppKit
import WebKit

let args = CommandLine.arguments
let url = URL(string: args[1])!
let output = URL(fileURLWithPath: args[2])
let width = args.count > 3 ? Double(args[3])! : 1240
let height = args.count > 4 ? Double(args[4])! : 820
let dark = args.count > 5 ? args[5] == "dark" : true
let script = args.count > 6 ? args[6] : ""

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)

let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: config)
let window = NSWindow(contentRect: NSRect(x: -20000, y: -20000, width: width, height: height),
                      styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = web
window.orderBack(nil)

final class Loader: NSObject, WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            let run = script.isEmpty ? "true" : "(async () => { \(script) })()"
            webView.callAsyncJavaScript("return await \(run)", arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .failure(let error): FileHandle.standardError.write("JS: \(error)\n".data(using: .utf8)!)
                case .success(let value): print("JS → \(value)")
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                    webView.takeSnapshot(with: nil) { image, error in
                        guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                              let png = rep.representation(using: .png, properties: [:]) else {
                            print("échec : \(String(describing: error))"); exit(1)
                        }
                        try! png.write(to: output)
                        print("ok \(output.path)")
                        exit(0)
                    }
                }
            }
        }
    }
}
let loader = Loader()
web.navigationDelegate = loader
web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + 30) { print("délai dépassé"); exit(1) }
app.run()
