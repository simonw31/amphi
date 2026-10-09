import AppKit

/// Collage depuis OneNote, Pages, Word, Keynote, Safari… : on reconstruit un HTML propre et on rapatrie chaque image
/// dans Amphi (l'éditeur web ne sait pas lire les images en fichiers temporaires ni le texte riche de macOS).
enum PasteConverter {
    struct Payload {
        var html: String
        var images: Int
        var source: String
        var json: [String: Any] { ["html": html, "images": images, "source": source] }
    }

    private static let webArchive = [NSPasteboard.PasteboardType("Apple Web Archive pasteboard type"), NSPasteboard.PasteboardType("com.apple.webarchive")]
    private static let flatRTFD = NSPasteboard.PasteboardType("com.apple.flat-rtfd")
    private static let webkitCustom = NSPasteboard.PasteboardType("com.apple.WebKit.custom-pasteboard-data")
    private static let imageTypes: [NSPasteboard.PasteboardType] = [.png, .tiff, NSPasteboard.PasteboardType("public.jpeg"), NSPasteboard.PasteboardType("public.heic")]

    /// Vrai si le contenu mérite notre conversion (sinon l'éditeur colle lui-même : texte simple, copie interne…).
    static func shouldIntercept(_ pasteboard: NSPasteboard) -> Bool {
        let types = Set(pasteboard.types ?? [])
        if types.contains(webkitCustom) { return false } // copier-coller à l'intérieur d'Amphi
        if types.contains(.rtfd) || types.contains(flatRTFD) || webArchive.contains(where: types.contains) { return true }
        if let html = pasteboard.string(forType: .html), html.range(of: "<img|mso-|urn:schemas-microsoft|onenote", options: [.regularExpression, .caseInsensitive]) != nil {
            return true
        }
        if types.contains(.rtf) && !types.contains(.html) { return true }
        // Fichiers copiés dans le Finder : l'éditeur les range lui-même (sinon on collerait leur icône).
        if types.contains(.fileURL) { return false }
        // Images (capture d'écran, photo copiée, sélection de diapos…) : notre insertion respecte les listes.
        return (pasteboard.pasteboardItems ?? []).contains { item in imageTypes.contains { item.types.contains($0) } }
    }

    static func convert(_ pasteboard: NSPasteboard, save: @escaping (Data, String) -> String?) -> Payload? {
        let types = pasteboard.types ?? []
        Log.info("Collage, types : \(types.map(\.rawValue).joined(separator: ", "))")
        var count = 0
        let store: (Data, String) -> String? = { data, ext in
            let url = save(data, ext)
            if url != nil { count += 1 }
            return url
        }

        // 1. Archive web (Safari, OneNote, Mail…) : le HTML et ses images dans un seul paquet.
        for type in webArchive {
            guard let data = pasteboard.data(forType: type),
                  let plist = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
                  let main = plist["WebMainResource"] as? [String: Any],
                  let htmlData = main["WebResourceData"] as? Data else { continue }
            var resources: [String: Data] = [:]
            for sub in plist["WebSubresources"] as? [[String: Any]] ?? [] {
                if let url = sub["WebResourceURL"] as? String, let body = sub["WebResourceData"] as? Data { resources[url] = body }
            }
            let html = String(data: htmlData, encoding: .utf8) ?? String(decoding: htmlData, as: UTF8.self)
            return Payload(html: rewriteImages(html, resources: resources, save: store), images: count, source: "webarchive")
        }

        // 2. HTML (Word, OneNote, navigateurs) : images en data:, en fichiers temporaires ou en ligne.
        if let html = pasteboard.string(forType: .html), !types.contains(.rtfd), !types.contains(flatRTFD) {
            var result = rewriteImages(html, resources: [:], save: store)
            if count == 0 { result += extraImages(pasteboard, save: store) }
            return Payload(html: result, images: count, source: "html")
        }

        // 3. Texte riche avec images (Pages, TextEdit, Notes…).
        let attributed: NSAttributedString? = {
            if let data = pasteboard.data(forType: .rtfd) ?? pasteboard.data(forType: flatRTFD) {
                return NSAttributedString(rtfd: data, documentAttributes: nil)
            }
            if let data = pasteboard.data(forType: .rtf) { return NSAttributedString(rtf: data, documentAttributes: nil) }
            return nil
        }()
        if let attributed {
            let html = AttributedHTML.html(from: attributed) { attachment in
                guard let (data, ext) = attachmentData(attachment) else { return nil }
                return store(data, ext)
            }
            return Payload(html: html, images: count, source: "rtf")
        }

        // 4. Seulement des images.
        let images = extraImages(pasteboard, save: store)
        return images.isEmpty ? nil : Payload(html: images, images: count, source: "images")
    }

    private static func extraImages(_ pasteboard: NSPasteboard, save: (Data, String) -> String?) -> String {
        var html = ""
        for item in pasteboard.pasteboardItems ?? [] {
            for type in imageTypes {
                if let data = item.data(forType: type), let src = save(data, type == .png ? "png" : "jpg") {
                    html += "<p><img src=\"\(src)\"></p>"
                    break
                }
            }
        }
        return html
    }

    private static func attachmentData(_ attachment: NSTextAttachment) -> (Data, String)? {
        if let wrapper = attachment.fileWrapper, let data = wrapper.regularFileContents {
            let ext = ((wrapper.preferredFilename ?? wrapper.filename ?? "") as NSString).pathExtension.lowercased()
            guard NSImage(data: data) != nil else { return nil }
            return (data, ext.isEmpty ? "png" : ext)
        }
        if let data = attachment.contents, NSImage(data: data) != nil { return (data, "png") }
        if let image = attachment.image, let tiff = image.tiffRepresentation { return (tiff, "tiff") }
        return nil
    }

    /// Remplace chaque <img src="…"> par une image enregistrée dans Amphi (ou la retire si elle est introuvable).
    private static func rewriteImages(_ html: String, resources: [String: Data], save: (Data, String) -> String?) -> String {
        guard let regex = try? NSRegularExpression(pattern: "(<img\\b[^>]*?\\ssrc\\s*=\\s*)([\"'])(.*?)\\2", options: [.caseInsensitive, .dotMatchesLineSeparators]) else {
            return html
        }
        let ns = html as NSString
        var result = ""
        var cursor = 0
        for match in regex.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            result += ns.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
            let prefix = ns.substring(with: match.range(at: 1))
            let quote = ns.substring(with: match.range(at: 2))
            let src = ns.substring(with: match.range(at: 3)).replacingOccurrences(of: "&amp;", with: "&")
            var data: Data?
            if let body = resources[src] {
                data = body
            } else if src.hasPrefix("data:"), let comma = src.firstIndex(of: ",") {
                data = Data(base64Encoded: String(src[src.index(after: comma)...]), options: .ignoreUnknownCharacters)
            } else if let url = URL(string: src), url.isFileURL {
                data = try? Data(contentsOf: url)
            } else if src.hasPrefix("/"), FileManager.default.fileExists(atPath: src) {
                data = try? Data(contentsOf: URL(fileURLWithPath: src))
            }
            if let data, let saved = save(data, (src as NSString).pathExtension.lowercased()) {
                result += "\(prefix)\(quote)\(saved)\(quote)"
            } else if src.hasPrefix("http") {
                result += ns.substring(with: match.range)
            } else {
                result += "\(prefix)\(quote)\(quote) data-amphi-missing=\(quote)1\(quote)"
            }
            cursor = match.range.location + match.range.length
        }
        result += ns.substring(from: cursor)
        return result
    }
}
