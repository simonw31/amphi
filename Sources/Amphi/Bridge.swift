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
                                      icon: string("icon") ?? "", content: string("content") ?? "",
                                      view: string("view") ?? "doc")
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
            result = store.search(string("query") ?? "") + store.searchFiles(string("query") ?? "")
        case "renamePage":
            store.renamePage(id: string("id") ?? "", title: string("title") ?? "", icon: string("icon") ?? "")
            result = true
        case "setPageView":
            store.setPageView(id: string("id") ?? "", view: string("view") ?? "doc")
            result = true
        case "getFile":
            result = store.getFile(id: string("id") ?? "") ?? NSNull()
        case "listFiles":
            result = store.listFiles(pageId: string("pageId") ?? "")
        case "importFiles":
            app.importFilesWithPanel(pageId: string("pageId")) { rows in replyHandler(Self.json(rows), nil) }
            return
        case "importFileData":
            guard let base64 = string("data"), let data = Data(base64Encoded: base64) else {
                return replyHandler(nil, "Fichier illisible")
            }
            result = app.importFileData(data, name: string("name") ?? "Fichier", pageId: string("pageId")) ?? NSNull()
        case "renameFile":
            store.renameFile(id: string("id") ?? "", name: string("name") ?? "")
            result = true
        case "moveFile":
            store.moveFile(id: string("id") ?? "", pageId: string("pageId"))
            result = true
        case "deleteFile":
            store.deleteFile(id: string("id") ?? "")
            result = true
        case "openFile":
            app.openFile(id: string("id") ?? "")
            result = true
        case "revealFile":
            app.revealFile(id: string("id") ?? "")
            result = true
        case "quickLook":
            app.quickLook(ids: params["ids"] as? [String] ?? [])
            result = true
        case "fileText":
            app.fileText(id: string("id") ?? "") { text in replyHandler(Self.json(text), nil) }
            return
        case "showPDF", "showPreview":
            app.showPreview(id: string("id"), path: string("path"), rect: params["rect"] as? [String: Double] ?? [:])
            result = true
        case "hidePDF":
            app.hidePDF()
            result = true
        case "closePDF":
            app.closePDF()
            result = true
        case "ocrImage":
            app.ocrImage(url: string("url") ?? "") { text in replyHandler(Self.json(text), nil) }
            return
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
                            images: attach ? images : [], web: params["web"] as? Bool ?? false) { [weak app] outcome in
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
        case "importDocuments":
            app.importDocuments(renderImages: string("images") ?? "auto", ocr: params["ocr"] as? Bool ?? true) { results in
                replyHandler(Self.json(results), nil)
            }
            return
        case "convertFile":
            app.convertStoredFile(id: string("id") ?? "", renderImages: string("images") ?? "auto", ocr: params["ocr"] as? Bool ?? true) {
                replyHandler(Self.json($0), nil)
            }
            return
        case "saveFileAs":
            app.saveFileAs(path: string("path") ?? "", name: string("name") ?? "Export") { replyHandler(Self.json($0 ?? NSNull()), nil) }
            return
        case "rasterize":
            app.rasterize(html: string("html") ?? "", width: params["width"] as? Double ?? 640) { replyHandler(Self.json($0 ?? NSNull()), nil) }
            return
        case "googleStatus":
            result = app.google.status
        case "googleConfigure":
            app.google.configure(clientId: string("clientId") ?? "", clientSecret: string("clientSecret") ?? "")
            result = app.google.status
        case "googleConnect":
            app.google.connect { outcome in
                switch outcome {
                case .success: replyHandler(Self.json(app.google.status), nil)
                case .failure(let error): replyHandler(nil, error.localizedDescription)
                }
            }
            return
        case "googleDisconnect":
            app.google.disconnect()
            result = app.google.status
        case "googleUpload":
            guard let data = Data(base64Encoded: string("data") ?? "") else { return replyHandler(nil, "Document illisible") }
            app.google.upload(docx: data, name: string("name") ?? "Amphi", existingId: string("fileId"), share: params["share"] as? Bool ?? false) { outcome in
                switch outcome {
                case .success(let upload):
                    NSWorkspace.shared.open(URL(string: upload.url)!)
                    replyHandler(Self.json(["id": upload.id, "url": upload.url, "shared": upload.shared]), nil)
                case .failure(let error):
                    replyHandler(nil, error.localizedDescription)
                }
            }
            return
        case "copyText":
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(string("text") ?? "", forType: .string)
            result = true
        case "listEvents":
            result = store.listEvents()
        case "saveEvent":
            result = store.saveEvent(params["event"] as? [String: Any] ?? params)
        case "deleteEvent":
            store.deleteEvent(id: string("id") ?? "")
            result = true
        case "listRuns":
            result = store.listRuns(limit: params["limit"] as? Int ?? 200)
        case "saveRun":
            store.saveRun(params["run"] as? [String: Any] ?? params)
            result = true
        case "deleteRun":
            store.deleteRun(id: string("id") ?? "")
            result = true
        case "listVersions":
            result = store.listVersions(pageId: string("pageId") ?? "")
        case "getVersion":
            result = store.getVersion(id: params["id"] as? Int ?? 0) ?? NSNull()
        case "snapshot":
            store.snapshot(pageId: string("pageId") ?? "")
            result = true
        case "listTrash":
            result = store.listTrash()
        case "restorePage":
            store.restorePage(id: string("id") ?? "")
            result = true
        case "backupNow":
            result = store.backup(force: true)?.path ?? NSNull()
        case "revealBackups":
            NSWorkspace.shared.open(store.directory.appendingPathComponent("backups", isDirectory: true))
            result = true
        case "runCode":
            app.runCode(language: string("language") ?? "python", code: string("code") ?? "") { output in
                replyHandler(Self.json(output), nil)
            }
            return
        case "exportDocument":
            app.exportDocument(format: string("format") ?? "pdf", title: string("title") ?? "", html: string("html") ?? "",
                               markdown: string("markdown") ?? "", destination: string("destination") ?? "ask") { path in
                replyHandler(Self.json(path ?? NSNull()), nil)
            }
            return
        case "hasOneDrive":
            result = Exporter.oneDrive != nil
        case "copyRichHTML":
            app.copyRichHTML(html: string("html") ?? "", plain: string("plain") ?? "")
            result = true
        case "openURL":
            if let url = URL(string: string("url") ?? ""), ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
            result = true
        case "setInlinePredictions":
            UserDefaults.standard.set(string("mode"), forKey: "pref.prediction")
            result = true
        case "corpus":
            result = store.corpus(rootId: string("rootId"))
        case "addTask":
            result = store.addTask(pageId: string("pageId"), text: string("text") ?? "")
        case "getPref":
            result = UserDefaults.standard.string(forKey: "pref." + (string("key") ?? "")) ?? NSNull()
        case "setPref":
            UserDefaults.standard.set(string("value"), forKey: "pref." + (string("key") ?? ""))
            result = true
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
