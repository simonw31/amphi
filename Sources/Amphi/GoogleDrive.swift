import AppKit
import CryptoKit
import Network
import Security

/// Google Docs : connexion OAuth (navigateur + PKCE, jeton dans le trousseau) et envoi d'un .docx converti en Google Doc.
/// Portée « drive.file » : Amphi ne voit que les fichiers qu'il a lui-même créés.
final class GoogleDrive {
    struct Upload {
        let id: String
        let url: String
        let shared: Bool
    }

    enum DriveError: LocalizedError {
        case notConfigured, notConnected, http(Int, String), invalid, missingDrive
        var errorDescription: String? {
            switch self {
            case .notConfigured: return "Ajoute l'identifiant client Google dans Réglages › Google Docs."
            case .notConnected: return "Connecte ton compte Google dans Réglages › Google Docs."
            case .missingDrive:
                return "Google n'a pas donné l'accès à Drive. Reconnecte-toi et coche la case « Afficher, modifier, créer et supprimer uniquement les fichiers Google Drive que vous utilisez avec cette application »."
            case .http(403, let body) where body.contains("accessNotConfigured") || body.contains("SERVICE_DISABLED"):
                return "L'API Google Drive n'est pas activée dans ton projet Google Cloud : console.cloud.google.com/apis/library/drive.googleapis.com › Activer."
            case .http(let code, let body): return "Google a répondu \(code) : \(body.prefix(200))"
            case .invalid: return "Réponse de Google illisible."
            }
        }
    }

    private let keychainService = "fr.wlodarczak.amphi.google"
    private var accessToken: (value: String, expires: Date)?
    private var listener: NWListener?

    var clientId: String { UserDefaults.standard.string(forKey: "google.clientId") ?? "" }
    var clientSecret: String { UserDefaults.standard.string(forKey: "google.clientSecret") ?? "" }
    var isConfigured: Bool { !clientId.isEmpty }
    var isConnected: Bool { refreshToken != nil }

    func configure(clientId: String, clientSecret: String) {
        UserDefaults.standard.set(clientId.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "google.clientId")
        UserDefaults.standard.set(clientSecret.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "google.clientSecret")
    }

    var status: [String: Any] {
        ["configured": isConfigured, "connected": isConnected, "email": UserDefaults.standard.string(forKey: "google.email") ?? NSNull()]
    }

    // MARK: - Connexion

    /// Ouvre la page de connexion Google ; la réponse revient sur un petit serveur local (127.0.0.1).
    func connect(completion: @escaping (Result<Void, Error>) -> Void) {
        guard isConfigured else { return completion(.failure(DriveError.notConfigured)) }
        let verifier = Self.randomString(64)
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        let state = Self.randomString(24)
        do {
            let listener = try NWListener(using: .tcp, on: .any)
            self.listener = listener
            listener.newConnectionHandler = { [weak self] connection in
                self?.receive(connection, state: state, verifier: verifier, port: listener.port?.rawValue ?? 0, completion: completion)
            }
            listener.stateUpdateHandler = { [weak self] newState in
                guard case .ready = newState, let port = listener.port?.rawValue, let self else { return }
                var components = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
                components.queryItems = [
                    .init(name: "client_id", value: self.clientId),
                    .init(name: "redirect_uri", value: "http://127.0.0.1:\(port)"),
                    .init(name: "response_type", value: "code"),
                    .init(name: "scope", value: "https://www.googleapis.com/auth/drive.file openid email"),
                    .init(name: "code_challenge", value: challenge),
                    .init(name: "code_challenge_method", value: "S256"),
                    .init(name: "access_type", value: "offline"),
                    .init(name: "prompt", value: "consent"),
                    .init(name: "state", value: state),
                ]
                DispatchQueue.main.async { NSWorkspace.shared.open(components.url!) }
            }
            listener.start(queue: .main)
        } catch {
            completion(.failure(error))
        }
    }

