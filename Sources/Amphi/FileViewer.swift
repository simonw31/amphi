import AppKit
import PDFKit
import Quartz
import QuickLookThumbnailing

/// Aperçu natif posé par-dessus la zone que l'interface lui réserve :
/// PDFKit pour les PDF (recherche, sélection, zoom), Quick Look pour Word, PowerPoint, Excel, Pages, Keynote…
final class PreviewOverlay {
    private let pdfView = PDFView()
    private var quickLook: QLPreviewView?
    private(set) var key: String?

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
        if self.key != key {
            close()
            self.key = key
            if isPDF {
                pdfView.document = PDFDocument(url: url)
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

    func hide() {
        pdfView.isHidden = true
        quickLook?.isHidden = true
    }

    func close() {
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
