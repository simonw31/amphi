import AppKit
import WebKit

/// Export d'une page : PDF (mise en page A4), Word (.docx), HTML, Markdown.
final class Exporter: NSObject, WKNavigationDelegate {
    private var webView: WKWebView?
    private var window: NSWindow?
    private var pending: ((WKWebView) -> Void)?
    /// Pour que les pages exportées trouvent les polices et images d'Amphi (amphi://…).
    var configure: ((WKWebViewConfiguration) -> Void)?
    private var rasterView: WKWebView?
    private var rasterWindow: NSWindow?
    private var rasterQueue: [(html: String, width: CGFloat, completion: ([String: Any]?) -> Void)] = []
    private var rasterBusy = false
    private var rasterDone: (() -> Void)?

    private func makeConfiguration() -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        configure?(config)
        return config
    }

    // MARK: - Images de blocs (graphiques, schémas, formules) pour Word et Google Docs

    /// Rend un morceau de HTML (avec les styles d'Amphi, en thème clair) et renvoie un PNG en base64.
    func rasterize(html: String, width: CGFloat, completion: @escaping ([String: Any]?) -> Void) {
        rasterQueue.append((html, width, completion))
        nextRaster()
    }

    private func nextRaster() {
        guard !rasterBusy, !rasterQueue.isEmpty else { return }
        rasterBusy = true
        let job = rasterQueue.removeFirst()
        if rasterView == nil {
            let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 600), configuration: makeConfiguration())
            view.appearance = NSAppearance(named: .aqua)
            view.navigationDelegate = self
            view.setValue(false, forKey: "drawsBackground")
            let window = NSWindow(contentRect: NSRect(x: -30000, y: -30000, width: 800, height: 600), styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = view
            window.orderBack(nil)
            rasterView = view
            rasterWindow = window
        }
        guard let view = rasterView, let window = rasterWindow else { return }
        window.setContentSize(NSSize(width: job.width + 32, height: 1200))
        view.frame = NSRect(x: 0, y: 0, width: job.width + 32, height: 1200)
        let finish: ([String: Any]?) -> Void = { [weak self] result in
            job.completion(result)
            self?.rasterBusy = false
            self?.nextRaster()
        }
        rasterDone = { [weak self] in
            // Laisse les polices et le SVG se poser, puis mesure et photographie le bloc.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                view.evaluateJavaScript("(() => { const r = document.getElementById('amphi-raster').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()") { value, _ in
                    guard let rect = value as? [Double], rect.count == 4, rect[2] > 0, rect[3] > 0 else { return finish(nil) }
                    let config = WKSnapshotConfiguration()
                    config.rect = CGRect(x: rect[0], y: rect[1], width: rect[2], height: min(rect[3], 1180))
                    config.snapshotWidth = NSNumber(value: rect[2] * 2)
                    view.takeSnapshot(with: config) { image, _ in
                        guard let image, let tiff = image.tiffRepresentation,
                              let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return finish(nil) }
                        finish(["png": png.base64EncodedString(), "width": rect[2], "height": min(rect[3], 1180)])
                    }
                }
            }
            self?.rasterDone = nil
        }
        let page = "<!doctype html><html><head><meta charset='utf-8'></head><body style='margin:16px;background:#fff'><div id='amphi-raster' style='display:inline-block;width:\(Int(job.width))px'>\(job.html)</div></body></html>"
        view.loadHTMLString(page, baseURL: URL(string: "\(SchemeHandler.scheme)://app/"))
    }

    static var oneDrive: URL? {
        let cloud = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/CloudStorage")
        let entries = (try? FileManager.default.contentsOfDirectory(atPath: cloud.path)) ?? []
        return entries.first { $0.hasPrefix("OneDrive") }.map { cloud.appendingPathComponent($0) }
    }

    /// Word : AppKit convertit le HTML (images en data URL) en document Office Open XML.
    static func docx(html: String) throws -> Data {
        let attributed = try NSAttributedString(data: Data(html.utf8), options: [
            .documentType: NSAttributedString.DocumentType.html,
            .characterEncoding: String.Encoding.utf8.rawValue,
        ], documentAttributes: nil)
        return try attributed.data(from: NSRange(location: 0, length: attributed.length),
                                   documentAttributes: [.documentType: NSAttributedString.DocumentType.officeOpenXML])
    }

    /// PDF paginé : le HTML est chargé dans une WebView invisible, en thème clair, puis imprimé dans un fichier.
    func pdf(html: String, to url: URL, completion: @escaping (Bool) -> Void) {
        let printInfo = NSPrintInfo()
        printInfo.paperSize = NSSize(width: 595.2, height: 841.8)
        // Marges de 2 cm (56,7 pt), comme la vue « Mise en page » et l'export Word.
        printInfo.topMargin = 56.7
        printInfo.bottomMargin = 56.7
        printInfo.leftMargin = 56.7
        printInfo.rightMargin = 56.7
        printInfo.horizontalPagination = .fit
        printInfo.verticalPagination = .automatic
        printInfo.jobDisposition = .save
        printInfo.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = url

        let width = printInfo.paperSize.width - printInfo.leftMargin - printInfo.rightMargin
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: 1000), configuration: makeConfiguration())
        view.appearance = NSAppearance(named: .aqua)
        view.navigationDelegate = self
        let window = NSWindow(contentRect: NSRect(x: -20000, y: -20000, width: width, height: 1000),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = view
        self.window = window
        self.webView = view
        pending = { [weak self] view in
            let operation = view.printOperation(with: printInfo)
            operation.showsPrintPanel = false
            operation.showsProgressPanel = false
            operation.view?.frame = NSRect(x: 0, y: 0, width: width, height: 1000)
            operation.runModal(for: window, delegate: self, didRun: #selector(Exporter.printDone(_:success:context:)),
                               contextInfo: Unmanaged.passRetained(Box(completion)).toOpaque())
        }
        view.loadHTMLString(html, baseURL: URL(string: "\(SchemeHandler.scheme)://app/"))
    }

    private final class Box {
        let completion: (Bool) -> Void
        init(_ completion: @escaping (Bool) -> Void) { self.completion = completion }
    }

    @objc private func printDone(_ operation: NSPrintOperation, success: Bool, context: UnsafeMutableRawPointer?) {
        if let context { Unmanaged<Box>.fromOpaque(context).takeRetainedValue().completion(success) }
        webView = nil
        window = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === rasterView {
            rasterDone?()
            return
        }
        // Laisse le temps aux images de se décoder avant d'imprimer.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            self?.pending?(webView)
            self?.pending = nil
        }
    }
}
