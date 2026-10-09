import Foundation

/// Enregistrements de cours : le fichier audio (rangé avec les fichiers de la page), la transcription
/// découpée en phrases horodatées, et l'instant où chaque bloc de notes a été écrit.
extension Store {
    func migrateRecordings() {
        try? exec("""
            CREATE TABLE IF NOT EXISTS recordings (
                id TEXT PRIMARY KEY,
                page_id TEXT,
                file_id TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL,
                duration REAL NOT NULL DEFAULT 0,
                segments TEXT NOT NULL DEFAULT '[]',
                marks TEXT NOT NULL DEFAULT '{}',
                deleted_at REAL
            );
            CREATE INDEX IF NOT EXISTS recordings_page ON recordings(page_id);
            """)
    }

    /// Prépare un enregistrement : le fichier audio s'écrit directement à sa place définitive.
    func createRecording(pageId: String?, title: String) -> (id: String, fileId: String, url: URL) {
        let id = UUID().uuidString.lowercased()
        let fileId = UUID().uuidString.lowercased()
        let file = "\(fileId).caf"
        let now = Date().timeIntervalSince1970
        run("INSERT INTO files (id, page_id, name, file, ext, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [fileId, pageId, "\(title).caf", file, "caf", 0.0, now])
        run("INSERT INTO recordings (id, page_id, file_id, title, created_at) VALUES (?, ?, ?, ?, ?)", [id, pageId, fileId, title, now])
        return (id, fileId, filesDirectory.appendingPathComponent(file))
    }

    /// Enregistré au fil de l'eau : un arrêt brutal ne fait perdre que la dernière phrase.
    func saveRecordingProgress(id: String, duration: Double, segments: [[String: Any]]) {
        let json = (try? JSONSerialization.data(withJSONObject: segments)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        run("UPDATE recordings SET duration = ?, segments = ? WHERE id = ?", [duration, json, id])
    }

    func finishRecording(id: String, duration: Double, segments: [[String: Any]]) {
        saveRecordingProgress(id: id, duration: duration, segments: segments)
        guard let row = query("SELECT file_id AS fileId FROM recordings WHERE id = ?", [id]).first,
              let fileId = row["fileId"] as? String, let url = fileURL(id: fileId) else { return }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        run("UPDATE files SET size = ? WHERE id = ?", [Double(size), fileId])
        // La transcription rend le cours cherchable depuis la recherche (⌘K).
        indexFile(id: fileId, text: segments.compactMap { $0["text"] as? String }.joined(separator: " "))
    }

    func listRecordings(pageId: String) -> [[String: Any]] {
        query("""
            SELECT id, page_id AS pageId, file_id AS fileId, title, created_at AS createdAt, duration, marks
            FROM recordings WHERE page_id = ? AND deleted_at IS NULL ORDER BY created_at
            """, [pageId])
    }

    func getRecording(id: String) -> [String: Any]? {
        query("""
            SELECT id, page_id AS pageId, file_id AS fileId, title, created_at AS createdAt, duration, segments, marks
            FROM recordings WHERE id = ? AND deleted_at IS NULL
            """, [id]).first
    }

    func saveRecordingMarks(id: String, marks: String) {
        run("UPDATE recordings SET marks = ? WHERE id = ?", [marks, id])
    }

    func deleteRecording(id: String) {
        if let fileId = query("SELECT file_id AS fileId FROM recordings WHERE id = ?", [id]).first?["fileId"] as? String {
            deleteFile(id: fileId)
        }
        run("UPDATE recordings SET deleted_at = ? WHERE id = ?", [Date().timeIntervalSince1970, id])
    }

    func recordingFileURL(id: String) -> URL? {
        guard let fileId = query("SELECT file_id AS fileId FROM recordings WHERE id = ?", [id]).first?["fileId"] as? String else { return nil }
        return fileURL(id: fileId)
    }
}
