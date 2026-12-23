import AppKit
import PDFKit

/// Fichiers rangés dans les pages-dossiers (PDF, Word, images…), copiés dans ~/Library/Application Support/Amphi/files.
extension Store {
    private static let fileColumns = """
        id, page_id AS pageId, name, ext, size, created_at AS createdAt
        """

    func listFiles(pageId: String) -> [[String: Any]] {
        query("SELECT \(Self.fileColumns) FROM files WHERE page_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE",
              [pageId])
    }

    /// Tous les fichiers rangés (pour les citer dans une note ou les ouvrir à côté), les plus récents d'abord.
    func allFiles() -> [[String: Any]] {
        query("SELECT \(Self.fileColumns) FROM files WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 2000")
    }

    func getFile(id: String) -> [String: Any]? {
        query("SELECT \(Self.fileColumns), file FROM files WHERE id = ? AND deleted_at IS NULL", [id]).first
    }

    func fileURL(id: String) -> URL? {
        guard let file = getFile(id: id)?["file"] as? String else { return nil }
        return filesDirectory.appendingPathComponent(file)
    }

    /// Copie un fichier dans Amphi et le range dans la page donnée.
    func importFile(from source: URL, pageId: String?) throws -> [String: Any] {
        let data = try Data(contentsOf: source)
        return try addFile(data: data, name: source.lastPathComponent, pageId: pageId)
    }

    func addFile(data: Data, name: String, pageId: String?) throws -> [String: Any] {
        let id = UUID().uuidString.lowercased()
        let ext = (name as NSString).pathExtension.lowercased()
        let file = ext.isEmpty ? id : "\(id).\(ext)"
        try data.write(to: filesDirectory.appendingPathComponent(file))
        run("INSERT INTO files (id, page_id, name, file, ext, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [id, pageId, name, file, ext, Double(data.count), Date().timeIntervalSince1970])
        return getFile(id: id) ?? ["id": id]
    }

    func renameFile(id: String, name: String) {
        run("UPDATE files SET name = ? WHERE id = ?", [name, id])
        run("UPDATE file_search SET name = ? WHERE file_id = ?", [name, id])
    }

    func moveFile(id: String, pageId: String?) {
        run("UPDATE files SET page_id = ? WHERE id = ?", [pageId, id])
    }

    func deleteFile(id: String) {
        // Son texte reste dans l'index (la recherche écarte les fichiers supprimés) : restauré, il redevient cherchable.
        run("UPDATE files SET deleted_at = ? WHERE id = ?", [Date().timeIntervalSince1970, id])
    }

    /// Remet un fichier supprimé à sa place (glisser vers la corbeille puis « Annuler »).
    func restoreFile(id: String) {
        run("UPDATE files SET deleted_at = NULL WHERE id = ?", [id])
    }

    func indexFile(id: String, text: String) {
        let name = getFile(id: id)?["name"] as? String ?? ""
        run("DELETE FROM file_search WHERE file_id = ?", [id])
        run("INSERT INTO file_search (file_id, name, body) VALUES (?, ?, ?)", [id, name, text])
    }

    func searchFiles(_ text: String) -> [[String: Any]] {
        let terms = text
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .map { "\"\($0)\"*" }
        guard !terms.isEmpty else { return [] }
        return query("""
            SELECT f.id AS id, f.name AS title, f.ext AS ext, f.page_id AS pageId, 'file' AS kind,
                   snippet(file_search, 2, char(1), char(2), '…', 14) AS snippet
            FROM file_search s JOIN files f ON f.id = s.file_id
            WHERE file_search MATCH ? AND f.deleted_at IS NULL
            ORDER BY rank LIMIT 15
            """, [terms.joined(separator: " ")])
    }

    /// Texte d'un fichier : PDF (PDFKit), Word/RTF (AppKit), texte brut.
    static func extractText(from url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "pdf":
            return PDFDocument(url: url)?.string ?? ""
        case "docx", "doc", "rtf", "rtfd", "odt", "html", "htm":
            return (try? NSAttributedString(url: url, options: [:], documentAttributes: nil))?.string ?? ""
        case "txt", "md", "markdown", "csv", "tex", "json":
            return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        default:
            return ""
        }
    }
}
