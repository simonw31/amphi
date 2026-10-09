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

    // MARK: - Tâches

    /// Lance une tâche. `images` contient des URL amphi://asset/… ; le texte reconnu (OCR) est ajouté au prompt par l'appelant.
    func run(id: String, engine: Engine, system: String, prompt: String, images: [String], web: Bool = false,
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
            var arguments = ["-p", "--output-format", "text", "--no-session-persistence",
                             "--strict-mcp-config", "--system-prompt", system]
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
            var arguments = (web ? ["--search"] : []) + ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
                             "--color", "never", "-o", file.path]
            for image in files { arguments += ["-i", image] }
            process.arguments = arguments + ["\(system)\n\n\(prompt)"]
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
        output.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            outputLock.lock(); stdout.append(chunk); outputLock.unlock()
        }
        errors.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            outputLock.lock(); stderr.append(chunk); outputLock.unlock()
        }

        process.terminationHandler = { [weak self] process in
            output.fileHandleForReading.readabilityHandler = nil
            errors.fileHandleForReading.readabilityHandler = nil
            outputLock.lock()
            stdout.append(output.fileHandleForReading.readDataToEndOfFile())
            stderr.append(errors.fileHandleForReading.readDataToEndOfFile())
            outputLock.unlock()
            let cancelled = self?.finish(id) ?? false
            var text = String(data: stdout, encoding: .utf8) ?? ""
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
                Log.info("Agent \(engine.rawValue) en échec (\(process.terminationStatus)) : \(log.suffix(800))")
                result = .failure(.failed(String(log.trimmingCharacters(in: .whitespacesAndNewlines).suffix(300))))
            }
            DispatchQueue.main.async { completion(result) }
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
        let deadline = Date().addingTimeInterval(timeout)
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        while process.isRunning && Date() < deadline { usleep(20_000) }
        if process.isRunning { process.terminate() }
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
