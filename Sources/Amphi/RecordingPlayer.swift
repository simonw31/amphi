import AVFoundation

/// Réécoute d'un enregistrement de cours, à partir d'un instant précis (clic sur une note ou une phrase).
final class RecordingPlayer: NSObject, AVAudioPlayerDelegate {
    var onEvent: (([String: Any]) -> Void)?
    private var player: AVAudioPlayer?
    private var currentId: String?
    private var timer: Timer?

    func play(id: String, url: URL, at time: Double?, rate: Float = 1) throws {
        if currentId != id || player == nil {
            player?.stop()
            let player = try AVAudioPlayer(contentsOf: url)
            player.enableRate = true
            player.delegate = self
            player.prepareToPlay()
            self.player = player
            currentId = id
        }
        guard let player else { return }
        if let time { player.currentTime = max(0, min(time, player.duration - 0.1)) }
        player.rate = rate
        player.play()
        startTicking()
        tick()
    }

    func pause() {
        player?.pause()
        tick()
        timer?.invalidate()
    }

    func seek(_ time: Double) {
        guard let player else { return }
        player.currentTime = max(0, min(time, player.duration))
        tick()
    }

    var status: [String: Any] {
        ["id": currentId ?? NSNull(), "playing": player?.isPlaying ?? false, "time": player?.currentTime ?? 0, "duration": player?.duration ?? 0]
    }

    private func startTicking() {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.tick() }
    }

    private func tick() {
        var event = status
        event["type"] = "playback"
        onEvent?(event)
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        timer?.invalidate()
        tick()
    }
}