    private func receive(_ connection: NWConnection, state: String, verifier: String, port: UInt16,
                         completion: @escaping (Result<Void, Error>) -> Void) {
        connection.start(queue: .main)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, _ in
            guard let self, let data, let request = String(data: data, encoding: .utf8),
                  let line = request.split(separator: "\r\n").first,
                  let path = line.split(separator: " ").dropFirst().first,
                  let items = URLComponents(string: "http://127.0.0.1\(path)")?.queryItems else { return }
            let value = { (name: String) in items.first { $0.name == name }?.value }
            let ok = value("state") == state && value("code") != nil
            let page = ok
                ? "<h2>Amphi est connecté à Google Docs.</h2><p>Tu peux fermer cet onglet et revenir dans Amphi.</p>"
                : "<h2>Connexion annulée.</h2><p>\(value("error") ?? "")</p>"
            let body = "<!doctype html><meta charset=utf-8><body style='font-family:-apple-system;padding:40px'>\(page)</body>"
            let response = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
            connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
            self.listener?.cancel()
            self.listener = nil
            guard ok, let code = value("code") else { return completion(.failure(DriveError.invalid)) }
            self.tokenRequest([
                "code": code, "code_verifier": verifier, "grant_type": "authorization_code",
                "redirect_uri": "http://127.0.0.1:\(port)",
            ]) { result in
                switch result {
                case .success(let json):
                    // Google laisse décocher l'accès Drive sur sa page : sans lui, rien ne peut être envoyé.
                    if let scope = json["scope"] as? String, !scope.contains("drive.file") {
                        Log.info("Google : connexion sans l'accès Drive (\(scope))")
                        self.accessToken = nil
                        return completion(.failure(DriveError.missingDrive))
                    }
                    if let refresh = json["refresh_token"] as? String { self.refreshToken = refresh }
                    if let email = Self.email(fromIDToken: json["id_token"] as? String) {
                        UserDefaults.standard.set(email, forKey: "google.email")
                    }
                    completion(.success(()))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        }
    }

    func disconnect() {
        refreshToken = nil
        accessToken = nil
        UserDefaults.standard.removeObject(forKey: "google.email")
        UserDefaults.standard.removeObject(forKey: "google.folderId")
    }

    // MARK: - Envoi

    /// Crée (ou remplace le contenu de) un Google Doc à partir d'un .docx, dans le dossier « Amphi » du Drive.
    func upload(docx: Data, name: String, existingId: String?, share: Bool, retried: Bool = false,
                completion: @escaping (Result<Upload, Error>) -> Void) {
        withToken { [weak self] token in
            guard let self else { return }
            guard let token else { return completion(.failure(DriveError.notConnected)) }
            self.folder(token: token) { folderId in
                let request = self.uploadRequest(docx: docx, name: name, existingId: existingId, folderId: folderId, token: token)
                self.send(request) { result in
                    // Jeton sans l'accès Drive (case décochée chez Google) : on redemande la connexion, une fois.
                    if !retried, case .failure(let error) = result, case DriveError.http(403, let body) = error,
                       body.contains("insufficient") || body.contains("ACCESS_TOKEN_SCOPE_INSUFFICIENT") {
                        Log.info("Google : accès Drive manquant, nouvelle connexion")
                        self.refreshToken = nil
                        self.accessToken = nil
                        UserDefaults.standard.removeObject(forKey: "google.folderId")
                        return self.connect { outcome in
                            switch outcome {
                            case .success: self.upload(docx: docx, name: name, existingId: existingId, share: share, retried: true, completion: completion)
                            case .failure(let error): completion(.failure(error))
                            }
                        }
                    }
                    self.finishUpload(result, docx: docx, name: name, existingId: existingId, share: share, token: token, completion: completion)
                }
            }
        }
    }

    private func uploadRequest(docx: Data, name: String, existingId: String?, folderId: String?, token: String) -> URLRequest {
        let docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        var metadata: [String: Any] = ["name": name]
        if existingId == nil {
            metadata["mimeType"] = "application/vnd.google-apps.document"
            if let folderId { metadata["parents"] = [folderId] }
        }
        let boundary = "amphi-\(UUID().uuidString)"
        var body = Data()
        body.append(Data("--\(boundary)\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".utf8))
        body.append((try? JSONSerialization.data(withJSONObject: metadata)) ?? Data())
        body.append(Data("\r\n--\(boundary)\r\nContent-Type: \(docxType)\r\n\r\n".utf8))
        body.append(docx)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        let base = "https://www.googleapis.com/upload/drive/v3/files"
        let path = existingId.map { "\(base)/\($0)" } ?? base
        var request = URLRequest(url: URL(string: "\(path)?uploadType=multipart&fields=id,webViewLink")!)
        request.httpMethod = existingId == nil ? "POST" : "PATCH"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("multipart/related; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        return request
    }

    private func finishUpload(_ result: Result<[String: Any], Error>, docx: Data, name: String, existingId: String?, share: Bool,
                              token: String, completion: @escaping (Result<Upload, Error>) -> Void) {
        switch result {
        case .failure(let error):
            // Document supprimé côté Drive : on en recrée un.
            if existingId != nil, case DriveError.http(let code, _) = error, code == 404 {
                return upload(docx: docx, name: name, existingId: nil, share: share, completion: completion)
            }
            completion(.failure(error))
        case .success(let json):
            guard let id = json["id"] as? String else { return completion(.failure(DriveError.invalid)) }
            let link = json["webViewLink"] as? String ?? "https://docs.google.com/document/d/\(id)/edit"
            guard share else { return completion(.success(Upload(id: id, url: link, shared: false))) }
            shareAnyone(id: id, token: token) { ok in completion(.success(Upload(id: id, url: link, shared: ok))) }
        }
    }

    /// Lien de partage : toute personne qui a le lien peut lire (et commenter).
    private func shareAnyone(id: String, token: String, completion: @escaping (Bool) -> Void) {
        var request = URLRequest(url: URL(string: "https://www.googleapis.com/drive/v3/files/\(id)/permissions")!)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["role": "commenter", "type": "anyone"])
        send(request) { completion((try? $0.get()) != nil) }
    }

    /// Dossier « Amphi » à la racine du Drive (créé une fois).
    private func folder(token: String, completion: @escaping (String?) -> Void) {
        if let id = UserDefaults.standard.string(forKey: "google.folderId") { return completion(id) }
        var request = URLRequest(url: URL(string: "https://www.googleapis.com/drive/v3/files?fields=id")!)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["name": "Amphi", "mimeType": "application/vnd.google-apps.folder"])
        send(request) { result in
            let id = (try? result.get())?["id"] as? String
            if let id { UserDefaults.standard.set(id, forKey: "google.folderId") }
            completion(id)
        }
    }

