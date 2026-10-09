import Foundation
import UniformTypeIdentifiers
import WebKit

/// Sert l'interface (amphi://app/…) et les images (amphi://asset/…) depuis le disque.
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "amphi"

    private let webRoot: URL
    private let assetsRoot: URL

    init(webRoot: URL, assetsRoot: URL) {
        self.webRoot = webRoot.standardizedFileURL
        self.assetsRoot = assetsRoot.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return fail(task) }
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
        ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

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
