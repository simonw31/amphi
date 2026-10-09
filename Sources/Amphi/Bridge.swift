import AppKit
import WebKit

/// Pont JavaScript → Swift. Côté page : `await webkit.messageHandlers.amphi.postMessage({method, params})`
/// renvoie une chaîne JSON.
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var app: AppDelegate?

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let app, let store = app.store,
              let body = message.body as? [String: Any],
              let method = body["method"] as? String else {
            return replyHandler(nil, "Message invalide")
        }
        let params = body["params"] as? [String: Any] ?? [:]
        let string = { (key: String) in params[key] as? String }

        let result: Any
        switch method {
        case "listPages":
            result = store.listPages()
        case "getPage":
            result = store.getPage(id: string("id") ?? "") ?? NSNull()
        case "createPage":
            result = store.createPage(parentId: string("parentId"), title: string("title") ?? "",
                                      icon: string("icon") ?? "", content: string("content") ?? "")
        case "savePage":
            guard let id = string("id") else { return replyHandler(nil, "id manquant") }
            store.savePage(id: id, title: string("title") ?? "", icon: string("icon") ?? "",
                           content: string("content") ?? "", plain: string("plain") ?? "")
            result = true
        case "movePage":
            guard let id = string("id") else { return replyHandler(nil, "id manquant") }
            store.movePage(id: id, parentId: string("parentId"), sort: params["sort"] as? Double ?? 0)
            result = true
        case "deletePage":
            store.deletePage(id: string("id") ?? "")
            result = true
        case "search":
            result = store.search(string("query") ?? "")
        case "setCurrentPage":
            app.currentPageId = string("id")
            result = true
        case "uploadImage":
            guard let base64 = string("data"), let data = Data(base64Encoded: base64) else {
                return replyHandler(nil, "Image illisible")
            }
            app.importImageData(data, pageId: string("pageId")) { url in
                if let url { replyHandler(Self.json(url), nil) } else { replyHandler(nil, "Image illisible") }
            }
            return
        case "requestPhoto":
            app.takeSlidePhoto(nil)
            result = true
        case "getState":
            result = UserDefaults.standard.string(forKey: "uiState") ?? NSNull()
        case "setState":
            UserDefaults.standard.set(string("state"), forKey: "uiState")
            result = true
        case "log":
            Log.info(string("message") ?? "")
            result = true
        case "confirm":
            result = app.confirm(title: string("title") ?? "", message: string("message") ?? "",
                                 action: string("action") ?? "OK")
        default:
            return replyHandler(nil, "Méthode inconnue : \(method)")
        }
        replyHandler(Self.json(result), nil)
    }

    static func json(_ value: Any) -> String {
        let wrapped = ["v": value]
        guard let data = try? JSONSerialization.data(withJSONObject: wrapped),
              let string = String(data: data, encoding: .utf8) else { return "{\"v\":null}" }
        return string
    }
}
