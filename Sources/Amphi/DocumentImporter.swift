import AppKit
import PDFKit

/// Import de documents en pages Amphi : PDF (diapos ou texte, avec OCR des scans), Word, RTF, ODT, HTML, Markdown.
enum DocumentImporter {
    /// Une page du PDF : son image (URL amphi://asset/…), son texte, et si elle est en paysage (diapo).
    static func pdfPages(url: URL, renderImages: Bool, ocr: Bool, save: @escaping (Data) -> String?,
                         progress: @escaping (Int, Int) -> Void) -> [[String: Any]] {
        guard let document = PDFDocument(url: url) else { return [] }
        var pages: [[String: Any]] = []
        for index in 0..<document.pageCount {
            guard let page = document.page(at: index) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            let rotated = page.rotation % 180 != 0
            let size = rotated ? CGSize(width: bounds.height, height: bounds.width) : bounds.size
            var text = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var imageURL: String?
            var jpeg: Data?
            if renderImages || (ocr && text.count < 20) {
                let width: CGFloat = 1800
                let thumb = page.thumbnail(of: CGSize(width: width, height: width * size.height / max(size.width, 1)), for: .mediaBox)
                if let tiff = thumb.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                    jpeg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.82])
                }
            }
            // Page scannée (sans texte) : on lit le texte sur l'image.
            if ocr, text.count < 20, let jpeg {
                text = ImageProcessor.recognizeText(in: jpeg)
            }
            if renderImages, let jpeg {
                imageURL = DispatchQueue.main.sync { save(jpeg) }
            }
            pages.append([
                "index": index + 1,
                "text": text,
                "image": imageURL ?? NSNull(),
                "landscape": size.width > size.height,
            ])
            DispatchQueue.main.async { progress(index + 1, document.pageCount) }
        }
        return pages
    }

    /// Document texte → HTML sémantique (images comprises quand le format les garde).
    static func html(url: URL, save: @escaping (Data, String) -> String?) -> String? {
        let ext = url.pathExtension.lowercased()
        var options: [NSAttributedString.DocumentReadingOptionKey: Any] = [:]
        switch ext {
        case "docx": options[.documentType] = NSAttributedString.DocumentType.officeOpenXML
        case "doc": options[.documentType] = NSAttributedString.DocumentType.docFormat
        case "odt": options[.documentType] = NSAttributedString.DocumentType.openDocument
        case "rtf": options[.documentType] = NSAttributedString.DocumentType.rtf
        case "rtfd": options[.documentType] = NSAttributedString.DocumentType.rtfd
        case "webarchive": options[.documentType] = NSAttributedString.DocumentType.webArchive
        default: break
        }
        if ext == "html" || ext == "htm" {
            return try? String(contentsOf: url, encoding: .utf8)
        }
        guard let attributed = try? NSAttributedString(url: url, options: options, documentAttributes: nil) else { return nil }
        return AttributedHTML.html(from: attributed) { attachment in
            guard let data = attachment.fileWrapper?.regularFileContents ?? attachment.contents, NSImage(data: data) != nil else { return nil }
            return save(data, ((attachment.fileWrapper?.preferredFilename ?? "") as NSString).pathExtension.lowercased())
        }
    }
}
