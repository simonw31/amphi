import Foundation

/// Révisions (quiz, flashcards), tâches et export Markdown.
extension Store {
    // MARK: - Texte des images

    /// Texte reconnu sur les images données (URL amphi://asset/…).
    func ocrText(urls: [String]) -> String {
        urls.compactMap { url -> String? in
            guard let file = URL(string: url)?.lastPathComponent else { return nil }
            return query("SELECT ocr FROM assets WHERE file = ?", [file]).first?["ocr"] as? String
        }
        .filter { !$0.isEmpty }
        .joined(separator: "\n\n")
    }

    // MARK: - Quiz

    func saveQuiz(pageId: String?, title: String, data: String) -> String {
        let id = UUID().uuidString.lowercased()
        run("INSERT INTO quizzes (id, page_id, title, data, created_at) VALUES (?, ?, ?, ?, ?)",
            [id, pageId, title, data, Date().timeIntervalSince1970])
        return id
    }

    func listQuizzes(pageId: String) -> [[String: Any]] {
        query("""
            SELECT id, page_id AS pageId, title, data, best, created_at AS createdAt
            FROM quizzes WHERE page_id = ? ORDER BY created_at DESC
            """, [pageId])
    }

    func setQuizBest(id: String, score: Double) {
        run("UPDATE quizzes SET best = MAX(COALESCE(best, 0), ?) WHERE id = ?", [score, id])
    }

    func deleteQuiz(id: String) {
        run("DELETE FROM quizzes WHERE id = ?", [id])
    }

    // MARK: - Flashcards (répétition espacée)

