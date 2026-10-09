import Foundation
import UniformTypeIdentifiers
import WebKit

/// Sert l'interface (amphi://app/…) et les images (amphi://asset/…) depuis le disque.
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "amphi"

    private let webRoot: URL
    private let assetsRoot: URL
    /// amphi://file/<id> et amphi://thumb/<id> : fichiers rangés et leurs miniatures.
    var fileURL: ((String) -> URL?)?
    var thumbsRoot: URL?
    /// Requêtes annulées par WebKit : y répondre ferait planter l'app.
    private var stopped = Set<ObjectIdentifier>()

    init(webRoot: URL, assetsRoot: URL) {
        self.webRoot = webRoot.standardizedFileURL
        self.assetsRoot = assetsRoot.standardizedFileURL
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, data: Data, mime: String) {
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Cache-Control": "no-cache",
            // L'interface (amphi://app) lit les images (amphi://asset, amphi://file) pour les exporter.
            "Access-Control-Allow-Origin": "*",
        ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return fail(task) }
        if url.host == "file" || url.host == "thumb" {
            let id = url.deletingPathExtension().lastPathComponent
            guard let source = fileURL?(id) else { return fail(task, status: 404, url: url) }
            if url.host == "file" {
                guard let data = try? Data(contentsOf: source) else { return fail(task, status: 404, url: url) }
                let mime = UTType(filenameExtension: source.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                return respond(task, url: url, data: data, mime: mime)
            }
            let cache = (thumbsRoot ?? source.deletingLastPathComponent()).appendingPathComponent("\(id).png")
            Thumbnails.png(for: source, cache: cache) { [weak self] data in
                DispatchQueue.main.async {
                    guard let self, self.stopped.remove(ObjectIdentifier(task)) == nil else { return }
                    if let data { self.respond(task, url: url, data: data, mime: "image/png") }
                    else { self.fail(task, status: 404, url: url) }
                }
            }
            return
        }
        let root = url.host == "asset" ? assetsRoot : webRoot
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            return fail(task, status: 404, url: url)
        }
        let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
        ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        stopped.insert(ObjectIdentifier(task))
    }

    private func fail(_ task: WKURLSchemeTask, status: Int = 400, url: URL? = nil) {
        if let url, let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil) {
            task.didReceive(response)
            task.didReceive(Data())
            task.didFinish()
        } else {
            task.didFailWithError(URLError(.badURL))
        }
    }
}
