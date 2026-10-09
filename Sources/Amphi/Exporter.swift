import AppKit
import WebKit

/// Export d'une page : PDF (mise en page A4), Word (.docx), HTML, Markdown.
final class Exporter: NSObject, WKNavigationDelegate {
    private var webView: WKWebView?
    private var window: NSWindow?
    private var pending: ((WKWebView) -> Void)?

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
        printInfo.topMargin = 42
        printInfo.bottomMargin = 42
        printInfo.leftMargin = 48
        printInfo.rightMargin = 48
        printInfo.horizontalPagination = .fit
        printInfo.verticalPagination = .automatic
        printInfo.jobDisposition = .save
        printInfo.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = url

        let width = printInfo.paperSize.width - printInfo.leftMargin - printInfo.rightMargin
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: 1000))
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
        view.loadHTMLString(html, baseURL: nil)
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
        // Laisse le temps aux images de se décoder avant d'imprimer.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            self?.pending?(webView)
            self?.pending = nil
        }
    }
}
