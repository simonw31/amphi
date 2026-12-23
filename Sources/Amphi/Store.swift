import Foundation
import SQLite3

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/// Stockage local : une base SQLite (pages, images, historique, index de recherche FTS5)
/// et un dossier d'images, dans ~/Library/Application Support/Amphi.
final class Store {
    let directory: URL
    let assetsDirectory: URL
    let markdownDirectory: URL
    let filesDirectory: URL
    let thumbsDirectory: URL
    private var db: OpaquePointer?
    /// Une seule copie de la base à la fois (lancement, toutes les deux heures, fermeture).
    private let copyLock = NSLock()

    init() throws {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        directory = support.appendingPathComponent("Amphi", isDirectory: true)
        assetsDirectory = directory.appendingPathComponent("assets", isDirectory: true)
        markdownDirectory = directory.appendingPathComponent("markdown", isDirectory: true)
        filesDirectory = directory.appendingPathComponent("files", isDirectory: true)
        thumbsDirectory = directory.appendingPathComponent("thumbs", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDirectory, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: thumbsDirectory, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: assetsDirectory, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: markdownDirectory, withIntermediateDirectories: true)

        let path = directory.appendingPathComponent("amphi.sqlite").path
        guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nil) == SQLITE_OK else {
            throw StoreError.sqlite(String(cString: sqlite3_errmsg(db)))
        }
        // Base occupée par un autre programme (sauvegarde, outil SQLite…) : on patiente au lieu d'échouer aussitôt.
        sqlite3_busy_timeout(db, 2000)
        try exec("""
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            CREATE TABLE IF NOT EXISTS pages (
                id TEXT PRIMARY KEY,
                parent_id TEXT,
                title TEXT NOT NULL DEFAULT '',
                icon TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                plain TEXT NOT NULL DEFAULT '',
                sort REAL NOT NULL DEFAULT 0,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL,
                deleted_at REAL
            );
            CREATE INDEX IF NOT EXISTS pages_parent ON pages(parent_id);
            CREATE TABLE IF NOT EXISTS assets (
                id TEXT PRIMARY KEY,
                page_id TEXT,
                file TEXT NOT NULL,
                ocr TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS versions (
                page_id TEXT NOT NULL,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS versions_page ON versions(page_id, created_at);
            CREATE TABLE IF NOT EXISTS quizzes (
                id TEXT PRIMARY KEY,
                page_id TEXT,
                title TEXT NOT NULL DEFAULT '',
                data TEXT NOT NULL,
                best REAL,
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS cards (
                id TEXT PRIMARY KEY,
                page_id TEXT,
                front TEXT NOT NULL,
                back TEXT NOT NULL,
                due REAL NOT NULL,
                interval REAL NOT NULL DEFAULT 0,
                ease REAL NOT NULL DEFAULT 2.5,
                reps INTEGER NOT NULL DEFAULT 0,
                lapses INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS cards_due ON cards(due);
            CREATE TABLE IF NOT EXISTS files (
                id TEXT PRIMARY KEY,
                page_id TEXT,
                name TEXT NOT NULL,
                file TEXT NOT NULL,
                ext TEXT NOT NULL DEFAULT '',
                size REAL NOT NULL DEFAULT 0,
                created_at REAL NOT NULL,
                deleted_at REAL
            );
            CREATE INDEX IF NOT EXISTS files_page ON files(page_id);
            CREATE VIRTUAL TABLE IF NOT EXISTS file_search USING fts5(
                file_id UNINDEXED, name, body,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(
                page_id UNINDEXED, title, body,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            """)
        // Migration : mode d'affichage d'une page (document ou dossier).
        if !query("PRAGMA table_info(pages)").contains(where: { $0["name"] as? String == "view" }) {
            run("ALTER TABLE pages ADD COLUMN view TEXT NOT NULL DEFAULT 'doc'")
        }
        migratePlanning()
        migrateRecordings()
        Log.info("Base ouverte : \(path)")
    }

    deinit { sqlite3_close(db) }

    // MARK: - Pages

    func listPages() -> [[String: Any]] {
        query("""
            SELECT p.id, p.parent_id AS parentId, p.title, p.icon, p.sort, p.updated_at AS updatedAt, p.view,
                   p.created_at AS createdAt,
                   (SELECT COUNT(*) FROM files f WHERE f.page_id = p.id AND f.deleted_at IS NULL) AS fileCount
            FROM pages p WHERE p.deleted_at IS NULL ORDER BY p.sort, p.created_at
            """)
    }

    /// Pages qui citent `id` avec un lien « @ » (bloc pageLink dans leur contenu).
    func backlinks(id: String) -> [[String: Any]] {
        query("""
            SELECT id, title, icon FROM pages
            WHERE deleted_at IS NULL AND id != ? AND instr(content, ?) > 0
            ORDER BY updated_at DESC LIMIT 50
            """, [id, "\"pageId\":\"\(id)\""])
    }

    func pageTexts() -> [[String: Any]] {
        query("SELECT id, parent_id AS parentId, title, plain, updated_at AS updatedAt FROM pages WHERE deleted_at IS NULL")
    }

    func getPage(id: String) -> [String: Any]? {
        query("""
            SELECT id, parent_id AS parentId, title, icon, content, updated_at AS updatedAt, view
            FROM pages WHERE id = ? AND deleted_at IS NULL
            """, [id]).first
    }

    func renamePage(id: String, title: String, icon: String) {
        run("UPDATE pages SET title = ?, icon = ?, updated_at = ? WHERE id = ?", [title, icon, Date().timeIntervalSince1970, id])
        reindex(pageId: id)
    }

    func setPageView(id: String, view: String) {
        run("UPDATE pages SET view = ? WHERE id = ?", [view, id])
    }

    func createPage(parentId: String?, title: String, icon: String, content: String, view: String = "doc") -> [String: Any] {
        let id = UUID().uuidString.lowercased()
        let now = Date().timeIntervalSince1970
        let maxSort = query(
            "SELECT COALESCE(MAX(sort), 0) AS m FROM pages WHERE parent_id IS ? AND deleted_at IS NULL",
            [parentId]
        ).first?["m"] as? Double ?? 0
        run("""
            INSERT INTO pages (id, parent_id, title, icon, content, sort, created_at, updated_at, view)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, [id, parentId, title, icon, content, maxSort + 1, now, now, view])
        reindex(pageId: id)
        return getPage(id: id) ?? ["id": id]
    }

    /// Renvoie faux si rien n'a été écrit (disque plein, base bloquée…) : l'interface garde alors la page à enregistrer.
    @discardableResult
    func savePage(id: String, title: String, icon: String, content: String, plain: String) -> Bool {
        let now = Date().timeIntervalSince1970
        // Une transaction : une seule écriture sur le disque pour la page, sa version et l'index.
        guard run("BEGIN IMMEDIATE") else { return false }
        // Instantané toutes les 10 minutes au plus, pour pouvoir revenir en arrière.
        let lastVersion = query("SELECT MAX(created_at) AS t FROM versions WHERE page_id = ?", [id])
            .first?["t"] as? Double ?? 0
        if now - lastVersion > 600, let old = getPage(id: id), let oldContent = old["content"] as? String,
           !oldContent.isEmpty {
            run("INSERT INTO versions (page_id, title, content, created_at) VALUES (?, ?, ?, ?)",
                [id, old["title"] as? String ?? "", oldContent, now])
        }
        let saved = run("""
            UPDATE pages SET title = ?, icon = ?, content = ?, plain = ?, updated_at = ? WHERE id = ?
            """, [title, icon, content, plain, now, id]) && sqlite3_changes(db) > 0
        reindex(pageId: id)
        if run("COMMIT") { return saved }
        run("ROLLBACK")
        return false
    }

    func movePage(id: String, parentId: String?, sort: Double) {
        run("UPDATE pages SET parent_id = ?, sort = ? WHERE id = ?", [parentId, sort, id])
    }

    /// Suppression douce de la page et de toutes ses sous-pages (rien n'est effacé du disque).
    func deletePage(id: String) {
        let now = Date().timeIntervalSince1970
        let ids = query("""
            WITH RECURSIVE tree(id) AS (
                SELECT id FROM pages WHERE id = ?
                UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id = t.id
            ) SELECT id FROM tree
            """, [id]).compactMap { $0["id"] as? String }
        for pageId in ids {
            // Une sous-page déjà à la corbeille garde sa date : elle ne reviendra pas avec sa page parente.
            run("UPDATE pages SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", [now, pageId])
            run("DELETE FROM search WHERE page_id = ?", [pageId])
            removeMarkdown(id: pageId)
            for file in query("SELECT id FROM files WHERE page_id = ? AND deleted_at IS NULL", [pageId]) {
                if let fileId = file["id"] as? String { deleteFile(id: fileId) }
            }
        }
    }

    // MARK: - Images

    func addAsset(id: String, pageId: String?, file: String) {
        run("INSERT INTO assets (id, page_id, file, created_at) VALUES (?, ?, ?, ?)",
            [id, pageId, file, Date().timeIntervalSince1970])
    }

    func setOCR(assetId: String, text: String) {
        run("UPDATE assets SET ocr = ? WHERE id = ?", [text, assetId])
        if let pageId = query("SELECT page_id FROM assets WHERE id = ?", [assetId]).first?["page_id"] as? String {
            reindex(pageId: pageId)
        }
    }

    // MARK: - Recherche

    /// Réindexe une page : titre, texte, et texte lu (OCR) sur les images encore présentes dans la page.
    private func reindex(pageId: String) {
        guard let row = query("SELECT title, plain FROM pages WHERE id = ?", [pageId]).first else { return }
        // SQLite cherche lui-même si l'image est encore dans la page : bien plus rapide que `contains` sur un long contenu.
        let ocr = query("""
            SELECT a.ocr FROM assets a JOIN pages p ON p.id = a.page_id
            WHERE a.page_id = ? AND a.ocr != '' AND instr(p.content, a.file) > 0
            """, [pageId])
            .compactMap { $0["ocr"] as? String }
            .joined(separator: "\n")
        run("DELETE FROM search WHERE page_id = ?", [pageId])
        run("INSERT INTO search (page_id, title, body) VALUES (?, ?, ?)",
            [pageId, row["title"] as? String ?? "", (row["plain"] as? String ?? "") + "\n" + ocr])
    }

    func reindexPublic(pageId: String) {
        reindex(pageId: pageId)
    }

    /// Copie de sauvegarde cohérente de la base (une par jour, les 21 dernières gardées).
    @discardableResult
    func backup(force: Bool = false) -> URL? {
        let folder = directory.appendingPathComponent("backups", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let formatter = DateFormatter()
        formatter.dateFormat = force ? "yyyy-MM-dd-HHmmss" : "yyyy-MM-dd"
        let url = folder.appendingPathComponent("amphi-\(formatter.string(from: Date())).sqlite")
        if !force && FileManager.default.fileExists(atPath: url.path) { return nil }
        do {
            try copyDatabase(to: url)
        } catch {
            Log.info("Sauvegarde impossible : \(error)")
            return nil
        }
        let old = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [])
            .filter { $0.hasPrefix("amphi-") && $0.hasSuffix(".sqlite") }.sorted()
        for name in old.dropLast(21) { try? FileManager.default.removeItem(at: folder.appendingPathComponent(name)) }
        Log.info("Sauvegarde : \(url.lastPathComponent)")
        return url
    }

    /// Instantané cohérent de la base vers `url` (remplace le précédent).
    func snapshot(to url: URL) {
        do {
            try copyDatabase(to: url)
        } catch {
            Log.info("Instantané impossible : \(error)")
        }
    }

    /// Copie la base avec sa propre connexion : peut tourner hors du fil principal, sans bloquer la frappe.
    /// Écrite à part puis renommée : une copie interrompue ne passe jamais pour une sauvegarde.
    private func copyDatabase(to url: URL) throws {
        copyLock.lock()
        defer { copyLock.unlock() }
        let temp = url.deletingLastPathComponent().appendingPathComponent(".\(url.lastPathComponent).tmp")
        try? FileManager.default.removeItem(at: temp)
        var source: OpaquePointer?
        defer { sqlite3_close(source) }
        guard sqlite3_open_v2(directory.appendingPathComponent("amphi.sqlite").path, &source, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else {
            throw StoreError.sqlite(String(cString: sqlite3_errmsg(source)))
        }
        sqlite3_busy_timeout(source, 5000)
        let escaped = temp.path.replacingOccurrences(of: "'", with: "''")
        guard sqlite3_exec(source, "VACUUM INTO '\(escaped)'", nil, nil, nil) == SQLITE_OK else {
            throw StoreError.sqlite(String(cString: sqlite3_errmsg(source)))
        }
        try? FileManager.default.removeItem(at: url)
        try FileManager.default.moveItem(at: temp, to: url)
    }

    /// Écrit le journal WAL dans la base principale (à la fermeture).
    func checkpoint() {
        try? exec("PRAGMA wal_checkpoint(TRUNCATE)")
    }

    func search(_ text: String) -> [[String: Any]] {
        let terms = text
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .map { "\"\($0)\"*" }
        guard !terms.isEmpty else { return [] }
        // \u{1} et \u{2} encadrent les mots trouvés ; l'interface les affiche en surbrillance.
        return query("""
            SELECT s.page_id AS id, p.title AS title, p.icon AS icon,
                   snippet(search, 2, char(1), char(2), '…', 14) AS snippet
            FROM search s JOIN pages p ON p.id = s.page_id
            WHERE search MATCH ? AND p.deleted_at IS NULL
            ORDER BY rank LIMIT 30
            """, [terms.joined(separator: " ")])
    }

    // MARK: - SQLite

    func exec(_ sql: String) throws {
        var error: UnsafeMutablePointer<CChar>?
        if sqlite3_exec(db, sql, nil, nil, &error) != SQLITE_OK {
            let message = error.map { String(cString: $0) } ?? "erreur inconnue"
            sqlite3_free(error)
            throw StoreError.sqlite(message)
        }
    }

    private func prepare(_ sql: String, _ args: [Any?]) -> OpaquePointer? {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else {
            Log.info("SQL invalide : \(String(cString: sqlite3_errmsg(db))) — \(sql)")
            return nil
        }
        for (index, arg) in args.enumerated() {
            let position = Int32(index + 1)
            switch arg {
            case let value as String: sqlite3_bind_text(stmt, position, value, -1, SQLITE_TRANSIENT)
            case let value as Double: sqlite3_bind_double(stmt, position, value)
            case let value as Int: sqlite3_bind_int64(stmt, position, Int64(value))
            default: sqlite3_bind_null(stmt, position)
            }
        }
        return stmt
    }

    @discardableResult
    func run(_ sql: String, _ args: [Any?] = []) -> Bool {
        guard let stmt = prepare(sql, args) else { return false }
        defer { sqlite3_finalize(stmt) }
        let result = sqlite3_step(stmt)
        if result != SQLITE_DONE && result != SQLITE_ROW {
            Log.info("Échec SQL : \(String(cString: sqlite3_errmsg(db)))")
            return false
        }
        return true
    }

    func query(_ sql: String, _ args: [Any?] = []) -> [[String: Any]] {
        guard let stmt = prepare(sql, args) else { return [] }
        defer { sqlite3_finalize(stmt) }
        var rows: [[String: Any]] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            var row: [String: Any] = [:]
            for column in 0..<sqlite3_column_count(stmt) {
                let name = String(cString: sqlite3_column_name(stmt, column))
                switch sqlite3_column_type(stmt, column) {
                case SQLITE_INTEGER: row[name] = Double(sqlite3_column_int64(stmt, column))
                case SQLITE_FLOAT: row[name] = sqlite3_column_double(stmt, column)
                case SQLITE_TEXT: row[name] = String(cString: sqlite3_column_text(stmt, column))
                default: row[name] = NSNull()
                }
            }
            rows.append(row)
        }
        return rows
    }
}

enum StoreError: Error {
    case sqlite(String)
}
