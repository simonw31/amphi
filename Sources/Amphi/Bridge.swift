import AVFoundation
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
        case "backlinks":
            result = store.backlinks(id: string("id") ?? "")
        case "pageTexts":
            // Texte brut de toutes les pages, pour les détections (échéances, points d'examen).
            result = store.pageTexts()
        case "getPage":
            result = store.getPage(id: string("id") ?? "") ?? NSNull()
        case "createPage":
            result = store.createPage(parentId: string("parentId"), title: string("title") ?? "",
                                      icon: string("icon") ?? "", content: string("content") ?? "",
                                      view: string("view") ?? "doc")
        case "savePage":
            guard let id = string("id") else { return replyHandler(nil, "id manquant") }
            guard store.savePage(id: id, title: string("title") ?? "", icon: string("icon") ?? "",
                                 content: string("content") ?? "", plain: string("plain") ?? "") else {
                return replyHandler(nil, "Enregistrement impossible")
            }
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
        case "restoreFile":
            store.restoreFile(id: string("id") ?? "")
            result = true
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
        case "pdfTool":
            app.pdfTool(string("tool") ?? "none", color: string("color") ?? "yellow")
            result = true
        case "pdfAddNote":
            app.pdfAddNote(string("text") ?? "")
            result = true
        case "pdfMarks":
            result = app.pdfMarks(id: string("id") ?? "")
        case "hidePDF":
            app.hidePDF()
            result = true
        case "pdfGoTo":
            app.pdfGoTo(page: params["page"] as? Int ?? 1)
            result = true
        case "pdfAnchor":
            result = app.pdfAnchor()
        case "allFiles":
            result = store.allFiles()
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
            // Texte en direct : au plus ~12 envois par seconde vers l'interface.
            var lastSent = Date.distantPast
            var lastText = ""
            let progress: (AgentRunner.Progress) -> Void = { [weak app] step in
                DispatchQueue.main.async {
                    switch step {
                    case .step(let name):
                        app?.emit(["type": "agentProgress", "id": id, "step": name])
                    case .text(let text):
                        lastText = text
                        guard Date().timeIntervalSince(lastSent) > 0.08 else {
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.09) {
                                guard lastText == text, Date().timeIntervalSince(lastSent) > 0.08 else { return }
                                lastSent = Date()
                                app?.emit(["type": "agentProgress", "id": id, "text": text])
                            }
                            return
                        }
                        lastSent = Date()
                        app?.emit(["type": "agentProgress", "id": id, "text": text])
                    }
                }
            }
            var chosen = AgentRunner.chosenModel(for: engine)
            // Une tâche courte (formule dessinée…) peut demander un effort précis, plus rapide que le réglage général.
            if let effort = string("effort"), ["low", "medium", "high"].contains(effort) { chosen.effort = effort }
            app.agents?.run(id: id, engine: engine, system: string("system") ?? "", prompt: prompt,
                            images: attach ? images : [], web: params["web"] as? Bool ?? false,
                            model: chosen.model, effort: chosen.effort, onProgress: progress) { [weak app] outcome in
                switch outcome {
                case .success(let text):
                    app?.emit(["type": "agentDone", "id": id, "ok": true, "text": text])
                case .failure(let error):
                    app?.emit(["type": "agentDone", "id": id, "ok": false, "error": error.message, "code": error.code])
                }
            }
            result = true
        case "playSound":
            UISounds.play(string("name") ?? "")
            result = true
        case "agentModels":
            result = AgentRunner.catalog()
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
        // MARK: Enregistrement du cours
        case "recStart":
            guard #available(macOS 26.0, *) else { return replyHandler(nil, "L'enregistrement du cours demande macOS 26.") }
            let recorder = (app.recorder as? LectureRecorder) ?? LectureRecorder()
            app.recorder = recorder
            guard recorder.state == .idle else { return replyHandler(nil, "Un enregistrement est déjà en cours.") }
            let pageId = string("pageId")
            let created = store.createRecording(pageId: pageId, title: string("title") ?? "Cours")
            recorder.onEvent = { [weak app] event in app?.emit(event) }
            recorder.onSegments = { [weak store] segments, duration in store?.saveRecordingProgress(id: created.id, duration: duration, segments: segments) }
            Task { @MainActor in
                do {
                    try await recorder.start(id: created.id, url: created.url)
                    replyHandler(Self.json(["id": created.id, "fileId": created.fileId]), nil)
                } catch {
                    store.deleteRecording(id: created.id)
                    replyHandler(nil, error.localizedDescription)
                }
            }
            return
        // MARK: Import par lot (dossier préparé, lu une fois)
        case "bundleManifest":
            guard let dir = app.importBundleDirectory,
                  let text = try? String(contentsOf: dir.appendingPathComponent("manifest.json"), encoding: .utf8) else { result = NSNull(); break }
            result = text
        case "bundleFile":
            // Seulement un nom de fichier du dossier de l'import, jamais un chemin.
            guard let dir = app.importBundleDirectory, let name = string("name"), !name.contains("/"), !name.contains("..") else { result = NSNull(); break }
            result = (try? String(contentsOf: dir.appendingPathComponent(name), encoding: .utf8)) ?? NSNull()
        case "bundleDone":
            guard let dir = app.importBundleDirectory else { result = false; break }
            try? (string("report") ?? "{}").write(to: dir.appendingPathComponent("report.json"), atomically: true, encoding: .utf8)
            // L'import ne se relance pas au prochain démarrage.
            try? FileManager.default.moveItem(at: dir.appendingPathComponent("manifest.json"), to: dir.appendingPathComponent("manifest.done.json"))
            Log.info("Import par lot terminé")
            result = true

        // MARK: Import OneNote (Microsoft Graph)
        case "onenoteTree":
            let token = string("token") ?? ""
            Task { @MainActor in
                do { replyHandler(Self.json(try await app.onenote.tree(token: token)), nil) } catch { replyHandler(nil, error.localizedDescription) }
            }
            return
        case "onenotePage":
            let token = string("token") ?? "", id = string("id") ?? "", amphiPageId = string("pageId") ?? ""
            Task { @MainActor in
                do { replyHandler(Self.json(try await app.onenote.page(id: id, token: token, amphiPageId: amphiPageId, app: app)), nil) } catch { replyHandler(nil, error.localizedDescription) }
            }
            return
        case "requestMic":
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                DispatchQueue.main.async { replyHandler(Self.json(granted), nil) }
            }
            return
        case "micStatus":
            switch AVCaptureDevice.authorizationStatus(for: .audio) {
            case .authorized: result = "granted"
            case .denied, .restricted: result = "denied"
            default: result = "unknown"
            }
        case "recPause":
            if #available(macOS 26.0, *) { (app.recorder as? LectureRecorder)?.pause() }
            result = true
        case "recResume":
            if #available(macOS 26.0, *) { try? (app.recorder as? LectureRecorder)?.resume() }
            result = true
        case "recStop":
            app.stopRecording { info in replyHandler(Self.json(info ?? NSNull()), nil) }
            return
        case "recStatus":
            if #available(macOS 26.0, *), let recorder = app.recorder as? LectureRecorder {
                result = ["state": recorder.state.rawValue, "id": (recorder.recordingId as Any?) ?? NSNull(), "time": recorder.seconds, "available": true]
            } else if #available(macOS 26.0, *) {
                result = ["state": "idle", "available": true]
            } else {
                result = ["state": "idle", "available": false]
            }
        case "listRecordings":
            result = store.listRecordings(pageId: string("pageId") ?? "")
        case "getRecording":
            result = store.getRecording(id: string("id") ?? "") ?? NSNull()
        case "saveRecordingMarks":
            store.saveRecordingMarks(id: string("id") ?? "", marks: string("marks") ?? "{}")
            result = true
        case "deleteRecording":
            store.deleteRecording(id: string("id") ?? "")
            result = true
        case "playRecording":
            guard let id = string("id"), let url = store.recordingFileURL(id: id) else { return replyHandler(nil, "Enregistrement introuvable") }
            app.player.onEvent = { [weak app] event in app?.emit(event) }
            do {
                try app.player.play(id: id, url: url, at: params["at"] as? Double, rate: Float(params["rate"] as? Double ?? 1))
                result = true
            } catch {
                return replyHandler(nil, "Lecture impossible : \(error.localizedDescription)")
            }
        case "pausePlayback":
            app.player.pause()
            result = true
        case "seekPlayback":
            app.player.seek(params["at"] as? Double ?? 0)
            result = true
        case "remoteBackupStatus":
            result = app.remoteBackup?.status ?? ["configured": false]
        case "remoteBackupNow":
            guard let remote = app.remoteBackup else { return replyHandler(Self.json(false), nil) }
            remote.sync { ok in replyHandler(Self.json(["ok": ok, "status": remote.status]), nil) }
            return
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
            let added = store.addTask(pageId: string("pageId"), text: string("text") ?? "")
            guard !added.isEmpty else { return replyHandler(nil, "Impossible d'ajouter une tâche à cette page") }
            result = added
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
