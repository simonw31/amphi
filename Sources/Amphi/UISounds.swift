import AppKit

/// Petits sons de l'interface (prêt, agent terminé, appliqué), joués bas et jamais en rafale.
/// Ils suivent le réglage de macOS « Émettre des effets sonores de l'interface » et la préférence d'Amphi.
enum UISounds {
    private static var cache: [String: NSSound] = [:]
    private static var lastPlayed: [String: Date] = [:]
    private static let volumes: [String: Float] = ["ready": 0.32, "done": 0.28, "apply": 0.22]

    static var enabled: Bool {
        if UserDefaults.standard.string(forKey: "pref.sounds") == "off" { return false }
        // Réglage système (Son › Effets sonores) : absent = activé.
        let system = UserDefaults(suiteName: "com.apple.systemsound")?.object(forKey: "com.apple.sound.uiaudio.enabled") as? Bool
        return system ?? true
    }

    static func play(_ name: String) {
        guard enabled, let volume = volumes[name] else { return }
        // Pas deux fois le même son en moins de 0,4 s (plusieurs agents qui finissent ensemble).
        if let last = lastPlayed[name], Date().timeIntervalSince(last) < 0.4 { return }
        lastPlayed[name] = Date()
        let sound: NSSound
        if let cached = cache[name] {
            sound = cached
        } else {
            guard let url = Bundle.main.url(forResource: name, withExtension: "wav", subdirectory: "sounds")
                    ?? Bundle.main.url(forResource: name, withExtension: "wav"),
                  let loaded = NSSound(contentsOf: url, byReference: true) else { return }
            cache[name] = loaded
            sound = loaded
        }
        sound.stop()
        sound.volume = volume
        sound.play()
    }
}
