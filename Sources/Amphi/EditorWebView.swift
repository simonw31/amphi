import AppKit
import ImageIO
import Quartz
import WebKit

/// La WebView de l'éditeur. Elle se déclare capable de recevoir une image : c'est ce qui
/// active « Importer depuis l'iPhone » (Continuity Camera) dans les menus.
final class EditorWebView: WKWebView, NSServicesMenuRequestor {
    /// Appelé quand une photo arrive de l'iPhone. `isScan` vaut vrai pour « Scanner des documents ».
    var onImage: ((CGImage, Bool) -> Void)?

    override func validRequestor(forSendType sendType: NSPasteboard.PasteboardType?,
                                 returnType: NSPasteboard.PasteboardType?) -> Any? {
        if let returnType, NSImage.imageTypes.contains(returnType.rawValue) {
            return self
        }
        return super.validRequestor(forSendType: sendType, returnType: returnType)
    }

    func readSelection(from pasteboard: NSPasteboard) -> Bool {
        let types = pasteboard.types?.map(\.rawValue) ?? []
        Log.info("Image reçue, types : \(types.joined(separator: ", "))")
        let isScan = types.contains(NSPasteboard.PasteboardType.pdf.rawValue)
        guard let image = Self.cgImage(from: pasteboard) else {
            Log.info("Impossible de lire l'image reçue")
            return false
        }
        onImage?(image, isScan)
        return true
    }

    /// Lit l'image en respectant son orientation (photo prise en portrait, etc.).
    private static func cgImage(from pasteboard: NSPasteboard) -> CGImage? {
        let rasterTypes: [NSPasteboard.PasteboardType] = [
            NSPasteboard.PasteboardType("public.heic"), NSPasteboard.PasteboardType("public.jpeg"), .png, .tiff,
        ]
        for type in rasterTypes {
            if let data = pasteboard.data(forType: type),
               let source = CGImageSourceCreateWithData(data as CFData, nil),
               let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                   kCGImageSourceCreateThumbnailFromImageAlways: true,
                   kCGImageSourceCreateThumbnailWithTransform: true,
                   kCGImageSourceThumbnailMaxPixelSize: 4032,
               ] as CFDictionary) {
                return image
            }
        }
        // Scans (PDF) et autres formats : on passe par NSImage.
        guard let nsImage = NSImage(pasteboard: pasteboard) else { return nil }
        var rect = CGRect(origin: .zero, size: nsImage.size)
        let scale = max(1, 2400 / max(nsImage.size.width, nsImage.size.height))
        rect.size = CGSize(width: nsImage.size.width * scale, height: nsImage.size.height * scale)
        return nsImage.cgImage(forProposedRect: &rect, context: nil, hints: nil)
    }

    /// Collage enrichi (OneNote, Pages, Word…) : renvoie vrai si Amphi s'en charge.
    var richPaste: (() -> Bool)?

    // WKWebView implémente paste: en Objective-C sans l'exposer à Swift : on le remplace au même sélecteur.
    @objc(paste:) func amphiPaste(_ sender: Any?) {
        if richPaste?() == true { return }
        defaultPaste(sender)
    }

    /// Collage normal de WebKit, quand l'interface n'a pas pris le contenu enrichi.
    func defaultPaste(_ sender: Any? = nil) {
        typealias PasteFunction = @convention(c) (AnyObject, Selector, Any?) -> Void
        let selector = NSSelectorFromString("paste:")
        guard let implementation = class_getMethodImplementation(WKWebView.self, selector) else { return }
        unsafeBitCast(implementation, to: PasteFunction.self)(self, selector, sender)
    }

    // Quick Look : la WebView pilote le panneau d'aperçu quand elle a le focus.
    var quickLook: QuickLookController?

    override func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool { quickLook != nil }

    override func beginPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = quickLook
        panel.delegate = quickLook
    }

    override func endPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = nil
        panel.delegate = nil
    }

    /// Ajoute l'entrée iPhone au menu contextuel (clic droit) de l'éditeur.
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        guard menu.title != "Photo", !menu.items.contains(where: { $0.identifier == NSMenuItem.importFromDeviceIdentifier }) else { return }
        let item = NSMenuItem(title: "Photo depuis l'iPhone", action: nil, keyEquivalent: "")
        item.identifier = NSMenuItem.importFromDeviceIdentifier
        menu.insertItem(.separator(), at: 0)
        menu.insertItem(item, at: 0)
    }
}

/// Une bande transparente en haut de la fenêtre pour la déplacer (la barre de titre est masquée).
final class DragStripView: NSView {
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            window?.performZoom(nil)
        } else {
            window?.performDrag(with: event)
        }
    }
}
