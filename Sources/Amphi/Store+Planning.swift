import Foundation

/// Planning (événements, emploi du temps), historique des agents, versions des pages et corbeille.
extension Store {
    func migratePlanning() {
        try? exec("""
            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                start REAL NOT NULL,
                end REAL NOT NULL,
                all_day INTEGER NOT NULL DEFAULT 0,
                kind TEXT NOT NULL DEFAULT 'event',
                page_id TEXT,
                recurrence TEXT NOT NULL DEFAULT '',
                until REAL,
                notes TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '',
                done INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL,
                deleted_at REAL
            );
            CREATE INDEX IF NOT EXISTS events_start ON events(start);
            CREATE TABLE IF NOT EXISTS agent_runs (
                id TEXT PRIMARY KEY,
                thread TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                kind TEXT NOT NULL DEFAULT '',
                scope TEXT NOT NULL DEFAULT '[]',
                prompt TEXT NOT NULL DEFAULT '',
                result TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT '',
                engine TEXT NOT NULL DEFAULT '',
                error TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL,
                finished_at REAL
            );
            CREATE INDEX IF NOT EXISTS agent_runs_created ON agent_runs(created_at);
            """)
    }

    // MARK: - Planning

    func listEvents() -> [[String: Any]] {
        query("""
            SELECT id, title, start, end, all_day AS allDay, kind, page_id AS pageId, recurrence, until, notes, color, done
            FROM events WHERE deleted_at IS NULL ORDER BY start
            """).map { row in
            var row = row
            row["allDay"] = (row["allDay"] as? Double ?? 0) != 0
            row["done"] = (row["done"] as? Double ?? 0) != 0
            return row
        }
    }

    /// Crée ou met à jour un événement (même id → mise à jour).
    func saveEvent(_ e: [String: Any]) -> String {
        let id = (e["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString.lowercased()
        run("""
            INSERT INTO events (id, title, start, end, all_day, kind, page_id, recurrence, until, notes, color, done, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, start = excluded.start, end = excluded.end,
                all_day = excluded.all_day, kind = excluded.kind, page_id = excluded.page_id, recurrence = excluded.recurrence,
                until = excluded.until, notes = excluded.notes, color = excluded.color, done = excluded.done
            """, [
                id, e["title"] as? String ?? "", e["start"] as? Double ?? 0, e["end"] as? Double ?? 0,
                (e["allDay"] as? Bool ?? false) ? 1 : 0, e["kind"] as? String ?? "event", e["pageId"] as? String,
                e["recurrence"] as? String ?? "", e["until"] as? Double, e["notes"] as? String ?? "", e["color"] as? String ?? "",
                (e["done"] as? Bool ?? false) ? 1 : 0, Date().timeIntervalSince1970,
            ])
        return id
    }

    func deleteEvent(id: String) {
        run("UPDATE events SET deleted_at = ? WHERE id = ?", [Date().timeIntervalSince1970, id])
    }

    // MARK: - Historique des agents

    func listRuns(limit: Int) -> [[String: Any]] {
        query("""
            SELECT id, thread, title, kind, scope, prompt, result, status, engine, error, created_at AS createdAt, finished_at AS finishedAt
            FROM agent_runs ORDER BY created_at DESC LIMIT ?
            """, [limit])
    }

    func saveRun(_ r: [String: Any]) {
        run("""
            INSERT INTO agent_runs (id, thread, title, kind, scope, prompt, result, status, engine, error, created_at, finished_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, result = excluded.result, status = excluded.status,
                error = excluded.error, finished_at = excluded.finished_at, scope = excluded.scope, prompt = excluded.prompt
            """, [
                r["id"] as? String ?? UUID().uuidString.lowercased(), r["thread"] as? String ?? "", r["title"] as? String ?? "",
                r["kind"] as? String ?? "", r["scope"] as? String ?? "[]", r["prompt"] as? String ?? "", r["result"] as? String ?? "",
                r["status"] as? String ?? "", r["engine"] as? String ?? "", r["error"] as? String ?? "",
                r["createdAt"] as? Double ?? Date().timeIntervalSince1970, r["finishedAt"] as? Double,
            ])
    }

    func deleteRun(id: String) {
        run("DELETE FROM agent_runs WHERE id = ? OR thread = ?", [id, id])
    }

    // MARK: - Versions et corbeille

    func listVersions(pageId: String) -> [[String: Any]] {
        query("SELECT rowid AS id, title, created_at AS createdAt, length(content) AS size FROM versions WHERE page_id = ? ORDER BY created_at DESC LIMIT 200", [pageId])
    }

    func getVersion(id: Int) -> [String: Any]? {
        query("SELECT rowid AS id, page_id AS pageId, title, content, created_at AS createdAt FROM versions WHERE rowid = ?", [id]).first
    }

    /// Instantané immédiat (avant une restauration ou une modification par l'IA).
    func snapshot(pageId: String) {
        guard let page = getPage(id: pageId), let content = page["content"] as? String, !content.isEmpty else { return }
        run("INSERT INTO versions (page_id, title, content, created_at) VALUES (?, ?, ?, ?)",
            [pageId, page["title"] as? String ?? "", content, Date().timeIntervalSince1970])
    }

    func listTrash() -> [[String: Any]] {
        query("""
            SELECT id, parent_id AS parentId, title, icon, deleted_at AS deletedAt FROM pages
            WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 300
            """)
    }

    /// Restaure une page supprimée (et celles supprimées en même temps qu'elle, dessous) ; remonte à la racine si son parent n'existe plus.
    func restorePage(id: String) {
        guard let row = query("SELECT parent_id, deleted_at FROM pages WHERE id = ?", [id]).first,
              let deletedAt = row["deleted_at"] as? Double else { return }
        let ids = query("""
            WITH RECURSIVE tree(id) AS (
                SELECT id FROM pages WHERE id = ?
                UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id = t.id
            ) SELECT id FROM tree
            """, [id]).compactMap { $0["id"] as? String }
        for pageId in ids {
            run("UPDATE pages SET deleted_at = NULL WHERE id = ? AND abs(deleted_at - ?) < 2", [pageId, deletedAt])
            // Les fichiers rangés sur la page sont partis avec elle : ils reviennent avec elle.
            run("UPDATE files SET deleted_at = NULL WHERE page_id = ? AND abs(deleted_at - ?) < 2", [pageId, deletedAt])
            reindexPublic(pageId: pageId)
        }
        if let parent = row["parent_id"] as? String,
           query("SELECT 1 AS ok FROM pages WHERE id = ? AND deleted_at IS NULL", [parent]).isEmpty {
            run("UPDATE pages SET parent_id = NULL WHERE id = ?", [id])
        }
        run("UPDATE files SET deleted_at = NULL WHERE page_id IN (\(ids.map { _ in "?" }.joined(separator: ",")))", ids)
    }
}
