import AppKit
import PDFKit
import Quartz
import QuickLookThumbnailing

/// Lecteur PDF natif posé par-dessus la zone que l'interface lui réserve.
final class PDFOverlay {
    private let view = PDFView()
    private(set) var fileId: String?

    init() {
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displaysPageBreaks = true
        view.backgroundColor = .clear
        view.wantsLayer = true
        view.layer?.cornerRadius = 10
        view.layer?.masksToBounds = true
    }

    func show(url: URL, fileId: String, frame: NSRect, in container: NSView, above sibling: NSView) {
        if self.fileId != fileId {
            view.document = PDFDocument(url: url)
            self.fileId = fileId
        }
        view.frame = frame
        if view.superview == nil { container.addSubview(view, positioned: .above, relativeTo: sibling) }
        view.isHidden = false
    }

    func hide() {
        view.isHidden = true
    }

    func close() {
        view.removeFromSuperview()
        view.document = nil
        fileId = nil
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
