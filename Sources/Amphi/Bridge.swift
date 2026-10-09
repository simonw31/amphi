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
            if let markdown = string("markdown") {
                store.exportMarkdown(id: id, title: string("title") ?? "", markdown: markdown)
            }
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
        case "agentStatus":
            result = app.agents?.status.json ?? [:]
        case "detectAgents":
            app.detectAgents()
            result = true
        case "runAgent":
            guard let id = string("id"), let engine = AgentRunner.Engine(rawValue: string("engine") ?? "") else {
                return replyHandler(nil, "Paramètres invalides")
            }
            let images = params["images"] as? [String] ?? []
            var prompt = string("prompt") ?? ""
            let ocr = store.ocrText(urls: images)
            if !ocr.isEmpty { prompt += "\n\nTexte lu automatiquement sur l'image (OCR, peut contenir des erreurs) :\n\(ocr)" }
            let attach = params["attachImages"] as? Bool ?? true
            app.agents?.run(id: id, engine: engine, system: string("system") ?? "", prompt: prompt,
                            images: attach ? images : []) { [weak app] outcome in
                switch outcome {
                case .success(let text):
                    app?.emit(["type": "agentDone", "id": id, "ok": true, "text": text])
                case .failure(let error):
                    app?.emit(["type": "agentDone", "id": id, "ok": false, "error": error.message, "code": error.code])
                }
            }
            result = true
        case "cancelAgent":
            app.agents?.cancel(id: string("id") ?? "")
            result = true
        case "saveQuiz":
            result = store.saveQuiz(pageId: string("pageId"), title: string("title") ?? "", data: string("data") ?? "{}")
        case "listQuizzes":
            result = store.listQuizzes(pageId: string("pageId") ?? "")
        case "setQuizBest":
            store.setQuizBest(id: string("id") ?? "", score: params["score"] as? Double ?? 0)
            result = true
        case "deleteQuiz":
            store.deleteQuiz(id: string("id") ?? "")
            result = true
        case "addCards":
            result = store.addCards(pageId: string("pageId"), cards: params["cards"] as? [[String: Any]] ?? [])
        case "dueCards":
            result = store.dueCards(pageId: string("pageId"), limit: params["limit"] as? Int ?? 50)
        case "updateCard":
            store.updateCard(id: string("id") ?? "", due: params["due"] as? Double ?? 0,
                             interval: params["interval"] as? Double ?? 0, ease: params["ease"] as? Double ?? 2.5,
                             reps: params["reps"] as? Int ?? 0, lapses: params["lapses"] as? Int ?? 0)
            result = true
        case "deleteCard":
            store.deleteCard(id: string("id") ?? "")
            result = true
        case "cardStats":
            result = store.cardStats()
        case "allTasks":
            result = store.allTasks()
        case "setTaskChecked":
            result = store.setTaskChecked(pageId: string("pageId") ?? "", blockId: string("blockId") ?? "",
                                          checked: params["checked"] as? Bool ?? false)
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