    // MARK: - Jetons

    private func withToken(_ completion: @escaping (String?) -> Void) {
        if let token = accessToken, token.expires > Date().addingTimeInterval(60) { return completion(token.value) }
        guard let refresh = refreshToken else { return completion(nil) }
        tokenRequest(["refresh_token": refresh, "grant_type": "refresh_token"]) { [weak self] result in
            // Accès expiré (tous les 7 jours tant que l'app Google est en mode test) ou retiré :
            // on rouvre la connexion dans le navigateur, puis on reprend l'envoi.
            if let self, case .failure(let error) = result, case DriveError.http(_, let body) = error, body.contains("invalid_grant") {
                Log.info("Google : accès expiré, nouvelle connexion")
                self.refreshToken = nil
                self.accessToken = nil
                self.connect { outcome in
                    if case .success = outcome { self.withToken(completion) } else { completion(nil) }
                }
                return
            }
            completion((try? result.get())?["access_token"] as? String)
        }
    }

    private func tokenRequest(_ params: [String: String], completion: @escaping (Result<[String: Any], Error>) -> Void) {
        var all = params
        all["client_id"] = clientId
        if !clientSecret.isEmpty { all["client_secret"] = clientSecret }
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = all.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")" }
            .joined(separator: "&").data(using: .utf8)
        send(request) { [weak self] result in
            if case .success(let json) = result, let token = json["access_token"] as? String {
                self?.accessToken = (token, Date().addingTimeInterval(json["expires_in"] as? Double ?? 3000))
            }
            completion(result)
        }
    }

    private func send(_ request: URLRequest, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                if let error { return completion(.failure(error)) }
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                guard (200..<300).contains(code) else { return completion(.failure(DriveError.http(code, body))) }
                let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
                completion(.success(json))
            }
        }.resume()
    }

    // MARK: - Trousseau

    private var refreshToken: String? {
        get {
            var item: CFTypeRef?
            let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService,
                                        kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
            guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }
        set {
            let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService]
            SecItemDelete(query as CFDictionary)
            guard let newValue else { return }
            var add = query
            add[kSecValueData as String] = Data(newValue.utf8)
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    private static func randomString(_ length: Int) -> String {
        let chars = Array("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        return String((0..<length).map { _ in chars[Int.random(in: 0..<chars.count)] })
    }

    private static func email(fromIDToken token: String?) -> String? {
        guard let part = token?.split(separator: ".").dropFirst().first else { return nil }
        var base64 = String(part).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        guard let data = Data(base64Encoded: base64),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["email"] as? String
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
