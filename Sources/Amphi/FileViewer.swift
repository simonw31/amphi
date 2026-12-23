import AppKit
import PDFKit
import Quartz
import QuickLookThumbnailing

/// Aperçu natif posé par-dessus la zone que l'interface lui réserve :
/// PDFKit pour les PDF (recherche, sélection, zoom), Quick Look pour Word, PowerPoint, Excel, Pages, Keynote…
/// PDFView qui surligne la sélection quand l'outil est actif, et propose de retirer une annotation au clic droit.
final class AnnotatingPDFView: PDFView {
    enum Tool: String { case none, highlight, underline }
    var tool: Tool = .none
    var color: NSColor = NSColor(srgbRed: 1, green: 0.85, blue: 0.2, alpha: 0.45)
    var onChange: (() -> Void)?

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: event)
        guard tool != .none, let selection = currentSelection, !(selection.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        mark(selection)
        clearSelection()
    }

    /// Surligne (ou souligne) une sélection, ligne par ligne.
    func mark(_ selection: PDFSelection, tool: Tool? = nil) {
        let kind = tool ?? (self.tool == .none ? .highlight : self.tool)
        for line in selection.selectionsByLine() {
            for page in line.pages {
                let bounds = line.bounds(for: page)
                guard bounds.width > 1 else { continue }
                let annotation = PDFAnnotation(bounds: bounds, forType: kind == .underline ? .underline : .highlight, withProperties: nil)
                annotation.color = kind == .underline ? color.withAlphaComponent(1) : color
                annotation.userName = "Amphi"
                // Le texte exact, gardé avec le surlignage : l'extraction ne dépend plus de la mise en page du PDF.
                annotation.contents = line.string?.trimmingCharacters(in: .whitespacesAndNewlines)
                page.addAnnotation(annotation)
            }
        }
        onChange?()
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = super.menu(for: event) ?? NSMenu()
        let point = convert(event.locationInWindow, from: nil)
        if let page = page(for: point, nearest: false) {
            let location = convert(point, to: page)
            let hits = page.annotations.filter { $0.bounds.insetBy(dx: -2, dy: -2).contains(location) && ($0.type == "Highlight" || $0.type == "Underline" || $0.type == "Text" || $0.type == "FreeText") }
            if !hits.isEmpty {
                let item = NSMenuItem(title: hits.count > 1 ? "Supprimer ces annotations" : "Supprimer l'annotation", action: #selector(removeAnnotations(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = hits
                menu.insertItem(item, at: 0)
                menu.insertItem(.separator(), at: 1)
            }
        }
        if let selection = currentSelection, !(selection.string ?? "").isEmpty {
            let item = NSMenuItem(title: "Surligner", action: #selector(highlightSelection(_:)), keyEquivalent: "")
            item.target = self
            menu.insertItem(item, at: 0)
        }
        return menu
    }

    @objc private func removeAnnotations(_ sender: NSMenuItem) {
        for annotation in sender.representedObject as? [PDFAnnotation] ?? [] { annotation.page?.removeAnnotation(annotation) }
        onChange?()
    }

    @objc private func highlightSelection(_ sender: Any?) {
        guard let selection = currentSelection else { return }
        mark(selection, tool: .highlight)
        clearSelection()
    }

    /// Note : à côté de la sélection, sinon en haut de la page visible.
    func addNote(_ text: String) {
        guard let page = currentSelection?.pages.first ?? currentPage else { return }
        let anchor = currentSelection.map { $0.bounds(for: page) } ?? {
            let box = page.bounds(for: .cropBox)
            return NSRect(x: box.minX + 24, y: box.maxY - 60, width: 10, height: 10)
        }()
        let note = PDFAnnotation(bounds: NSRect(x: max(anchor.minX - 22, 4), y: anchor.maxY - 18, width: 20, height: 20), forType: .text, withProperties: nil)
        note.contents = text
        note.color = color.withAlphaComponent(1)
        note.userName = "Amphi"
        page.addAnnotation(note)
        onChange?()
    }
}

/// Surlignages et notes d'un PDF, avec le texte surligné (pour les ranger dans une page).
enum PDFMarks {
    static func extract(from document: PDFDocument) -> [[String: Any]] {
        var out: [[String: Any]] = []
        for index in 0..<document.pageCount {
            guard let page = document.page(at: index) else { continue }
            for annotation in page.annotations {
                switch annotation.type {
                case "Highlight", "Underline":
                    let stored = annotation.contents?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    let text = !stored.isEmpty ? stored : page.selection(for: annotation.bounds.insetBy(dx: 0, dy: annotation.bounds.height * 0.25))?.string?
                        .replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    guard !text.isEmpty else { continue }
                    out.append(["page": index + 1, "kind": annotation.type == "Underline" ? "underline" : "highlight", "text": text,
                                "color": hex(annotation.color), "y": annotation.bounds.maxY])
                case "Text", "FreeText":
                    guard let contents = annotation.contents, !contents.isEmpty else { continue }
                    out.append(["page": index + 1, "kind": "note", "text": contents, "color": hex(annotation.color), "y": annotation.bounds.maxY])
                default: continue
                }
            }
        }
        // Ordre de lecture : page, puis de haut en bas ; les surlignages coupés en lignes sont recollés.
        out.sort { a, b in
            let pa = a["page"] as! Int, pb = b["page"] as! Int
            return pa != pb ? pa < pb : (a["y"] as! CGFloat) > (b["y"] as! CGFloat)
        }
        var merged: [[String: Any]] = []
        for item in out {
            if var last = merged.last, last["page"] as? Int == item["page"] as? Int, last["kind"] as? String == item["kind"] as? String,
               last["kind"] as? String != "note", last["color"] as? String == item["color"] as? String,
               abs((last["y"] as! CGFloat) - (item["y"] as! CGFloat)) < 22 {
                last["text"] = "\(last["text"] as! String) \(item["text"] as! String)"
                last["y"] = item["y"]
                merged[merged.count - 1] = last
            } else {
                merged.append(item)
            }
        }
        return merged.map { var m = $0; m.removeValue(forKey: "y"); return m }
    }

    static func hex(_ color: NSColor) -> String {
        guard let c = color.usingColorSpace(.sRGB) else { return "#ffd633" }
        return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
    }
}

final class PreviewOverlay {
    let pdfView = AnnotatingPDFView()
    private var quickLook: QLPreviewView?
    private(set) var key: String?
    private(set) var url: URL?
    private var saveWork: DispatchWorkItem?
    /// L'éditeur (la WebView), à qui rendre le clavier.
    private weak var editor: NSView?
    /// Annotations modifiées : l'interface met à jour son compteur.
    var onAnnotationsChanged: ((Int) -> Void)?

    init() {
        pdfView.autoScales = true
        pdfView.displayMode = .singlePageContinuous
        pdfView.displaysPageBreaks = true
        pdfView.backgroundColor = .clear
        pdfView.wantsLayer = true
        pdfView.layer?.cornerRadius = 10
        pdfView.layer?.masksToBounds = true
    }

    func show(url: URL, key: String, frame: NSRect, in container: NSView, above sibling: NSView) {
        let isPDF = url.pathExtension.lowercased() == "pdf"
        editor = sibling
        if self.key != key {
            close()
            self.key = key
            self.url = url
            if isPDF {
                pdfView.document = PDFDocument(url: url)
                pdfView.onChange = { [weak self] in self?.scheduleSave() }
                onAnnotationsChanged?(annotationCount)
            } else if let view = QLPreviewView(frame: frame, style: .normal) {
                view.autostarts = true
                view.wantsLayer = true
                view.layer?.cornerRadius = 10
                view.layer?.masksToBounds = true
                view.previewItem = url as NSURL
                quickLook = view
            }
        }
        let view: NSView = isPDF ? pdfView : (quickLook ?? pdfView)
        view.frame = frame
        if view.superview == nil { container.addSubview(view, positioned: .above, relativeTo: sibling) }
        view.isHidden = false
    }

    /// Si l'aperçu a le clavier (clic dans le PDF), le rend à l'éditeur : sinon la frappe ne va plus nulle part.
    private func releaseKeyboard() {
        guard let editor, let window = editor.window, let focused = window.firstResponder as? NSView else { return }
        let inPreview = focused.isDescendant(of: pdfView) || (quickLook.map { focused.isDescendant(of: $0) } ?? false)
        if inPreview { window.makeFirstResponder(editor) }
    }

    func hide() {
        releaseKeyboard()
        pdfView.isHidden = true
        quickLook?.isHidden = true
    }

    /// Va à une page du PDF (numérotée à partir de 1), en haut de la page.
    func goTo(page number: Int) {
        guard let document = pdfView.document, number >= 1, let page = document.page(at: min(number, document.pageCount) - 1) else { return }
        pdfView.go(to: page)
    }

    /// Ce qu'on regarde : la page de la sélection (sinon la page affichée) et le texte sélectionné.
    func anchor() -> [String: Any] {
        guard let document = pdfView.document else { return [:] }
        let selection = pdfView.currentSelection
        let page = selection?.pages.first ?? pdfView.currentPage
        let index = page.map { document.index(for: $0) } ?? 0
        let text = (selection?.string ?? "").replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return ["page": index + 1, "pages": document.pageCount, "selection": String(text.prefix(1200))]
    }

    var annotationCount: Int {
        guard let document = pdfView.document else { return 0 }
        return (0..<document.pageCount).reduce(0) { total, index in
            total + (document.page(at: index)?.annotations.filter { ["Highlight", "Underline", "Text", "FreeText"].contains($0.type ?? "") }.count ?? 0)
        }
    }

    /// Les annotations sont écrites dans le PDF (la copie rangée dans Amphi), une seconde après la dernière.
    private func scheduleSave() {
        onAnnotationsChanged?(annotationCount)
        saveWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.saveNow() }
        saveWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: work)
    }

    func saveNow() {
        saveWork?.cancel()
        saveWork = nil
        guard let url, url.pathExtension.lowercased() == "pdf", let document = pdfView.document else { return }
        if !document.write(to: url) { Log.info("Annotations PDF non enregistrées : \(url.lastPathComponent)") }
    }

    func close() {
        if saveWork != nil { saveNow() }
        releaseKeyboard()
        pdfView.tool = .none
        url = nil
        pdfView.removeFromSuperview()
        pdfView.document = nil
        quickLook?.close()
        quickLook?.removeFromSuperview()
        quickLook = nil
        key = nil
    }
}

/// Miniatures (Quick Look) des fichiers, mises en cache sur le disque.
enum Thumbnails {
    static func png(for url: URL, cache: URL, completion: @escaping (Data?) -> Void) {
        if let data = try? Data(contentsOf: cache) { return completion(data) }
        let request = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: 240, height: 300),
                                                   scale: 2, representationTypes: .thumbnail)
        QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { thumbnail, _ in
            guard let image = thumbnail?.nsImage, let tiff = image.tiffRepresentation,
                  let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
                return completion(nil)
            }
            try? png.write(to: cache)
            completion(png)
        }
    }
}

/// Aperçu Quick Look (barre d'espace), comme dans le Finder.
final class QuickLookController: NSObject, QLPreviewPanelDataSource, QLPreviewPanelDelegate {
    var urls: [URL] = []

    func show(_ urls: [URL]) {
        self.urls = urls
        guard let panel = QLPreviewPanel.shared() else { return }
        if QLPreviewPanel.sharedPreviewPanelExists() && panel.isVisible {
            panel.reloadData()
        } else {
            panel.makeKeyAndOrderFront(nil)
        }
    }

    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { urls.count }

    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! {
        urls[index] as NSURL
    }
}
