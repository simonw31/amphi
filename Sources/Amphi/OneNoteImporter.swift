import Foundation

/// Import des blocs-notes OneNote par Microsoft Graph (la version à jour, telle qu'en ligne).
/// Le jeton d'accès est fourni par l'interface à chaque appel et n'est jamais enregistré.
/// Les images sont rangées comme les photos d'Amphi (OCR compris), les pièces jointes comme fichiers de la page.
final class OneNoteImporter {
    struct GraphError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private let base = "https://graph.microsoft.com/v1.0/me/onenote"
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 60
        return URLSession(configuration: config)
    }()

    // MARK: - Requêtes

    /// GET avec le jeton ; patiente et réessaie quand Graph limite le débit (429, 503).
    private func get(_ url: URL, token: String, attempt: Int = 0) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw GraphError(message: "Réponse inattendue de Microsoft.") }
        if (http.statusCode == 429 || http.statusCode == 503 || http.statusCode == 504), attempt < 6 {
            let wait = Double(http.value(forHTTPHeaderField: "Retry-After") ?? "") ?? pow(2, Double(attempt + 1))
            try await Task.sleep(nanoseconds: UInt64(min(wait, 60) * 1_000_000_000))
            return try await get(url, token: token, attempt: attempt + 1)
        }
        if http.statusCode == 401 { throw GraphError(message: "Le jeton Microsoft a expiré ou n'est pas valable. Recopie-le depuis Graph Explorer.") }
        if http.statusCode == 403 { throw GraphError(message: "Accès refusé : dans Graph Explorer, accorde la permission « Notes.Read » puis recopie le jeton.") }
        guard (200..<300).contains(http.statusCode) else {
            let body = String(data: data, encoding: .utf8) ?? ""
            throw GraphError(message: "Microsoft a répondu \(http.statusCode) : \(body.prefix(200))")
        }
        return (data, http)
    }

    private func json(_ path: String, token: String) async throws -> [String: Any] {
        guard let url = URL(string: path.hasPrefix("http") ? path : base + path) else { throw GraphError(message: "Adresse invalide : \(path)") }
        let (data, _) = try await get(url, token: token)
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    /// Toutes les valeurs d'une liste Graph, pages suivantes comprises.
    private func list(_ path: String, token: String) async throws -> [[String: Any]] {
        var out: [[String: Any]] = []
        var next: String? = path
        while let current = next {
            let page = try await json(current, token: token)
            out += page["value"] as? [[String: Any]] ?? []
            next = page["@odata.nextLink"] as? String
        }
        return out
    }

    // MARK: - Arborescence

    /// Blocs-notes → groupes de sections → sections → pages (titre, niveau, ordre, dates).
    func tree(token: String) async throws -> [[String: Any]] {
        let notebooks = try await list("/notebooks?$select=id,displayName,lastModifiedDateTime&$orderby=displayName", token: token)
        var out: [[String: Any]] = []
        for notebook in notebooks {
            guard let id = notebook["id"] as? String else { continue }
            out.append([
                "id": id,
                "name": notebook["displayName"] as? String ?? "Bloc-notes",
                "sections": try await sections(parent: "/notebooks/\(id)", token: token),
                "groups": try await groups(parent: "/notebooks/\(id)", token: token),
            ])
        }
        return out
    }

    private func groups(parent: String, token: String) async throws -> [[String: Any]] {
        let list = try await self.list("\(parent)/sectionGroups?$select=id,displayName", token: token)
        var out: [[String: Any]] = []
        for group in list {
            guard let id = group["id"] as? String else { continue }
            out.append([
                "id": id,
                "name": group["displayName"] as? String ?? "Groupe",
                "sections": try await sections(parent: "/sectionGroups/\(id)", token: token),
                "groups": try await groups(parent: "/sectionGroups/\(id)", token: token),
            ])
        }
        return out
    }

    private func sections(parent: String, token: String) async throws -> [[String: Any]] {
        let list = try await self.list("\(parent)/sections?$select=id,displayName", token: token)
        var out: [[String: Any]] = []
        for section in list {
            guard let id = section["id"] as? String else { continue }
            let pages = try await self.list("/sections/\(id)/pages?$select=id,title,level,order,createdDateTime,lastModifiedDateTime&pagelevel=true&$top=100", token: token)
            out.append([
                "id": id,
                "name": section["displayName"] as? String ?? "Section",
                "pages": pages
                    .sorted { ($0["order"] as? Int ?? 0) < ($1["order"] as? Int ?? 0) }
                    .map { page in
                        [
                            "id": page["id"] as? String ?? "",
                            "title": page["title"] as? String ?? "",
                            "level": page["level"] as? Int ?? 0,
                            "created": page["createdDateTime"] as? String ?? "",
                            "modified": page["lastModifiedDateTime"] as? String ?? "",
                        ] as [String: Any]
                    },
            ])
        }
        return out
    }

    // MARK: - Contenu d'une page

    /// HTML de la page, avec les images enregistrées dans Amphi et les pièces jointes rangées dans la page.
    func page(id: String, token: String, amphiPageId: String, app: AppDelegate) async throws -> [String: Any] {
        guard let url = URL(string: "\(base)/pages/\(id)/content") else { throw GraphError(message: "Page introuvable") }
        let (data, _) = try await get(url, token: token)
        var html = String(data: data, encoding: .utf8) ?? ""
        var images = 0
        var failedImages = 0
        var attachments = 0

        // Images : la meilleure résolution disponible, enregistrée comme une photo (texte lisible et cherchable).
        for tag in Self.matches(#"<img\b[^>]*>"#, in: html) {
            let source = Self.attribute("data-fullres-src", in: tag) ?? Self.attribute("src", in: tag)
            guard let source, source.contains("graph.microsoft.com") || source.contains("onenote"), let imageURL = URL(string: source) else { continue }
            do {
                let (bytes, _) = try await get(imageURL, token: token)
                let local: String? = await withCheckedContinuation { done in
                    DispatchQueue.main.async { app.importImageData(bytes, pageId: amphiPageId) { done.resume(returning: $0) } }
                }
                if let local {
                    let alt = Self.attribute("alt", in: tag) ?? ""
                    html = html.replacingOccurrences(of: tag, with: "<img src=\"\(local)\" alt=\"\(Self.escape(alt))\">")
                    images += 1
                } else {
                    failedImages += 1
                }
            } catch {
                failedImages += 1
                Log.info("OneNote : image non récupérée (\(error.localizedDescription))")
            }
        }

        // Pièces jointes (PDF, Word…) : rangées dans la page, et un lien à leur place.
        for tag in Self.matches(#"<object\b[^>]*>(?:\s*</object>)?"#, in: html) {
            guard let source = Self.attribute("data", in: tag), let fileURL = URL(string: source) else { continue }
            let name = Self.attribute("data-attachment", in: tag) ?? "Pièce jointe"
            do {
                let (bytes, _) = try await get(fileURL, token: token)
                let file: [String: Any]? = await MainActor.run { try? app.store?.addFile(data: bytes, name: name, pageId: amphiPageId) }
                if let fileId = file?["id"] as? String {
                    let ext = (name as NSString).pathExtension
                    html = html.replacingOccurrences(of: tag, with: "<p><a href=\"\(SchemeHandler.scheme)://file/\(fileId)\(ext.isEmpty ? "" : ".\(ext)")\">📎 \(Self.escape(name))</a></p>")
                    attachments += 1
                }
            } catch {
                Log.info("OneNote : pièce jointe non récupérée (\(name))")
            }
        }
        return ["html": html, "images": images, "failedImages": failedImages, "attachments": attachments]
    }

    // MARK: - Outils

    private static func matches(_ pattern: String, in text: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return [] }
        let range = NSRange(text.startIndex..., in: text)
        return Array(Set(regex.matches(in: text, range: range).compactMap { Range($0.range, in: text).map { String(text[$0]) } }))
    }

    private static func attribute(_ name: String, in tag: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: "\\b\(name)\\s*=\\s*\"([^\"]*)\"", options: [.caseInsensitive]),
              let match = regex.firstMatch(in: tag, range: NSRange(tag.startIndex..., in: tag)),
              let range = Range(match.range(at: 1), in: tag) else { return nil }
        return String(tag[range]).replacingOccurrences(of: "&amp;", with: "&")
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "\"", with: "&quot;").replacingOccurrences(of: "<", with: "&lt;")
    }
}
