import Foundation

/// Copie des notes sur un serveur de sauvegarde (rsync par SSH, avec une clé dédiée).
/// Envoie un instantané cohérent de la base, les sauvegardes du jour, les images, les fichiers et le Markdown.
/// Rien n'est jamais effacé côté serveur.
final class RemoteBackup {
    private let store: Store
    private var running = false
    private var timer: Timer?

    /// Destination rsync (« utilisateur@machine:/dossier/ »), propre à chaque Mac : rien n'est envoyé tant qu'elle n'est pas réglée.
    private var destination: String { UserDefaults.standard.string(forKey: "backup.remote.destination") ?? "" }
    private var port: String { UserDefaults.standard.string(forKey: "backup.remote.port") ?? "2222" }
    private var key: URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".ssh/amphi_backup") }

    var isConfigured: Bool { !destination.isEmpty && FileManager.default.fileExists(atPath: key.path) }

    var status: [String: Any] {
        [
            "configured": isConfigured,
            "running": running,
            "last": UserDefaults.standard.double(forKey: "backup.remote.last"),
            "error": UserDefaults.standard.string(forKey: "backup.remote.error") ?? NSNull(),
        ]
    }

    init(store: Store) {
        self.store = store
    }

    /// Première copie peu après le lancement, puis toutes les deux heures.
    func start() {
        guard isConfigured else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { [weak self] in self?.sync() }
        timer = Timer.scheduledTimer(withTimeInterval: 2 * 3600, repeats: true) { [weak self] _ in self?.sync() }
    }

    /// `detached` : à la fermeture, la copie continue même après la sortie de l'app.
    func sync(detached: Bool = false, completion: ((Bool) -> Void)? = nil) {
        guard isConfigured, !running else { completion?(false); return }
        running = true
        // Instantané cohérent de la base du moment (la base vivante ne se copie pas telle quelle).
        let latest = store.directory.appendingPathComponent("backups/amphi-latest.sqlite")
        if detached {
            store.snapshot(to: latest)
            return send(detached: true, completion: completion)
        }
        // App ouverte : l'instantané se fait hors du fil principal, pour ne pas figer la frappe.
        DispatchQueue.global(qos: .utility).async { [store] in
            store.snapshot(to: latest)
            DispatchQueue.main.async { [weak self] in self?.send(detached: false, completion: completion) }
        }
    }

    private func send(detached: Bool, completion: ((Bool) -> Void)?) {
        let directory = store.directory
        let rsync = ["/opt/homebrew/bin/rsync", "/usr/local/bin/rsync", "/usr/bin/rsync"].first { FileManager.default.isExecutableFile(atPath: $0) } ?? "/usr/bin/rsync"
        let ssh = "ssh -i \(key.path) -p \(port) -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=12 -o ServerAliveInterval=15 -o StrictHostKeyChecking=accept-new"
        let sources = ["backups", "assets", "files", "markdown"].map { directory.appendingPathComponent($0).path }
            .filter { FileManager.default.fileExists(atPath: $0) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: rsync)
        process.arguments = ["-a", "--timeout=120", "-e", ssh] + sources + [destination]
        let errors = Pipe()
        process.standardError = errors
        process.standardOutput = FileHandle.nullDevice
        if detached {
            try? process.run()
            running = false
            Log.info("Copie distante lancée en arrière-plan (fermeture)")
            return
        }
        process.terminationHandler = { [weak self] proc in
            let message = String(data: errors.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            DispatchQueue.main.async {
                self?.running = false
                let ok = proc.terminationStatus == 0
                if ok {
                    UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "backup.remote.last")
                    UserDefaults.standard.removeObject(forKey: "backup.remote.error")
                    Log.info("Copie distante : faite")
                } else {
                    let reason = message.isEmpty ? "rsync a échoué (\(proc.terminationStatus))" : String(message.suffix(300))
                    UserDefaults.standard.set(reason, forKey: "backup.remote.error")
                    Log.info("Copie distante impossible : \(reason)")
                }
                completion?(ok)
            }
        }
        do {
            try process.run()
        } catch {
            running = false
            UserDefaults.standard.set(error.localizedDescription, forKey: "backup.remote.error")
            completion?(false)
        }
    }
}