    func addCards(pageId: String?, cards: [[String: Any]]) -> Int {
        let now = Date().timeIntervalSince1970
        var count = 0
        for card in cards {
            guard let front = card["front"] as? String, let back = card["back"] as? String,
                  !front.isEmpty, !back.isEmpty else { continue }
            run("INSERT INTO cards (id, page_id, front, back, due, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                [UUID().uuidString.lowercased(), pageId, front, back, now, now])
            count += 1
        }
        return count
    }

    /// Cartes à revoir maintenant (pages supprimées exclues). `pageId` limite à une page et ses sous-pages.
    func dueCards(pageId: String?, limit: Int) -> [[String: Any]] {
        let now = Date().timeIntervalSince1970
        let scope = pageId == nil ? "" : """
            AND c.page_id IN (
                WITH RECURSIVE tree(id) AS (
                    SELECT id FROM pages WHERE id = ?
                    UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id = t.id
                ) SELECT id FROM tree)
            """
        var args: [Any?] = [now]
        if let pageId { args.append(pageId) }
        args.append(limit)
        return query("""
            SELECT c.id, c.page_id AS pageId, c.front, c.back, c.due, c.interval, c.ease, c.reps, c.lapses,
                   p.title AS pageTitle, p.icon AS pageIcon
            FROM cards c LEFT JOIN pages p ON p.id = c.page_id
            WHERE c.due <= ? AND (p.id IS NULL OR p.deleted_at IS NULL) \(scope)
            ORDER BY c.due LIMIT ?
            """, args)
    }

    func updateCard(id: String, due: Double, interval: Double, ease: Double, reps: Int, lapses: Int) {
        run("UPDATE cards SET due = ?, interval = ?, ease = ?, reps = ?, lapses = ? WHERE id = ?",
            [due, interval, ease, reps, lapses, id])
    }

    func deleteCard(id: String) {
        run("DELETE FROM cards WHERE id = ?", [id])
    }

    func cardStats() -> [String: Any] {
        let now = Date().timeIntervalSince1970
        let row = query("""
            SELECT COUNT(*) AS total, SUM(CASE WHEN c.due <= ? THEN 1 ELSE 0 END) AS due
            FROM cards c LEFT JOIN pages p ON p.id = c.page_id
            WHERE p.id IS NULL OR p.deleted_at IS NULL
            """, [now]).first ?? [:]
        let perPage = query("""
            SELECT c.page_id AS pageId, COUNT(*) AS total FROM cards c GROUP BY c.page_id
            """)
        return [
            "total": row["total"] as? Double ?? 0,
            "due": row["due"] as? Double ?? 0,
            "perPage": Dictionary(uniqueKeysWithValues: perPage.compactMap { r -> (String, Double)? in
                guard let id = r["pageId"] as? String else { return nil }
                return (id, r["total"] as? Double ?? 0)
            }),
        ]
    }

    // MARK: - Corpus pour la prédiction du mot suivant

    /// Texte des pages d'un cours (la page racine donnée et ses sous-pages), ou de toutes les pages.
    func corpus(rootId: String?, limit: Int = 1_500_000) -> String {
        let rows: [[String: Any]]
        if let rootId {
            rows = query("""
                WITH RECURSIVE tree(id) AS (
                    SELECT id FROM pages WHERE id = ?
                    UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id = t.id
                ) SELECT title, plain FROM pages WHERE id IN tree AND deleted_at IS NULL ORDER BY updated_at DESC
                """, [rootId])
        } else {
            rows = query("SELECT title, plain FROM pages WHERE deleted_at IS NULL ORDER BY updated_at DESC")
        }
        var text = ""
        for row in rows {
            text += (row["title"] as? String ?? "") + ".\n" + (row["plain"] as? String ?? "") + "\n"
            // `utf8.count` est immédiat ; `count` relirait tout le texte à chaque page.
            if text.utf8.count > limit { break }
        }
        return text
    }

    // MARK: - Tâches (cases à cocher de toutes les pages)

    func allTasks() -> [[String: Any]] {
        let pages = query("SELECT id, title, icon, content FROM pages WHERE deleted_at IS NULL AND content LIKE '%checkListItem%'")
        var tasks: [[String: Any]] = []
        for page in pages {
            guard let content = page["content"] as? String, let data = content.data(using: .utf8),
                  let blocks = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { continue }
            func walk(_ list: [[String: Any]]) {
                for block in list {
                    if block["type"] as? String == "checkListItem" {
                        let props = block["props"] as? [String: Any] ?? [:]
                        let text = Self.inlineText(block["content"])
                        if !text.trimmingCharacters(in: .whitespaces).isEmpty {
                            tasks.append([
                                "pageId": page["id"] ?? "", "pageTitle": page["title"] ?? "", "pageIcon": page["icon"] ?? "",
                                "blockId": block["id"] ?? "", "text": text, "checked": props["checked"] as? Bool ?? false,
                            ])
                        }
                    }
                    walk(block["children"] as? [[String: Any]] ?? [])
                }
            }
            walk(blocks)
        }
        return tasks
    }

    /// Coche ou décoche une tâche directement dans le contenu de sa page.
    func setTaskChecked(pageId: String, blockId: String, checked: Bool) -> Bool {
        guard let page = query("SELECT title, icon, content, plain FROM pages WHERE id = ?", [pageId]).first,
              let content = page["content"] as? String, let data = content.data(using: .utf8),
              var blocks = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return false }
        var found = false
        func update(_ list: inout [[String: Any]]) {
            for index in list.indices {
                if list[index]["id"] as? String == blockId {
                    var props = list[index]["props"] as? [String: Any] ?? [:]
                    props["checked"] = checked
                    list[index]["props"] = props
                    found = true
                    return
                }
                if var children = list[index]["children"] as? [[String: Any]] {
                    update(&children)
                    list[index]["children"] = children
                }
            }
        }
        update(&blocks)
        guard found, let json = try? JSONSerialization.data(withJSONObject: blocks),
              let string = String(data: json, encoding: .utf8) else { return false }
        return savePage(id: pageId, title: page["title"] as? String ?? "", icon: page["icon"] as? String ?? "",
                        content: string, plain: page["plain"] as? String ?? "")
    }

