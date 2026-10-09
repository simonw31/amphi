import Foundation
import ImageIO

/// Plan B quand Continuity Camera ne répond pas en amphi : une photo envoyée par AirDrop depuis l'iPhone
/// (Bluetooth + Wi-Fi direct, sans réseau commun) arrive dans Téléchargements et s'insère au curseur.
/// Seuls les fichiers marqués par AirDrop (« sharingd » dans l'attribut de quarantaine) sont pris ;
/// l'original reste dans Téléchargements.
final class AirDropWatcher {
    private let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads", isDirectory: true)
    private let onImage: (CGImage) -> Void
    private var source: DispatchSourceFileSystemObject?
    private var seen = Set<String>()
    private var pending: DispatchWorkItem?
    private let imageExtensions: Set<String> = ["heic", "heif", "jpg", "jpeg", "png"]

    var isEnabled: Bool {
        get { UserDefaults.standard.object(forKey: "airdrop.insert") as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: "airdrop.insert")
            newValue ? start() : stop()
        }
    }

    init(onImage: @escaping (CGImage) -> Void) {
        self.onImage = onImage
    }

    func start() {
        guard isEnabled, source == nil else { return }
        // Ce qui est déjà là au démarrage ne compte pas.
        seen = Set((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [])
        let fd = open(folder.path, O_EVTONLY)
        guard fd >= 0 else {
            Log.info("AirDrop : dossier Téléchargements inaccessible")
            return
        }
        let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .write, queue: .main)
        source.setEventHandler { [weak self] in self?.scheduleScan() }
        source.setCancelHandler { close(fd) }
        source.resume()
        self.source = source
        Log.info("AirDrop : réception des photos activée")
    }

    func stop() {
        source?.cancel()
        source = nil
    }

    private func scheduleScan() {
        pending?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.scan() }
        pending = work
        // AirDrop écrit le fichier puis le renomme : on attend que ça se calme.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7, execute: work)
    }

    private func scan() {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for name in names where !seen.contains(name) {
            let url = folder.appendingPathComponent(name)
            guard imageExtensions.contains(url.pathExtension.lowercased()), !name.hasPrefix(".") else {
                seen.insert(name)
                continue
            }
            guard isFromAirDrop(url) else {
                seen.insert(name)
                continue
            }
            // Taille stable entre deux lectures : le fichier est complet.
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                guard let self, !self.seen.contains(name) else { return }
                let again = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                guard size > 0, again == size else { return self.scheduleScan() }
                self.seen.insert(name)
                guard let image = Self.load(url) else { return Log.info("AirDrop : image illisible \(name)") }
                Log.info("AirDrop : photo reçue \(name)")
                self.onImage(image)
            }
        }
    }

    private func isFromAirDrop(_ url: URL) -> Bool {
        let length = getxattr(url.path, "com.apple.quarantine", nil, 0, 0, 0)
        guard length > 0 else { return false }
        var buffer = [UInt8](repeating: 0, count: length)
        getxattr(url.path, "com.apple.quarantine", &buffer, length, 0, 0)
        let value = String(decoding: buffer, as: UTF8.self)
        return value.contains("sharingd") || value.localizedCaseInsensitiveContains("airdrop")
    }

    private static func load(_ url: URL) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 4032,
        ] as CFDictionary)
    }
}
