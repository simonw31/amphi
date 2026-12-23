import AppKit
import Carbon.HIToolbox
import PDFKit
import UniformTypeIdentifiers
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation, WKNavigationDelegate, WKUIDelegate {
    var store: Store?
    var agents: AgentRunner?
    var remoteBackup: RemoteBackup?
    var airDrop: AirDropWatcher?
    /// LectureRecorder (macOS 26) ; typé AnyObject pour garder la compatibilité macOS 13.
    var recorder: AnyObject?
    let player = RecordingPlayer()
    let onenote = OneNoteImporter()
    var currentPageId: String?

    private var window: NSWindow!
    private var webView: EditorWebView!
    private let bridge = Bridge()
    private var importMenuItem: NSMenuItem?
    private let menuAnchor = NSView()
    private var insertMenu: NSMenu?
    private let preview = PreviewOverlay()
    private let quickLook = QuickLookController()
    private var contentContainer: NSView?
    private let processingQueue = DispatchQueue(label: "amphi.images", qos: .userInitiated)

    private var straightenSlides: Bool {
        get { UserDefaults.standard.object(forKey: "straightenSlides") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "straightenSlides") }
    }

    // MARK: - Lancement

    private var quickSearchHotKey: HotKey?
    private let exporter = Exporter()
    let google = GoogleDrive()
    /// Fichiers créés par l'interface (export du tableau blanc) en cours d'écriture : copie temporaire et nom proposé.
    private var downloads: [WKDownload: (file: URL, name: String)] = [:]

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Correcteur de macOS (comme Pages) actif par défaut : orthographe, grammaire, correction automatique.
        UserDefaults.standard.register(defaults: [
            "WebContinuousSpellCheckingEnabled": true,
            "WebGrammarCheckingEnabled": true,
            "WebAutomaticSpellingCorrectionEnabled": true,
            "WebAutomaticTextReplacementEnabled": true,
            "WebAutomaticQuoteSubstitutionEnabled": true,
            "WebAutomaticDashSubstitutionEnabled": true,
            "NSAllowsInlinePredictions": true,
        ])
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            store = try Store()
        } catch {
            let alert = NSAlert()
            alert.messageText = "Impossible d'ouvrir la base de notes"
            alert.informativeText = "\(error)"
            alert.runModal()
            NSApp.terminate(nil)
            return
        }
        agents = AgentRunner(directory: store!.directory, assetsDirectory: store!.assetsDirectory)
        buildMenu()
        buildWindow()
        detectAgents()
        // Sauvegarde du jour de la base (une copie par jour, 21 jours gardés), un peu après le lancement,
        // hors du fil principal : sur une grosse base, elle figerait la frappe.
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 20) { [store] in _ = store?.backup() }
        // Copie sur le serveur de sauvegarde : peu après le lancement, puis toutes les deux heures.
        remoteBackup = RemoteBackup(store: store!)
        remoteBackup?.start()
        // Plan B pour les photos : celles reçues par AirDrop s'insèrent au curseur.
        airDrop = AirDropWatcher { [weak self] image in self?.handleIncomingPhoto(image, isScan: false) }
        airDrop?.start()
        // Autotest : AMPHI_SELFTEST=<dossier> exécute du Python et du R et exporte un PDF et un .docx dans ce dossier.
        if let folder = ProcessInfo.processInfo.environment["AMPHI_SELFTEST"] {
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.selfTest(URL(fileURLWithPath: folder)) }
        }
        if let folder = ProcessInfo.processInfo.environment["AMPHI_SELFTEST_EXPORT"] {
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
                self?.emit(["type": "selfTestExport", "folder": folder])
            }
        }
        if ProcessInfo.processInfo.environment["AMPHI_SELFTEST_PASTE"] != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.pasteSelfTest() }
        }
        // ⌃⌥Espace, depuis n'importe quelle app : recherche rapide dans Amphi.
        quickSearchHotKey = HotKey(keyCode: UInt32(kVK_Space), modifiers: UInt32(controlKey | optionKey)) { [weak self] in
            NSApp.activate(ignoringOtherApps: true)
            self?.window.makeKeyAndOrderFront(nil)
            self?.emit(["type": "command", "name": "quickSearch"])
        }
        NSApp.activate(ignoringOtherApps: true)
        Log.info("Amphi lancé")
        // Diagnostic : AMPHI_DEBUG_PHOTO_MENU=1 ouvre le menu iPhone, le décrit dans le journal et le referme.
        if debugPhotoMenu {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.showPhotoMenu(nil) }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    /// Termine proprement un enregistrement en cours (fichier audio fermé, transcription enregistrée).
    func stopRecording(completion: @escaping ([String: Any]?) -> Void) {
        guard #available(macOS 26.0, *), let recorder = recorder as? LectureRecorder, let id = recorder.recordingId else { return completion(nil) }
        Task { @MainActor in
            let (segments, duration) = await recorder.stop()
            self.store?.finishRecording(id: id, duration: duration, segments: segments)
            completion(["id": id, "duration": duration, "segments": segments.count])
        }
    }

    /// Avant de quitter : l'interface enregistre tout (3 s au plus), puis la base est écrite et sauvegardée.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if #available(macOS 26.0, *), let recorder = recorder as? LectureRecorder, recorder.recordingId != nil {
            // Un cours en train d'être enregistré : on le termine d'abord, puis on quitte normalement.
            stopRecording { _ in NSApp.terminate(nil) }
            return .terminateCancel
        }
        guard let webView else { return .terminateNow }
        var answered = false
        let finish = { [weak self] in
            guard !answered else { return }
            answered = true
            // Annotations d'un PDF encore en attente d'écriture (une seconde après la dernière).
            self?.preview.close()
            self?.store?.backup()
            self?.store?.checkpoint()
            self?.remoteBackup?.sync(detached: true)
            Log.info("Fermeture : tout est enregistré")
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        webView.callAsyncJavaScript("return window.amphiFlush ? await window.amphiFlush() : true", arguments: [:], in: nil, in: .page) { _ in
            finish()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { finish() }
        return .terminateLater
    }

    func applicationWillResignActive(_ notification: Notification) {
        webView?.evaluateJavaScript("window.amphiFlush && window.amphiFlush()")
    }

    private func buildWindow() {
        let config = WKWebViewConfiguration()
        // Prédiction du mot suivant de macOS (texte grisé, Tab pour accepter), si activée dans les réglages d'Amphi.
        if #available(macOS 14.0, *) {
            config.allowsInlinePredictions = UserDefaults.standard.string(forKey: "pref.prediction") == "macos"
        }
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        let schemeHandler = SchemeHandler(webRoot: webRoot, assetsRoot: store!.assetsDirectory)
        schemeHandler.fileURL = { [weak self] id in self?.store?.fileURL(id: id) }
        schemeHandler.thumbsRoot = store!.thumbsDirectory
        config.setURLSchemeHandler(schemeHandler, forURLScheme: SchemeHandler.scheme)
        exporter.configure = { $0.setURLSchemeHandler(schemeHandler, forURLScheme: SchemeHandler.scheme) }
        bridge.app = self
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "amphi")
        // Les erreurs JavaScript finissent dans ~/Library/Logs/Amphi.log.
        config.userContentController.addUserScript(WKUserScript(source: """
            window.addEventListener("error", e => webkit.messageHandlers.amphi.postMessage({method: "log", params: {message: "JS: " + e.message + " @" + e.filename + ":" + e.lineno}}));
            window.addEventListener("unhandledrejection", e => webkit.messageHandlers.amphi.postMessage({method: "log", params: {message: "JS (promesse): " + (e.reason && e.reason.message || e.reason)}}));
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        webView = EditorWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = false
        webView.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) { webView.isInspectable = true }
        webView.quickLook = quickLook
        webView.richPaste = { [weak self] in self?.handleRichPaste() ?? false }
        webView.onImage = { [weak self] image, isScan in self?.handleIncomingPhoto(image, isScan: isScan) }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        // Swift garde déjà la fenêtre : sans ça, la fermer la libérerait une fois de trop (plantage avant l'enregistrement).
        window.isReleasedWhenClosed = false
        window.title = "Amphi"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.minSize = NSSize(width: 640, height: 420)
        window.backgroundColor = NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                ? NSColor(srgbRed: 0.024, green: 0.024, blue: 0.027, alpha: 1) : NSColor(srgbRed: 0.96, green: 0.96, blue: 0.953, alpha: 1)
        }

        let container = NSView()
        webView.translatesAutoresizingMaskIntoConstraints = false
        let strip = DragStripView()
        strip.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        container.addSubview(strip)
        container.addSubview(menuAnchor)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            webView.topAnchor.constraint(equalTo: container.topAnchor),
            webView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            strip.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 80),
            strip.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            strip.topAnchor.constraint(equalTo: container.topAnchor),
            strip.heightAnchor.constraint(equalToConstant: 8),
        ])
        window.contentView = container
        contentContainer = container
        window.setFrameAutosaveName("AmphiMainWindow")
        if !window.setFrameUsingName("AmphiMainWindow") { window.center() }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)

        // AMPHI_DEV_URL=http://localhost:5173 pour développer l'interface avec rechargement à chaud.
        if let dev = ProcessInfo.processInfo.environment["AMPHI_DEV_URL"], let url = URL(string: dev) {
            webView.load(URLRequest(url: url))
        } else {
            webView.load(URLRequest(url: URL(string: "\(SchemeHandler.scheme)://app/index.html")!))
        }
    }

    // MARK: - Menus

    private func buildMenu() {
        let main = NSMenu()

        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "À propos d'Amphi", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(command("Réglages…", "settings", key: ","))
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Ouvrir le dossier des données", action: #selector(revealData(_:)), keyEquivalent: "")
        appMenu.addItem(withTitle: "Ouvrir les notes en Markdown", action: #selector(revealMarkdown(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Masquer Amphi", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Masquer les autres", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quitter Amphi", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        add(appMenu, title: "Amphi", to: main)

        let file = NSMenu(title: "Fichier")
        file.addItem(command("Nouvelle page", "newPage", key: "n"))
        file.addItem(command("Nouvelle sous-page", "newSubpage", key: "n", modifiers: [.command, .shift]))
        file.addItem(command("Nouveau dossier", "newFolder", key: "n", modifiers: [.command, .option]))
        file.addItem(command("Importer des fichiers…", "importFiles", key: "i", modifiers: [.command, .shift]))
        file.addItem(command("Importer comme page (PDF, Word, OneNote, Pages…)…", "importAsPage", key: "o", modifiers: [.command, .shift]))
        file.addItem(.separator())
        file.addItem(command("Palette de commandes…", "palette", key: "k"))
        file.addItem(command("Recherche rapide (web et notes)…", "quickSearch", key: " ", modifiers: [.command, .shift]))
        file.addItem(command("Nouvelle tâche…", "newTask", key: "t", modifiers: [.command, .option]))
        file.addItem(command("Aller à une page…", "palette", key: "p"))
        file.addItem(.separator())
        file.addItem(command("Supprimer la page", "deletePage", key: ""))
        file.addItem(.separator())
        let export = NSMenu(title: "Exporter")
        export.addItem(command("Partager (Google Docs, lien pour les amis)…", "share", key: "s", modifiers: [.command, .option]))
        export.addItem(.separator())
        export.addItem(command("PDF…", "exportPdf", key: "e", modifiers: [.command, .control]))
        export.addItem(command("Word (.docx)…", "exportDocx", key: ""))
        export.addItem(command("Word dans OneDrive", "exportOneDrive", key: ""))
        export.addItem(command("Google Docs (copier et ouvrir)", "exportGoogle", key: ""))
        export.addItem(command("Markdown…", "exportMd", key: ""))
        export.addItem(command("Page web (HTML)…", "exportHtml", key: ""))
        add(export, title: "Exporter", to: file)
        file.addItem(command("Historique de la page…", "history", key: "y", modifiers: [.command, .option]))
        file.addItem(command("Corbeille", "trash", key: ""))
        file.addItem(.separator())
        file.addItem(withTitle: "Fermer la fenêtre", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        add(file, title: "Fichier", to: main)

        let edit = NSMenu(title: "Édition")
        edit.addItem(withTitle: "Annuler", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Rétablir", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Couper", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copier", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Coller", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        let pastePlain = edit.addItem(withTitle: "Coller sans mise en forme", action: #selector(NSTextView.pasteAsPlainText(_:)), keyEquivalent: "v")
        pastePlain.keyEquivalentModifierMask = [.command, .option, .shift]
        edit.addItem(withTitle: "Tout sélectionner", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        let spelling = NSMenu(title: "Orthographe et grammaire")
        spelling.addItem(withTitle: "Afficher l'orthographe et la grammaire", action: #selector(NSText.showGuessPanel(_:)), keyEquivalent: ":")
        spelling.addItem(withTitle: "Vérifier le document maintenant", action: #selector(NSText.checkSpelling(_:)), keyEquivalent: ";")
        spelling.addItem(.separator())
        spelling.addItem(withTitle: "Vérifier l'orthographe lors de la frappe", action: #selector(NSTextView.toggleContinuousSpellChecking(_:)), keyEquivalent: "")
        spelling.addItem(withTitle: "Vérifier la grammaire avec l'orthographe", action: #selector(NSTextView.toggleGrammarChecking(_:)), keyEquivalent: "")
        spelling.addItem(withTitle: "Corriger l'orthographe automatiquement", action: #selector(NSTextView.toggleAutomaticSpellingCorrection(_:)), keyEquivalent: "")
        spelling.addItem(.separator())
        spelling.addItem(command("Corriger toute la page avec l'IA", "fixPage", key: "k", modifiers: [.command, .option]))
        add(spelling, title: "Orthographe et grammaire", to: edit)
        let substitutions = NSMenu(title: "Substitutions")
        substitutions.addItem(withTitle: "Guillemets intelligents", action: #selector(NSTextView.toggleAutomaticQuoteSubstitution(_:)), keyEquivalent: "")
        substitutions.addItem(withTitle: "Tirets intelligents", action: #selector(NSTextView.toggleAutomaticDashSubstitution(_:)), keyEquivalent: "")
        substitutions.addItem(withTitle: "Remplacement de texte", action: #selector(NSTextView.toggleAutomaticTextReplacement(_:)), keyEquivalent: "")
        add(substitutions, title: "Substitutions", to: edit)
        add(edit, title: "Édition", to: main)

        let insert = NSMenu(title: "Insertion")
        insert.delegate = self
        insertMenu = insert
        let photo = insert.addItem(withTitle: "Photo de la diapo (iPhone)", action: #selector(takeSlidePhoto(_:)), keyEquivalent: "p")
        photo.keyEquivalentModifierMask = [.command, .shift]
        photo.target = self
        let chooser = insert.addItem(withTitle: "Choisir l'appareil…", action: #selector(showPhotoMenu(_:)), keyEquivalent: "p")
        chooser.keyEquivalentModifierMask = [.command, .option]
        chooser.target = self
        insert.addItem(command("Enregistrer le cours", "record", key: "r", modifiers: [.command, .option]))
        insert.addItem(command("Formule à la main…", "drawMath", key: "m", modifiers: [.command, .shift]))
        insert.addItem(.separator())
        // Le système remplit lui-même ce sous-menu avec les iPhone/iPad disponibles.
        let importItem = NSMenuItem(title: "Importer depuis l'iPhone", action: nil, keyEquivalent: "")
        importItem.identifier = NSMenuItem.importFromDeviceIdentifier
        insert.addItem(importItem)
        importMenuItem = importItem
        insert.addItem(.separator())
        let straighten = insert.addItem(withTitle: "Redresser automatiquement les diapos", action: #selector(toggleStraighten(_:)), keyEquivalent: "")
        straighten.target = self
        let airDropItem = insert.addItem(withTitle: "Insérer les photos reçues par AirDrop", action: #selector(toggleAirDrop(_:)), keyEquivalent: "")
        airDropItem.target = self
        add(insert, title: "Insertion", to: main)

        let ai = NSMenu(title: "IA")
        ai.addItem(command("Agent sur le bloc…", "aiBlock", key: "j"))
        ai.addItem(command("Prompt personnalisé sur le bloc…", "aiCustom", key: "j", modifiers: [.command, .shift]))
        ai.addItem(.separator())
        ai.addItem(command("Transcrire l'image", "transcribe", key: "e", modifiers: [.command, .shift]))
        ai.addItem(command("Texte brut de l'image (instantané)", "transcribeRaw", key: "e", modifiers: [.command, .option]))
        ai.addItem(command("Transcrire automatiquement les images collées", "toggleAutoTranscribe", key: ""))
        ai.addItem(command("Bloc → graphique", "aiChart", key: ""))
        ai.addItem(command("Mettre en forme la page", "formatPage", key: "f", modifiers: [.command, .option]))
        ai.addItem(.separator())
        ai.addItem(command("Fiche de révision de la page", "aiSheet", key: ""))
        ai.addItem(command("Quiz sur la page", "aiQuiz", key: ""))
        ai.addItem(command("Flashcards de la page", "aiCards", key: ""))
        ai.addItem(command("Diapos de la page → notes", "aiSlides", key: ""))
        ai.addItem(.separator())
        ai.addItem(command("Utiliser Claude", "engineClaude", key: ""))
        ai.addItem(command("Utiliser Codex", "engineCodex", key: ""))
        ai.addItem(withTitle: "Revérifier Claude et Codex", action: #selector(redetect(_:)), keyEquivalent: "").target = self
        add(ai, title: "IA", to: main)

        let study = NSMenu(title: "Révision")
        study.addItem(command("Planning", "planning", key: "l", modifiers: [.command, .shift]))
        study.addItem(command("Agents (questions, synthèses, plusieurs fichiers)", "agents", key: "a", modifiers: [.command, .shift]))
        study.addItem(.separator())
        study.addItem(command("Réviser les flashcards", "review", key: "r", modifiers: [.command, .shift]))
        study.addItem(command("Quiz de la page", "openQuiz", key: ""))
        study.addItem(command("Tâches", "tasks", key: "t", modifiers: [.command, .shift]))
        add(study, title: "Révision", to: main)

        let view = NSMenu(title: "Présentation")
        view.addItem(command("Afficher/masquer la barre latérale", "toggleSidebar", key: "s", modifiers: [.command, .control]))
        view.addItem(command("Mode amphi", "focusMode", key: "f", modifiers: [.command, .shift]))
        view.addItem(command("Afficher en dossier / en document", "toggleView", key: "d", modifiers: [.command, .shift]))
        view.addItem(command("Mise en page (feuilles A4)", "toggleSheet", key: "l", modifiers: [.command, .option]))
        view.addItem(command("Ouvrir à côté (écran divisé)…", "openSide", key: "o", modifiers: [.command, .option]))
        view.addItem(command("Fermer le volet de droite", "closeSide", key: "w", modifiers: [.command, .option]))
        view.addItem(command("Accueil", "home", key: "h", modifiers: [.command, .shift]))
        view.addItem(.separator())
        view.addItem(withTitle: "Agrandir le texte", action: #selector(zoomIn(_:)), keyEquivalent: "+").target = self
        view.addItem(withTitle: "Réduire le texte", action: #selector(zoomOut(_:)), keyEquivalent: "-").target = self
        view.addItem(withTitle: "Taille réelle", action: #selector(zoomReset(_:)), keyEquivalent: "0").target = self
        view.addItem(.separator())
        let fullScreen = view.addItem(withTitle: "Plein écran", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        add(view, title: "Présentation", to: main)

        let go = NSMenu(title: "Aller")
        go.addItem(command("Page précédente", "back", key: "["))
        go.addItem(command("Page suivante", "forward", key: "]"))
        add(go, title: "Aller", to: main)

        let windowMenu = NSMenu(title: "Fenêtre")
        windowMenu.addItem(withTitle: "Placer dans le Dock", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Réduire/agrandir", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        add(windowMenu, title: "Fenêtre", to: main)
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = main
    }

    private func add(_ menu: NSMenu, title: String, to main: NSMenu) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = menu
        main.addItem(item)
    }

    /// Élément de menu qui transmet une commande à l'interface web.
    private func command(_ title: String, _ name: String, key: String,
                         modifiers: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(sendCommand(_:)), keyEquivalent: key)
        item.keyEquivalentModifierMask = modifiers
        item.representedObject = name
        item.target = self
        return item
    }

    @objc private func sendCommand(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        emit(["type": "command", "name": name])
    }

    @objc private func toggleStraighten(_ sender: NSMenuItem) { straightenSlides.toggle() }
    @objc private func toggleAirDrop(_ sender: NSMenuItem) { airDrop?.isEnabled.toggle() }
    @objc private func zoomIn(_ sender: Any?) { webView.pageZoom = min(webView.pageZoom + 0.1, 2) }
    @objc private func zoomOut(_ sender: Any?) { webView.pageZoom = max(webView.pageZoom - 0.1, 0.6) }
    @objc private func zoomReset(_ sender: Any?) { webView.pageZoom = 1 }
    @objc private func redetect(_ sender: Any?) { detectAgents() }
    @objc private func revealMarkdown(_ sender: Any?) {
        if let directory = store?.markdownDirectory { NSWorkspace.shared.open(directory) }
    }
    @objc private func revealData(_ sender: Any?) {
        if let directory = store?.directory { NSWorkspace.shared.activateFileViewerSelecting([directory]) }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(toggleStraighten(_:)) { item.state = straightenSlides ? .on : .off }
        if item.action == #selector(toggleAirDrop(_:)) { item.state = airDrop?.isEnabled == true ? .on : .off }
        return true
    }

    func detectAgents() {
        agents?.detect { [weak self] status in
            self?.emit(["type": "agentStatus", "status": status.json])
            // Diagnostic : AMPHI_DEBUG_AGENT=codex|claude lance une petite tâche et note le résultat.
            if let name = ProcessInfo.processInfo.environment["AMPHI_DEBUG_AGENT"],
               let engine = AgentRunner.Engine(rawValue: name) {
                self?.agents?.run(id: "debug", engine: engine, system: "Réponds uniquement avec le texte demandé.",
                                  prompt: "Reformule en une phrase : le bfr c'est ce que la boite doit financer pour tourner", images: []) { result in
                    switch result {
                    case .success(let text): Log.info("Test agent \(name) OK : \(text)")
                    case .failure(let error): Log.info("Test agent \(name) KO : \(error.message)")
                    }
                }
            }
        }
    }

    /// Envoie un événement à l'interface : `window.amphiNative(objet)`.
    func emit(_ event: [String: Any]) {
        // L'enregistreur de cours change d'état hors du fil principal ; la WebView n'accepte que celui-ci.
        guard Thread.isMainThread else {
            DispatchQueue.main.async { [weak self] in self?.emit(event) }
            return
        }
        let json = Bridge.json(event)
        webView.evaluateJavaScript("window.amphiNative && window.amphiNative(\(json).v)")
    }

    // MARK: - Photo depuis l'iPhone

    /// ⌘⇧P : ouvre le menu iPhone et y choisit tout seul « Prendre une photo ».
    @objc func takeSlidePhoto(_ sender: Any?) {
        popUpPhotoMenu(autoTakePhoto: true)
    }

    /// ⌥⌘P : même menu, mais on choisit soi-même (autre appareil, scan de document, croquis).
    @objc func showPhotoMenu(_ sender: Any?) {
        popUpPhotoMenu(autoTakePhoto: false)
    }

    private var photoMenu: NSMenu?
    private var autoTakePhoto = false
    private let debugPhotoMenu = ProcessInfo.processInfo.environment["AMPHI_DEBUG_PHOTO_MENU"] != nil

    /// Le système remplit le menu au moment où il s'ouvre : on l'ouvre donc sous le curseur de texte.
    private func popUpPhotoMenu(autoTakePhoto: Bool) {
        window.makeFirstResponder(webView)
        webView.evaluateJavaScript("window.amphiCaretRect ? JSON.stringify(window.amphiCaretRect()) : null") { [weak self] value, _ in
            guard let self else { return }
            var point = NSPoint(x: self.webView.bounds.midX - 120, y: self.webView.bounds.midY)
            if let string = value as? String, let data = string.data(using: .utf8),
               let rect = try? JSONSerialization.jsonObject(with: data) as? [String: Double],
               let x = rect["x"], let bottom = rect["bottom"] {
                let zoom = self.webView.pageZoom
                let y = bottom * zoom + 6
                point = NSPoint(x: x * zoom, y: self.webView.isFlipped ? y : self.webView.bounds.height - y)
            }
            // On ouvre le vrai menu « Insertion » (celui de la barre des menus, que macOS sait remplir)
            // sous le curseur, positionné sur « Importer depuis l'iPhone ».
            guard let menu = self.insertMenu else { return }
            self.photoMenu = menu
            self.autoTakePhoto = autoTakePhoto
            menu.popUp(positioning: self.importMenuItem, at: point, in: self.webView)
            self.photoMenu = nil
        }
    }

    private static func describe(_ menu: NSMenu, depth: Int = 0) -> String {
        menu.items.map { item in
            let line = String(repeating: "  ", count: depth) + "\(item.title)[\(item.isEnabled ? "on" : "off")]"
            return item.submenu.map { line + "\n" + describe($0, depth: depth + 1) } ?? line
        }.joined(separator: "\n")
    }

    /// Cherche « Prendre une photo » dans le menu et ses sous-menus.
    private static func findTakePhoto(in menu: NSMenu) -> (NSMenu, Int)? {
        let titles = ["prendre une photo", "take photo"]
        for (index, item) in menu.items.enumerated() {
            let title = item.title.lowercased().trimmingCharacters(in: .whitespaces)
            if item.isEnabled, titles.contains(title) { return (menu, index) }
            if let submenu = item.submenu, let found = findTakePhoto(in: submenu) { return found }
        }
        return nil
    }

    func handleIncomingPhoto(_ image: CGImage, isScan: Bool) {
        let pageId = currentPageId
        let straighten = straightenSlides && !isScan
        emit(["type": "photoIncoming"])
        processingQueue.async { [weak self] in
            guard let result = ImageProcessor.prepare(image, straighten: straighten) else {
                Log.info("Échec de la préparation de la photo")
                return
            }
            DispatchQueue.main.async {
                guard let self, let url = self.saveImage(result.jpeg, original: result.original, pageId: pageId) else { return }
                self.emit(["type": "insertImage", "url": url, "pageId": pageId ?? NSNull(), "straightened": result.straightened])
            }
        }
    }

    /// Image collée ou glissée dans l'éditeur.
    func importImageData(_ data: Data, pageId: String?, completion: @escaping (String?) -> Void) {
        processingQueue.async { [weak self] in
            guard let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                      kCGImageSourceCreateThumbnailFromImageAlways: true,
                      kCGImageSourceCreateThumbnailWithTransform: true,
                      kCGImageSourceThumbnailMaxPixelSize: 4032,
                  ] as CFDictionary),
                  let result = ImageProcessor.prepare(image, straighten: false) else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            DispatchQueue.main.async {
                completion(self?.saveImage(result.jpeg, original: nil, pageId: pageId))
            }
        }
    }

    /// Enregistre l'image, puis lance la lecture du texte en arrière-plan pour la recherche.
    private func saveImage(_ jpeg: Data, original: Data?, pageId: String?, ext: String = "jpg") -> String? {
        guard let store else { return nil }
        let id = UUID().uuidString.lowercased()
        let file = "\(id).\(ext)"
        do {
            try jpeg.write(to: store.assetsDirectory.appendingPathComponent(file))
            if let original {
                try original.write(to: store.assetsDirectory.appendingPathComponent("\(id)-original.jpg"))
            }
        } catch {
            Log.info("Écriture de l'image impossible : \(error)")
            return nil
        }
        store.addAsset(id: id, pageId: pageId, file: file)
        processingQueue.async { [weak self] in
            let text = ImageProcessor.recognizeText(in: jpeg)
            DispatchQueue.main.async {
                self?.store?.setOCR(assetId: id, text: text)
                Log.info("OCR terminé (\(text.count) caractères)")
            }
        }
        return "\(SchemeHandler.scheme)://asset/\(file)"
    }

    // MARK: - Fichiers

    func importFilesWithPanel(pageId: String?, completion: @escaping ([[String: Any]]) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.prompt = "Importer"
        panel.message = "Choisis les fichiers à ranger dans ce dossier (PDF, Word, PowerPoint, images…)"
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let self else { return completion([]) }
            completion(panel.urls.compactMap { self.importFile(at: $0, pageId: pageId) })
        }
    }

    func importFile(at url: URL, pageId: String?) -> [String: Any]? {
        guard let store, let row = try? store.importFile(from: url, pageId: pageId) else { return nil }
        indexFileText(row)
        return row
    }

    func importFileData(_ data: Data, name: String, pageId: String?) -> [String: Any]? {
        guard let store, let row = try? store.addFile(data: data, name: name, pageId: pageId) else { return nil }
        indexFileText(row)
        return row
    }

    /// Le texte des PDF et documents est indexé en arrière-plan pour la recherche.
    private func indexFileText(_ row: [String: Any]) {
        guard let id = row["id"] as? String, let url = store?.fileURL(id: id) else { return }
        processingQueue.async { [weak self] in
            let text = Store.extractText(from: url)
            DispatchQueue.main.async {
                self?.store?.indexFile(id: id, text: text)
                Log.info("Fichier indexé : \(url.lastPathComponent) (\(text.count) caractères)")
            }
        }
    }

    func fileText(id: String, completion: @escaping (String) -> Void) {
        guard let url = store?.fileURL(id: id) else { return completion("") }
        processingQueue.async {
            let text = Store.extractText(from: url)
            DispatchQueue.main.async { completion(text) }
        }
    }

    func openFile(id: String) {
        if let url = store?.fileURL(id: id) { NSWorkspace.shared.open(url) }
    }

    func revealFile(id: String) {
        if let url = store?.fileURL(id: id) { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    }

    func quickLook(ids: [String]) {
        let urls = ids.compactMap { store?.fileURL(id: $0) }
        guard !urls.isEmpty else { return }
        window.makeFirstResponder(webView)
        quickLook.show(urls)
    }

    /// Place l'aperçu natif (PDF, Word, PowerPoint…) sur le rectangle (en points CSS) que l'interface lui réserve.
    /// `id` = fichier rangé ; `path` = fichier temporaire (aperçu d'un export).
    func showPreview(id: String?, path: String?, rect: [String: Double]) {
        let url = id.flatMap { store?.fileURL(id: $0) } ?? path.map { URL(fileURLWithPath: $0) }
        guard let url, let container = contentContainer,
              let x = rect["x"], let y = rect["y"], let width = rect["width"], let height = rect["height"] else { return }
        let zoom = webView.pageZoom
        let flippedY = webView.bounds.height - (y + height) * zoom
        let key = id ?? "\(path ?? "")@\((try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate?.timeIntervalSince1970) ?? 0)"
        if preview.onAnnotationsChanged == nil {
            preview.onAnnotationsChanged = { [weak self] count in
                self?.emit(["type": "pdfMarks", "id": self?.preview.key ?? NSNull(), "count": count])
            }
        }
        preview.show(url: url, key: key, frame: NSRect(x: x * zoom, y: flippedY, width: width * zoom, height: height * zoom),
                     in: container, above: webView)
    }

    func hidePDF() { preview.hide() }

    // MARK: - Annotations PDF

    private static let markColors: [String: NSColor] = [
        "yellow": NSColor(srgbRed: 1, green: 0.84, blue: 0.2, alpha: 0.45),
        "green": NSColor(srgbRed: 0.35, green: 0.85, blue: 0.45, alpha: 0.4),
        "blue": NSColor(srgbRed: 0.35, green: 0.65, blue: 1, alpha: 0.4),
        "pink": NSColor(srgbRed: 1, green: 0.45, blue: 0.7, alpha: 0.4),
    ]

    func pdfTool(_ tool: String, color: String) {
        preview.pdfView.tool = AnnotatingPDFView.Tool(rawValue: tool) ?? .none
        if let c = Self.markColors[color] { preview.pdfView.color = c }
        preview.onAnnotationsChanged = { [weak self] count in
            self?.emit(["type": "pdfMarks", "id": self?.preview.key ?? NSNull(), "count": count])
        }
    }

    func pdfAddNote(_ text: String) { preview.pdfView.addNote(text) }

    /// Surlignages et notes d'un PDF rangé (celui qui est ouvert, ou relu depuis le disque).
    func pdfMarks(id: String) -> [String: Any] {
        if preview.key == id, let document = preview.pdfView.document {
            return ["marks": PDFMarks.extract(from: document), "count": preview.annotationCount]
        }
        guard let url = store?.fileURL(id: id), let document = PDFDocument(url: url) else { return ["marks": [], "count": 0] }
        return ["marks": PDFMarks.extract(from: document)]
    }

    /// Un lien amphi://file/… (bloc fichier dans une note) s'ouvre dans le lecteur de l'app.
    private func openAmphiFile(_ url: URL) -> Bool {
        guard url.scheme == SchemeHandler.scheme, url.host == "file" else { return false }
        emit(["type": "openFile", "id": url.deletingPathExtension().lastPathComponent])
        return true
    }
    func closePDF() { preview.close() }
    func pdfGoTo(page: Int) { preview.goTo(page: page) }
    func pdfAnchor() -> [String: Any] { preview.anchor() }

    func ocrImage(url: String, completion: @escaping (String) -> Void) {
        guard let store, let name = URL(string: url)?.lastPathComponent else { return completion("") }
        let path = store.assetsDirectory.appendingPathComponent(name)
        processingQueue.async {
            let text = (try? Data(contentsOf: path)).map { ImageProcessor.recognizeText(in: $0) } ?? ""
            DispatchQueue.main.async { completion(text) }
        }
    }

    // MARK: - Collage enrichi et import

    /// Enregistre une image collée ou importée (PNG gardé tel quel, le reste en JPEG) et lance l'OCR.
    func saveAsset(_ data: Data, ext: String, pageId: String?) -> String? {
        if ext == "png" || data.starts(with: [0x89, 0x50, 0x4E, 0x47]) {
            guard data.count < 25_000_000 else { return nil }
            return saveImage(data, original: nil, pageId: pageId, ext: "png")
        }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: 2400,
              ] as CFDictionary),
              let result = ImageProcessor.prepare(image, straighten: false) else { return nil }
        return saveImage(result.jpeg, original: nil, pageId: pageId)
    }

    private func handleRichPaste() -> Bool {
        let pasteboard = NSPasteboard.general
        guard PasteConverter.shouldIntercept(pasteboard) else { return false }
        let pageId = currentPageId
        guard let payload = PasteConverter.convert(pasteboard, save: { [weak self] data, ext in
            self?.saveAsset(data, ext: ext, pageId: pageId)
        }) else { return false }
        Log.info("Collage converti (\(payload.source), \(payload.images) image(s), \(payload.html.count) caractères)")
        let json = Bridge.json(payload.json)
        webView.evaluateJavaScript("window.amphiPaste ? window.amphiPaste(\(json).v) : false") { [weak self] value, _ in
            if (value as? Bool) != true { self?.webView.defaultPaste() }
        }
        return true
    }

    /// Choisit des documents et les convertit : PDF page par page, les autres en HTML ou Markdown.
    func importDocuments(renderImages: String, ocr: Bool, completion: @escaping ([[String: Any]]) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.prompt = "Importer"
        panel.message = "PDF (diapos, polycopiés, export OneNote ou Pages), Word, RTF, ODT, HTML, Markdown"
        panel.allowedContentTypes = ["pdf", "docx", "doc", "rtf", "rtfd", "odt", "html", "htm", "md", "markdown", "txt", "webarchive"]
            .compactMap { UTType(filenameExtension: $0) }
        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self, response == .OK else { return completion([]) }
            let urls = panel.urls
            let pageId = self.currentPageId
            self.processingQueue.async {
                let results = urls.enumerated().map { index, url in
                    self.convertDocument(url, pageId: pageId, renderImages: renderImages, ocr: ocr, fileIndex: index + 1, files: urls.count, attach: true)
                }
                DispatchQueue.main.async { completion(results) }
            }
        }
    }

    /// Convertit un fichier déjà rangé dans un dossier (clic droit › Convertir en page).
    func convertStoredFile(id: String, renderImages: String, ocr: Bool, completion: @escaping ([String: Any]) -> Void) {
        guard let url = store?.fileURL(id: id) else { return completion([:]) }
        let name = (store?.getFile(id: id)?["name"] as? String).map { ($0 as NSString).deletingPathExtension } ?? url.lastPathComponent
        let pageId = currentPageId
        processingQueue.async { [weak self] in
            guard let self else { return }
            var result = self.convertDocument(url, pageId: pageId, renderImages: renderImages, ocr: ocr, fileIndex: 1, files: 1, attach: false)
            result["name"] = name
            DispatchQueue.main.async { completion(result) }
        }
    }

    /// Hors du fil principal : PDF page par page, Markdown tel quel, le reste en HTML.
    private func convertDocument(_ url: URL, pageId: String?, renderImages: String, ocr: Bool, fileIndex: Int, files: Int,
                                 attach: Bool) -> [String: Any] {
        let name = url.deletingPathExtension().lastPathComponent
        let ext = url.pathExtension.lowercased()
        if ext == "pdf" {
            let attached = attach ? DispatchQueue.main.sync { self.importFile(at: url, pageId: nil)?["id"] as? String } : nil
            let first = PDFDocument(url: url)?.page(at: 0)?.bounds(for: .mediaBox)
            let landscape = first.map { $0.width > $0.height } ?? false
            let images = renderImages == "always" || (renderImages == "auto" && landscape)
            let pages = DocumentImporter.pdfPages(url: url, renderImages: images, ocr: ocr, save: { data in
                self.saveAsset(data, ext: "jpg", pageId: pageId)
            }, progress: { done, total in
                self.emit(["type": "importProgress", "file": name, "fileIndex": fileIndex, "files": files, "done": done, "total": total])
            })
            return ["name": name, "kind": "pdf", "pages": pages, "fileId": attached ?? NSNull()]
        }
        if ["md", "markdown", "txt"].contains(ext) {
            return ["name": name, "kind": "markdown", "text": (try? String(contentsOf: url, encoding: .utf8)) ?? ""]
        }
        let html = DispatchQueue.main.sync {
            DocumentImporter.html(url: url) { data, ext in self.saveAsset(data, ext: ext, pageId: pageId) }
        }
        return ["name": name, "kind": "html", "html": html ?? ""]
    }

    // MARK: - Code et export

    func runCode(language: String, code: String, completion: @escaping ([String: Any]) -> Void) {
        CodeRunner.run(language: language, code: code, environment: agents?.shellEnvironment ?? ProcessInfo.processInfo.environment) {
            completion($0.json)
        }
    }

    /// Exporte la page. `destination` : "ask" (fenêtre Enregistrer) ou "onedrive".
    func exportDocument(format: String, title: String, html: String, markdown: String, destination: String,
                        completion: @escaping (String?) -> Void) {
        let safe = title.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let name = "\(safe.isEmpty ? "Sans titre" : safe).\(format)"
        let write: (URL) -> Void = { [weak self] url in
            do {
                switch format {
                case "pdf":
                    self?.exporter.pdf(html: html, to: url) { ok in
                        if ok { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                        completion(ok ? url.path : nil)
                    }
                    return
                case "docx":
                    if let data = Data(base64Encoded: html) { try data.write(to: url) } else { try Exporter.docx(html: html).write(to: url) }
                case "html": try html.write(to: url, atomically: true, encoding: .utf8)
                default: try markdown.write(to: url, atomically: true, encoding: .utf8)
                }
                NSWorkspace.shared.activateFileViewerSelecting([url])
                completion(url.path)
            } catch {
                Log.info("Export impossible : \(error)")
                completion(nil)
            }
        }
        // Aperçu : fichier temporaire, sans fenêtre Enregistrer.
        if destination == "temp" {
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("amphi-apercu", isDirectory: true)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appendingPathComponent("\(UUID().uuidString.prefix(8))-\(name)")
            switch format {
            case "pdf":
                return exporter.pdf(html: html, to: url) { completion($0 ? url.path : nil) }
            case "docx":
                completion((Data(base64Encoded: html).map { (try? $0.write(to: url)) != nil } ?? false) ? url.path : nil)
            default:
                completion(nil)
            }
            return
        }
        // Autotest : chemin de dossier fourni directement.
        if destination.hasPrefix("/") {
            return write(URL(fileURLWithPath: destination).appendingPathComponent(name))
        }
        if destination == "onedrive", let drive = Exporter.oneDrive {
            let folder = drive.appendingPathComponent("Amphi", isDirectory: true)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            return write(folder.appendingPathComponent(name))
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        if let type = UTType(filenameExtension: format) { panel.allowedContentTypes = [type] }
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return completion(nil) }
            write(url)
        }
    }

    /// Autotest du collage : page temporaire, presse-papiers façon Pages (RTFD + image), action paste: comme ⌘V.
    private func pasteSelfTest() {
        guard let store else { return }
        let pasteboard = NSPasteboard.general
        let saved = (pasteboard.pasteboardItems ?? []).map { item in
            item.types.reduce(into: [NSPasteboard.PasteboardType: Data]()) { $0[$1] = item.data(forType: $1) }
        }
        let previous = currentPageId
        let page = store.createPage(parentId: nil, title: "Test collage (temporaire)", icon: "🧪", content: "")
        guard let pageId = page["id"] as? String else { return }
        emit(["type": "openPage", "id": pageId])
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self else { return }
            self.window.makeFirstResponder(self.webView)
            self.webView.evaluateJavaScript("document.querySelector('.bn-editor [contenteditable], .bn-editor')?.focus()")
            let image = NSImage(size: NSSize(width: 120, height: 80), flipped: false) { rect in
                NSColor.systemBlue.setFill(); rect.fill(); return true
            }
            let attachment = NSTextAttachment()
            attachment.image = image
            let text = NSMutableAttributedString(string: "Titre du cours\n", attributes: [.font: NSFont.boldSystemFont(ofSize: 24)])
            text.append(NSAttributedString(string: "Texte avec du ", attributes: [.font: NSFont.systemFont(ofSize: 12)]))
            text.append(NSAttributedString(string: "gras", attributes: [.font: NSFont.boldSystemFont(ofSize: 12)]))
            text.append(NSAttributedString(string: ".\n", attributes: [.font: NSFont.systemFont(ofSize: 12)]))
            text.append(NSAttributedString(attachment: attachment))
            text.append(NSAttributedString(string: "\nFin.", attributes: [.font: NSFont.systemFont(ofSize: 12)]))
            pasteboard.clearContents()
            pasteboard.setData(text.rtfd(from: NSRange(location: 0, length: text.length), documentAttributes: [:]), forType: .rtfd)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                NSApp.sendAction(NSSelectorFromString("paste:"), to: nil, from: nil)
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                    let content = store.getPage(id: pageId)?["content"] as? String ?? ""
                    let types = (try? JSONSerialization.jsonObject(with: Data(content.utf8)) as? [[String: Any]])?.compactMap { $0["type"] as? String } ?? []
                    Log.info("Autotest collage : blocs = \(types)")
                    pasteboard.clearContents()
                    for item in saved {
                        let restored = NSPasteboardItem()
                        for (type, data) in item { restored.setData(data, forType: type) }
                        pasteboard.writeObjects([restored])
                    }
                    store.deletePage(id: pageId)
                    if let previous { self.emit(["type": "openPage", "id": previous]) }
                }
            }
        }
    }

    private func selfTest(_ folder: URL) {
        runCode(language: "python", code: "x = [12, 15, 9]\nprint(sum(x) / len(x))") { Log.info("Autotest Python : \($0)") }
        runCode(language: "r", code: "x <- c(12, 15, 9)\nprint(mean(x))\nplot(x)") { out in
            Log.info("Autotest R : stdout=\(out["stdout"] ?? "") stderr=\(out["stderr"] ?? "") images=\((out["images"] as? [String])?.count ?? 0)")
        }
        let html = "<html><body><h1>Test</h1><p>Le <b>BFR</b> mesure le besoin de financement.</p><ul><li>Stocks</li><li>Créances</li></ul></body></html>"
        do {
            try Exporter.docx(html: html).write(to: folder.appendingPathComponent("test.docx"))
            Log.info("Autotest Word : ok")
        } catch { Log.info("Autotest Word : \(error)") }
        exporter.pdf(html: html, to: folder.appendingPathComponent("test.pdf")) { Log.info("Autotest PDF : \($0)") }
    }

    func rasterize(html: String, width: Double, completion: @escaping ([String: Any]?) -> Void) {
        exporter.rasterize(html: html, width: width, completion: completion)
    }

    /// Enregistre sous… un fichier déjà prêt (après l'aperçu d'un export).
    func saveFileAs(path: String, name: String, completion: @escaping (String?) -> Void) {
        let source = URL(fileURLWithPath: path)
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return completion(nil) }
            // Copie d'abord, remplace ensuite : si la copie échoue (disque plein…), l'ancien fichier est toujours là.
            let temp = url.deletingLastPathComponent().appendingPathComponent(".amphi-\(UUID().uuidString).tmp")
            do {
                try FileManager.default.copyItem(at: source, to: temp)
                try? FileManager.default.removeItem(at: url)
                try FileManager.default.moveItem(at: temp, to: url)
                NSWorkspace.shared.activateFileViewerSelecting([url])
                completion(url.path)
            } catch {
                try? FileManager.default.removeItem(at: temp)
                Log.info("Enregistrement impossible : \(error)")
                let alert = NSAlert()
                alert.messageText = "« \(url.lastPathComponent) » n'a pas pu être enregistré"
                alert.informativeText = error.localizedDescription
                alert.runModal()
                completion(nil)
            }
        }
    }

    /// Google Docs : on copie la page en texte riche puis on ouvre un nouveau document (⌘V pour coller).
    func copyRichHTML(html: String, plain: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(html, forType: .html)
        pasteboard.setString(plain, forType: .string)
    }

    // MARK: - Dialogues et liens

    func confirm(title: String, message: String, action: String) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: action)
        alert.addButton(withTitle: "Annuler")
        return alert.runModal() == .alertFirstButtonReturn
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, openAmphiFile(url) { return decisionHandler(.cancel) }
        if let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme ?? ""),
           action.navigationType == .linkActivated || action.targetFrame == nil {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        // Lien « télécharger » (export du tableau blanc) : le fichier s'enregistre, il ne s'ouvre pas dans la fenêtre.
        if action.shouldPerformDownload || (action.targetFrame?.isMainFrame == true && action.request.url?.scheme == "blob") {
            return decisionHandler(.download)
        }
        // Fichier ou lien déposé hors d'une zone prévue : WebKit le chargerait à la place de toute l'interface.
        if action.targetFrame?.isMainFrame == true, let url = action.request.url,
           url.scheme != SchemeHandler.scheme || url.host != "app",
           ProcessInfo.processInfo.environment["AMPHI_DEV_URL"] == nil {
            Log.info("Navigation refusée : \(url.scheme ?? "?")")
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Log.info("Interface chargée : \(webView.url?.absoluteString ?? "?")")
        // Import par lot (AMPHI_IMPORT_BUNDLE=<dossier> avec manifest.json) : lancé une fois l'interface prête.
        if let dir = importBundleDirectory, FileManager.default.fileExists(atPath: dir.appendingPathComponent("manifest.json").path) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.emit(["type": "importBundle"]) }
        }
    }

    /// Dossier d'un import par lot préparé à l'avance (pages copiées depuis OneNote pour le web, par exemple).
    var importBundleDirectory: URL? {
        ProcessInfo.processInfo.environment["AMPHI_IMPORT_BUNDLE"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        Log.info("Chargement de l'interface impossible : \(error)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Log.info("Processus web arrêté, rechargement")
        // L'interface repart de zéro : l'aperçu resterait posé dessus, sans bouton pour le fermer.
        preview.close()
        webView.reload()
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, !openAmphiFile(url) { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(confirm(title: message, message: "", action: "OK"))
    }

    /// Boutons « choisir un fichier » de l'interface (bloc image, vidéo, fichier) : sans cette méthode, ils ne font rien.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }
}

/// Fichiers créés par l'interface : écrits d'abord dans un fichier temporaire, puis rangés là où l'utilisateur le choisit.
/// (L'interface libère le contenu après 30 s : attendre la réponse du panneau pour l'écrire serait risqué.)
extension AppDelegate: WKDownloadDelegate {
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        downloads[download] = (FileManager.default.temporaryDirectory.appendingPathComponent("amphi-\(UUID().uuidString)"), "Export")
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        downloads[download]?.name = suggestedFilename.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        completionHandler(downloads[download]?.file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let item = downloads.removeValue(forKey: download) else { return }
        // Annulé ou enregistré : la copie temporaire ne sert plus.
        saveFileAs(path: item.file.path, name: item.name) { _ in try? FileManager.default.removeItem(at: item.file) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        Log.info("Export impossible : \(error)")
        guard let item = downloads.removeValue(forKey: download) else { return }
        try? FileManager.default.removeItem(at: item.file)
        let alert = NSAlert()
        alert.messageText = "« \(item.name) » n'a pas pu être enregistré"
        alert.informativeText = error.localizedDescription
        alert.runModal()
    }
}

extension AppDelegate: NSMenuDelegate {
    func menuWillOpen(_ menu: NSMenu) {
        guard menu === photoMenu else { return }
        Log.info("Menu photo ouvert :\n\(Self.describe(menu))")
        if autoTakePhoto, !debugPhotoMenu, let (owner, index) = Self.findTakePhoto(in: menu) {
            Log.info("Déclenchement immédiat de « \(owner.items[index].title) »")
            menu.cancelTracking()
            DispatchQueue.main.async { owner.performActionForItem(at: index) }
            return
        }
        // macOS remplit le sous-menu iPhone juste après l'ouverture : on surveille pendant 3 s.
        var ticks = 0
        let timer = Timer(timeInterval: 0.15, repeats: true) { [weak self] timer in
            ticks += 1
            guard let self, self.photoMenu === menu else { return timer.invalidate() }
            if self.debugPhotoMenu, ticks == 7 {
                Log.info("Menu photo 1 s après :\n\(Self.describe(menu))")
                timer.invalidate()
                menu.cancelTracking()
                return
            }
            if self.autoTakePhoto, !self.debugPhotoMenu, let (owner, index) = Self.findTakePhoto(in: menu) {
                Log.info("Déclenchement automatique de « \(owner.items[index].title) »")
                timer.invalidate()
                menu.cancelTracking()
                DispatchQueue.main.async { owner.performActionForItem(at: index) }
            } else if ticks > 20 {
                Log.info("Pas de « Prendre une photo » après 3 s :\n\(Self.describe(menu))")
                timer.invalidate()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
    }
}
