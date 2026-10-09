import AppKit

/// Convertit un texte riche d'AppKit (RTF, RTFD de Pages, Word, OneNote…) en HTML sémantique simple
/// que l'éditeur comprend : titres, paragraphes, listes imbriquées, tableaux, gras, italique, souligné, barré, liens, images.
enum AttributedHTML {
    static func html(from text: NSAttributedString, image: @escaping (NSTextAttachment) -> String?) -> String {
        let string = text.string as NSString
        let base = baseFontSize(text)
        var out = ""
        var openLists: [(ordered: Bool, list: NSTextList)] = []
        var table: (object: NSTextTable, rows: [Int: [Int: String]])?

        func closeLists(to depth: Int) {
            while openLists.count > depth {
                out += openLists.removeLast().ordered ? "</li></ol>" : "</li></ul>"
            }
        }

        func flushTable() {
            guard let current = table else { return }
            out += "<table>"
            for row in current.rows.keys.sorted() {
                out += "<tr>"
                let cells = current.rows[row] ?? [:]
                for column in 0..<max(current.object.numberOfColumns, (cells.keys.max() ?? -1) + 1) {
                    out += "<td>\(cells[column] ?? "")</td>"
                }
                out += "</tr>"
            }
            out += "</table>"
            table = nil
        }

        string.enumerateSubstrings(in: NSRange(location: 0, length: string.length), options: [.byParagraphs]) { _, range, _, _ in
            let style = range.length > 0
                ? (text.attribute(.paragraphStyle, at: range.location, effectiveRange: nil) as? NSParagraphStyle)
                : nil
            var inline = runs(text, in: range, image: image)
            let plain = string.substring(with: range)

            // Cellule de tableau
            if let block = style?.textBlocks.compactMap({ $0 as? NSTextTableBlock }).last {
                closeLists(to: 0)
                if let current = table, current.object !== block.table { flushTable() }
                if table == nil { table = (block.table, [:]) }
                var row = table!.rows[block.startingRow] ?? [:]
                row[block.startingColumn] = [row[block.startingColumn], inline].compactMap { $0 }.joined(separator: "<br>")
                table!.rows[block.startingRow] = row
                return
            }
            flushTable()

            // Élément de liste (le marqueur « •\t » ou « 1.\t » est retiré)
            if let lists = style?.textLists, !lists.isEmpty {
                inline = stripListMarker(inline)
                let depth = lists.count
                // Une autre liste au même niveau (ex. puces puis numéros) : on ferme et on rouvre.
                if let mismatch = Array(zip(openLists, lists)).firstIndex(where: { $0.0.list !== $0.1 }) {
                    closeLists(to: mismatch)
                }
                if openLists.count == depth {
                    out += "</li><li>"
                } else if openLists.count < depth {
                    while openLists.count < depth {
                        let list = lists[openLists.count]
                        let ordered = isOrdered(list)
                        out += ordered ? "<ol><li>" : "<ul><li>"
                        openLists.append((ordered, list))
                    }
                } else {
                    closeLists(to: depth)
                    out += "</li><li>"
                }
                out += inline
                return
            }
            closeLists(to: 0)

            if plain.trimmingCharacters(in: .whitespaces).isEmpty && !inline.contains("<img") { return }
            // Titre : paragraphe court, entièrement en gras ou nettement plus grand que le texte courant.
            let size = range.length > 0 ? ((text.attribute(.font, at: range.location, effectiveRange: nil) as? NSFont)?.pointSize ?? base) : base
            let short = plain.count < 120 && !inline.contains("<img")
            if short && size >= base * 1.6 {
                out += "<h1>\(stripTags(inline, keepLinks: true))</h1>"
            } else if short && size >= base * 1.3 {
                out += "<h2>\(stripTags(inline, keepLinks: true))</h2>"
            } else if short && size >= base * 1.1 && allBold(text, range) {
                out += "<h3>\(stripTags(inline, keepLinks: true))</h3>"
            } else {
                out += "<p>\(inline)</p>"
            }
        }
        closeLists(to: 0)
        flushTable()
        return out
    }

    /// Les morceaux d'un paragraphe, avec leur mise en forme.
    private static func runs(_ text: NSAttributedString, in range: NSRange, image: (NSTextAttachment) -> String?) -> String {
        var html = ""
        text.enumerateAttributes(in: range, options: []) { attributes, runRange, _ in
            if let attachment = attributes[.attachment] as? NSTextAttachment {
                if let src = image(attachment) { html += "<img src=\"\(src)\">" }
                return
            }
            var piece = escape((text.string as NSString).substring(with: runRange))
            guard !piece.isEmpty else { return }
            let font = attributes[.font] as? NSFont
            let traits = font?.fontDescriptor.symbolicTraits ?? []
            if traits.contains(.bold) { piece = "<b>\(piece)</b>" }
            if traits.contains(.italic) { piece = "<i>\(piece)</i>" }
            if (attributes[.underlineStyle] as? Int ?? 0) != 0 && attributes[.link] == nil { piece = "<u>\(piece)</u>" }
            if (attributes[.strikethroughStyle] as? Int ?? 0) != 0 { piece = "<s>\(piece)</s>" }
            if let link = attributes[.link] {
                let href = (link as? URL)?.absoluteString ?? (link as? String) ?? ""
                if !href.isEmpty { piece = "<a href=\"\(escape(href))\">\(piece)</a>" }
            }
            html += piece
        }
        return html
    }

    private static func baseFontSize(_ text: NSAttributedString) -> CGFloat {
        var counts: [CGFloat: Int] = [:]
        text.enumerateAttribute(.font, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if let size = (value as? NSFont)?.pointSize { counts[size, default: 0] += range.length }
        }
        return counts.max { $0.value < $1.value }?.key ?? 12
    }

    private static func allBold(_ text: NSAttributedString, _ range: NSRange) -> Bool {
        var bold = true
        text.enumerateAttribute(.font, in: range) { value, _, stop in
            if !((value as? NSFont)?.fontDescriptor.symbolicTraits.contains(.bold) ?? false) {
                bold = false
                stop.pointee = true
            }
        }
        return bold
    }

    private static func isOrdered(_ list: NSTextList) -> Bool {
        let format = list.markerFormat.rawValue.lowercased()
        return ["decimal", "roman", "alpha", "{lower", "{upper"].contains { format.contains($0) }
    }

    private static func stripListMarker(_ html: String) -> String {
        // AppKit écrit « \t•\t » ou « \t1.\t » au début du texte de l'élément.
        guard let regex = try? NSRegularExpression(pattern: "^(<[^>]+>)*\\t?[^\\t<]{0,6}\\t") else { return html }
        let range = NSRange(location: 0, length: (html as NSString).length)
        guard let match = regex.firstMatch(in: html, range: range) else { return html }
        let tags = match.range(at: 1).location != NSNotFound ? (html as NSString).substring(with: match.range(at: 1)) : ""
        return tags + (html as NSString).substring(from: match.range.upperBound)
    }

    private static func stripTags(_ html: String, keepLinks: Bool) -> String {
        html.replacingOccurrences(of: "</?(b|i|u|s)>", with: "", options: .regularExpression)
    }

    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "\u{2028}", with: "<br>")
    }
}
