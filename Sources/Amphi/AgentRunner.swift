import Foundation

/// Lance les agents installés sur le Mac (Claude Code et Codex) en mode non interactif.
/// Chaque tâche tourne dans un processus à part ; plusieurs peuvent tourner en même temps.
final class AgentRunner {
    enum Engine: String { case claude, codex }

    struct Status {
        var claudePath: String?
        var claudeLoggedIn = false
        var codexPath: String?
        var codexLoggedIn = false

        var json: [String: Any] {
            [
                "claude": ["installed": claudePath != nil, "loggedIn": claudeLoggedIn],
                "codex": ["installed": codexPath != nil, "loggedIn": codexLoggedIn],
            ]
        }
    }

    private(set) var status = Status()
    private var environment = ProcessInfo.processInfo.environment
    /// Environnement du shell de connexion (PATH du Terminal), pour lancer python3, Rscript…
    var shellEnvironment: [String: String] { environment }
    private var running: [String: Process] = [:]
    private let lock = NSLock()
    private let workDirectory: URL
    private let assetsDirectory: URL
    private let queue = DispatchQueue(label: "amphi.agents", qos: .userInitiated, attributes: .concurrent)

    init(directory: URL, assetsDirectory: URL) {
        workDirectory = directory.appendingPathComponent("agent", isDirectory: true)
        self.assetsDirectory = assetsDirectory
        try? FileManager.default.createDirectory(at: workDirectory, withIntermediateDirectories: true)
    }