    /// Ajoute une case à cocher à la fin d'une page (ou de la page « Tâches », créée au besoin).
    func addTask(pageId: String?, text: String) -> [String: Any] {
        var targetId = pageId
        if targetId == nil {
            targetId = query("SELECT id FROM pages WHERE title = 'Tâches' AND parent_id IS NULL AND deleted_at IS NULL AND view != 'board' LIMIT 1")
                .first?["id"] as? String
            if targetId == nil {
                targetId = createPage(parentId: nil, title: "Tâches", icon: "✅", content: "")["id"] as? String
            }
        }
        guard let id = targetId, let page = query("SELECT title, icon, content, plain FROM pages WHERE id = ?", [id]).first else {
            return [:]
        }
        let content = page["content"] as? String ?? ""
        let parsed = content.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [[String: Any]]
        // Tableau blanc (ou contenu illisible) : pas une liste de blocs, on n'y touche surtout pas.
        guard parsed != nil || content.isEmpty else { return [:] }
        var blocks = parsed ?? []
        // On retire le paragraphe vide final que l'éditeur ajoute toujours.
        if let last = blocks.last, last["type"] as? String == "paragraph", Self.inlineText(last["content"]).isEmpty {
            blocks.removeLast()
        }
        let blockId = UUID().uuidString.lowercased()
        blocks.append([
            "id": blockId, "type": "checkListItem", "props": ["checked": false],
            "content": [["type": "text", "text": text, "styles": [:] as [String: Any]]], "children": [] as [Any],
        ])
        guard let json = try? JSONSerialization.data(withJSONObject: blocks), let string = String(data: json, encoding: .utf8) else {
            return [:]
        }
        let plain = (page["plain"] as? String ?? "") + "\n" + text
        guard savePage(id: id, title: page["title"] as? String ?? "", icon: page["icon"] as? String ?? "",
                       content: string, plain: plain) else { return [:] }
        return ["pageId": id, "blockId": blockId]
    }

    private static func inlineText(_ content: Any?) -> String {
        guard let items = content as? [[String: Any]] else { return "" }
        return items.map { item in
            if let text = item["text"] as? String { return text }
            return inlineText(item["content"])
        }.joined()
    }

    // MARK: - Export Markdown (lisible par Claude Code, Codex, Obsidian…)

    func exportMarkdown(id: String, title: String, markdown: String) {
        removeMarkdown(id: id)
        // Page à la corbeille (dernier enregistrement de l'éditeur qui se ferme) : sa copie ne doit pas revenir.
        guard !query("SELECT 1 AS ok FROM pages WHERE id = ? AND deleted_at IS NULL", [id]).isEmpty else { return }
        let cleaned = title
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let name = "\((cleaned.isEmpty ? "Sans titre" : String(cleaned.prefix(80)))) — \(id.prefix(8)).md"
        let path = query("""
            WITH RECURSIVE up(id, parent_id, title, depth) AS (
                SELECT id, parent_id, title, 0 FROM pages WHERE id = ?
                UNION ALL SELECT p.id, p.parent_id, p.title, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id
            ) SELECT title FROM up WHERE depth > 0 ORDER BY depth DESC
            """, [id]).compactMap { $0["title"] as? String }.joined(separator: " / ")
        let header = "# \(title.isEmpty ? "Sans titre" : title)\n\n" + (path.isEmpty ? "" : "_Dans : \(path)_\n\n")
        try? (header + markdown).write(to: markdownDirectory.appendingPathComponent(name), atomically: true, encoding: .utf8)
    }

    func removeMarkdown(id: String) {
        let suffix = " — \(id.prefix(8)).md"
        let files = (try? FileManager.default.contentsOfDirectory(atPath: markdownDirectory.path)) ?? []
        for file in files where file.hasSuffix(suffix) {
            try? FileManager.default.removeItem(at: markdownDirectory.appendingPathComponent(file))
        }
    }
}