    /// Repère les outils et leur connexion. Une app lancée depuis le Finder n'a pas le PATH du Terminal :
    /// on le récupère auprès du shell de connexion.
    func detect(completion: @escaping (Status) -> Void) {
        queue.async { [self] in
            if let path = Self.capture("/bin/zsh", ["-lc", "printf %s \"$PATH\""], environment: environment, timeout: 10),
               !path.isEmpty {
                environment["PATH"] = path
            }
            let home = FileManager.default.homeDirectoryForCurrentUser.path
            var found = Status()
            found.claudePath = locate("claude", candidates: [
                "\(home)/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
            ])
            found.codexPath = locate("codex", candidates: [
                "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
                "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
                "/Applications/Codex.app/Contents/Resources/codex",
            ])
            if let claude = found.claudePath,
               let output = Self.capture(claude, ["auth", "status"], environment: environment, timeout: 15),
               let data = output.data(using: .utf8),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                found.claudeLoggedIn = json["loggedIn"] as? Bool ?? false
            }
            if let codex = found.codexPath,
               let output = Self.capture(codex, ["login", "status"], environment: environment, timeout: 15) {
                found.codexLoggedIn = output.localizedCaseInsensitiveContains("logged in")
                    && !output.localizedCaseInsensitiveContains("not logged in")
            }
            Log.info("Agents : claude=\(found.claudePath ?? "absent") connecté=\(found.claudeLoggedIn), codex=\(found.codexPath ?? "absent") connecté=\(found.codexLoggedIn)")
            DispatchQueue.main.async {
                self.status = found
                completion(found)
            }
        }
    }

    private func locate(_ name: String, candidates: [String]) -> String? {
        if let path = Self.capture("/bin/zsh", ["-lc", "command -v \(name)"], environment: environment, timeout: 10)?
            .trimmingCharacters(in: .whitespacesAndNewlines), !path.isEmpty,
           FileManager.default.isExecutableFile(atPath: path) {
            return path
        }
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    // MARK: - Modèles

    /// Modèle et effort choisis dans les réglages (pref « agents.models »), sinon ceux par défaut de l'outil.
    static func chosenModel(for engine: Engine) -> (model: String?, effort: String?) {
        guard let raw = UserDefaults.standard.string(forKey: "pref.agents.models"),
              let json = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let entry = json[engine.rawValue] as? [String: Any] else { return (nil, nil) }
        // Un nom de modèle sûr : lettres, chiffres, points, tirets, deux-points.
        let safe = { (value: Any?) -> String? in
            guard let text = (value as? String)?.trimmingCharacters(in: .whitespaces), !text.isEmpty,
                  text.range(of: "^[A-Za-z0-9._:\\[\\]-]+$", options: .regularExpression) != nil else { return nil }
            return text
        }
        return (safe(entry["model"]), safe(entry["effort"]))
    }

    /// Modèles proposés : la liste de Codex (son cache local) et les alias de Claude Code, avec les réglages par défaut.
    static func catalog() -> [String: Any] {
        let home = FileManager.default.homeDirectoryForCurrentUser
        var codexModels: [[String: Any]] = []
        if let data = try? Data(contentsOf: home.appendingPathComponent(".codex/models_cache.json")),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let models = json["models"] as? [[String: Any]] {
            for model in models where (model["visibility"] as? String ?? "list") == "list" {
                guard let slug = model["slug"] as? String else { continue }
                let efforts = (model["supported_reasoning_levels"] as? [Any] ?? []).compactMap { level -> String? in
                    (level as? [String: Any])?["effort"] as? String ?? level as? String
                }
                codexModels.append(["id": slug, "name": model["display_name"] as? String ?? slug, "efforts": efforts])
            }
        }
        var codexDefault: [String: String] = [:]
        if let config = try? String(contentsOf: home.appendingPathComponent(".codex/config.toml"), encoding: .utf8) {
            for line in config.split(separator: "\n") {
                let parts = line.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                guard parts.count == 2 else { continue }
                let value = parts[1].trimmingCharacters(in: CharacterSet(charactersIn: "\""))
                if parts[0] == "model" { codexDefault["model"] = value }
                if parts[0] == "model_reasoning_effort" { codexDefault["effort"] = value }
                if line.hasPrefix("[") { break }
            }
        }
        let claudeEfforts = ["low", "medium", "high", "xhigh", "max"]
        let claudeModels: [[String: Any]] = [
            ["id": "opus", "name": "Opus (le plus capable)", "efforts": claudeEfforts],
            ["id": "fable", "name": "Fable", "efforts": claudeEfforts],
            ["id": "sonnet", "name": "Sonnet (rapide)", "efforts": claudeEfforts],
            ["id": "haiku", "name": "Haiku (très rapide)", "efforts": claudeEfforts],
        ]
        return [
            "codex": ["models": codexModels, "default": codexDefault],
            "claude": ["models": claudeModels, "default": [:] as [String: String]],
        ]
    }

    // MARK: - Tâches

    /// Lance une tâche. `images` contient des URL amphi://asset/… ; le texte reconnu (OCR) est ajouté au prompt par l'appelant.
    /// Avancement d'une tâche : texte déjà écrit (Claude l'envoie mot à mot) ou étape en cours.
    enum Progress {
        case text(String)
        case step(String)
    }

    func run(id: String, engine: Engine, system: String, prompt: String, images: [String], web: Bool = false,
             model: String? = nil, effort: String? = nil,
             onProgress: ((Progress) -> Void)? = nil,
             completion: @escaping (Result<String, AgentError>) -> Void) {
        let files = images.compactMap { url -> String? in
            guard let name = URL(string: url)?.lastPathComponent else { return nil }
            let path = assetsDirectory.appendingPathComponent(name).path
            return FileManager.default.fileExists(atPath: path) ? path : nil
        }
        let process = Process()
        let output = Pipe()
        let errors = Pipe()
        var outputFile: URL?

        switch engine {
        case .claude:
            guard let path = status.claudePath else { return completion(.failure(.notInstalled(engine))) }
            process.executableURL = URL(fileURLWithPath: path)
            var fullPrompt = prompt
            // stream-json : le texte arrive au fil de l'écriture.
            var arguments = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
                             "--no-session-persistence", "--strict-mcp-config", "--system-prompt", system]
            if let model { arguments += ["--model", model] }
            if let effort { arguments += ["--effort", effort] }
            if web {
                arguments += ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"]
            } else if files.isEmpty {
                arguments += ["--tools", ""]
            } else {
                arguments += ["--tools", "Read", "--allowedTools", "Read", "--add-dir", assetsDirectory.path]
                fullPrompt += "\n\nImages à lire avec l'outil Read :\n" + files.map { "- \($0)" }.joined(separator: "\n")
            }
            process.arguments = arguments + [fullPrompt]
        case .codex:
            guard let path = status.codexPath else { return completion(.failure(.notInstalled(engine))) }
            process.executableURL = URL(fileURLWithPath: path)
            let file = workDirectory.appendingPathComponent("\(id).txt")
            outputFile = file
            // Sans les serveurs MCP ni les plugins de l'utilisateur : plus rapide, moins de jetons.
            var arguments = (web ? ["--search"] : []) + ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
                             "--color", "never", "--json", "-c", "mcp_servers={}", "-c", "features.plugins=false", "-o", file.path]
            if let model { arguments += ["-m", model] }
            if let effort { arguments += ["-c", "model_reasoning_effort=\"\(effort)\""] }
            for image in files { arguments += ["-i", image] }
            // « -i » accepte plusieurs fichiers d'affilée : sans « -- », la consigne serait prise pour une image
            // et Codex attendrait sa consigne sur l'entrée standard.
            process.arguments = arguments + ["--", "\(system)\n\n\(prompt)"]
        }
        process.currentDirectoryURL = workDirectory
        process.environment = environment
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = errors

        // Lire les sorties au fil de l'eau évite qu'un tampon plein bloque le processus.
        var stdout = Data()
        var stderr = Data()
        let outputLock = NSLock()
        // Une seule réponse par tâche, même si la fin est annoncée deux fois (événement puis sortie du processus).
        var answered = false
        let answerLock = NSLock()
        let answer = { (result: Result<String, AgentError>) in
            answerLock.lock()
            let first = !answered
            answered = true
            answerLock.unlock()
            if first { DispatchQueue.main.async { completion(result) } }
        }
        var codexMessage: String?
        var codexWait: DispatchWorkItem?
        // Codex écrit sa réponse puis travaille encore ~6 s avant d'annoncer la fin du tour.
        // Si rien d'autre ne démarre dans la seconde qui suit le message, c'est la réponse : on la rend tout de suite.
        let settleCodex = { (text: String) in
            codexWait?.cancel()
            let work = DispatchWorkItem {
                let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return }
                answer(.success(trimmed))
                process.terminate()
            }
            codexWait = work
            DispatchQueue.global().asyncAfter(deadline: .now() + 1.0, execute: work)
        }

        // Les deux moteurs écrivent des événements JSON, une ligne chacun.
        var lineBuffer = Data()
        var streamed = ""
        var finalText: String?
        let parse = { (line: Data) in
            guard let json = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let type = json["type"] as? String else { return }
            switch (engine, type) {
            case (.claude, "stream_event"):
                guard let event = json["event"] as? [String: Any] else { return }
                if let delta = event["delta"] as? [String: Any], delta["type"] as? String == "text_delta", let piece = delta["text"] as? String {
                    streamed += piece
                    onProgress?(.text(streamed))
                } else if let block = event["content_block"] as? [String: Any], block["type"] as? String == "server_tool_use" || block["type"] as? String == "tool_use" {
                    let name = block["name"] as? String ?? ""
                    onProgress?(.step(name.lowercased().contains("search") ? "search" : name.lowercased().contains("fetch") ? "read" : "tool"))
                }
            case (.claude, "result"):
                finalText = json["result"] as? String
                if json["is_error"] as? Bool != true, let text = finalText?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                    answer(.success(text))
                }
            case (.codex, "turn.completed"):
                // Codex met plusieurs secondes à se fermer après avoir répondu : on n'attend pas.
                if let text = codexMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                    finalText = text
                    answer(.success(text))
                    process.terminate()
                }
            case (.codex, "item.started"), (.codex, "item.completed"):
                guard let item = json["item"] as? [String: Any], let kind = item["type"] as? String else { return }
                if type == "item.started" { codexWait?.cancel() }
                switch kind {
                case "reasoning": onProgress?(.step("think"))
                case "web_search": onProgress?(.step("search"))
                case "agent_message":
                    if type == "item.completed", let text = item["text"] as? String {
                        codexMessage = text
                        onProgress?(.text(text))
                        settleCodex(text)
                    }
                default: break
                }
            default: break
            }
        }
        output.fileHandleForReading.readabilityHandler = { handle in
            // Lu sous le verrou : la fin du processus ne peut pas passer devant un morceau déjà pris.
            outputLock.lock()
            let chunk = handle.availableData
            stdout.append(chunk)
            lineBuffer.append(chunk)
            while let newline = lineBuffer.firstIndex(of: 0x0A) {
                let line = lineBuffer.subdata(in: lineBuffer.startIndex..<newline)
                lineBuffer.removeSubrange(lineBuffer.startIndex...newline)
                parse(line)
            }
            outputLock.unlock()
        }
        errors.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            outputLock.lock(); stderr.append(chunk); outputLock.unlock()
        }

        process.terminationHandler = { [weak self] process in
            output.fileHandleForReading.readabilityHandler = nil
            errors.fileHandleForReading.readabilityHandler = nil
            outputLock.lock()
            let rest = output.fileHandleForReading.readDataToEndOfFile()
            stdout.append(rest)
            lineBuffer.append(rest)
            stderr.append(errors.fileHandleForReading.readDataToEndOfFile())
            outputLock.unlock()
            let cancelled = self?.finish(id) ?? false
            // Les dernières lignes (dont la réponse complète) arrivent souvent avec la fin du processus.
            for line in lineBuffer.split(separator: 0x0A) { parse(Data(line)) }
            var text = finalText ?? (streamed.isEmpty ? (String(data: stdout, encoding: .utf8) ?? "") : streamed)
            if let outputFile, let fromFile = try? String(contentsOf: outputFile, encoding: .utf8) {
                text = fromFile
                try? FileManager.default.removeItem(at: outputFile)
            }
            text = text.trimmingCharacters(in: .whitespacesAndNewlines)
            let log = (String(data: stderr, encoding: .utf8) ?? "") + "\n" + (String(data: stdout, encoding: .utf8) ?? "")
            let result: Result<String, AgentError>
            if cancelled {
                result = .failure(.cancelled)
            } else if process.terminationStatus == 0, !text.isEmpty {
                result = .success(text)
            } else if log.localizedCaseInsensitiveContains("authenticate") || log.localizedCaseInsensitiveContains("login")
                        || log.localizedCaseInsensitiveContains("not logged in") {
                result = .failure(.notLoggedIn(engine))
            } else {
                // Réponse déjà rendue (Codex arrêté après son message) : ce n'est pas un échec.
                answerLock.lock()
                let alreadyAnswered = answered
                answerLock.unlock()
                if alreadyAnswered { return }
                Log.info("Agent \(engine.rawValue) en échec (\(process.terminationStatus)) : \(log.suffix(800))")
                result = .failure(.failed(String(log.trimmingCharacters(in: .whitespacesAndNewlines).suffix(300))))
            }
            answer(result)
        }

        do {
            try process.run()
            lock.lock(); running[id] = process; lock.unlock()
            Log.info("Agent \(engine.rawValue) lancé (tâche \(id))")
            // Garde-fou : une tâche ne doit pas tourner plus de 4 minutes.
            queue.asyncAfter(deadline: .now() + 240) { [weak self] in
                guard let self, self.isRunning(id) else { return }
                Log.info("Tâche \(id) arrêtée après 4 minutes")
                process.terminate()
            }
        } catch {
            completion(.failure(.failed("Lancement impossible : \(error.localizedDescription)")))
        }
    }

    private var cancelledIds = Set<String>()

    func cancel(id: String) {
        lock.lock()
        let process = running[id]
        if process != nil { cancelledIds.insert(id) }
        lock.unlock()
        process?.terminate()
    }

    private func isRunning(_ id: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return running[id] != nil
    }

    /// Retire la tâche de la liste ; renvoie vrai si elle avait été annulée.
    private func finish(_ id: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        running[id] = nil
        return cancelledIds.remove(id) != nil
    }

    private static func capture(_ executable: String, _ arguments: [String], environment: [String: String],
                                timeout: TimeInterval) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = environment
        process.standardInput = FileHandle.nullDevice
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        do { try process.run() } catch { return nil }
        // Le délai court pendant la lecture : elle ne rend la main qu'une fois le processus fini.
        let stop = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: stop)
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        stop.cancel()
        return String(data: data, encoding: .utf8)
    }
}

enum AgentError: Error {
    case notInstalled(AgentRunner.Engine)
    case notLoggedIn(AgentRunner.Engine)
    case cancelled
    case failed(String)

    var message: String {
        switch self {
        case .notInstalled(.claude): return "Claude Code n'est pas installé sur ce Mac."
        case .notInstalled(.codex): return "Codex est introuvable (il vient avec l'app ChatGPT)."
        case .notLoggedIn(.claude): return "Claude Code n'est pas connecté. Dans le Terminal : claude, puis /login."
        case .notLoggedIn(.codex): return "Codex n'est pas connecté. Ouvre ChatGPT › Codex et connecte-toi."
        case .cancelled: return "Annulé."
        case .failed(let detail): return detail.isEmpty ? "L'agent n'a rien renvoyé." : detail
        }
    }

    var code: String {
        switch self {
        case .notInstalled: return "notInstalled"
        case .notLoggedIn: return "notLoggedIn"
        case .cancelled: return "cancelled"
        case .failed: return "failed"
        }
    }
}
