import AVFoundation
import CoreAudio
import Speech

/// Enregistre le cours au micro du Mac : fichier audio AAC + transcription en direct, sur le Mac (SpeechAnalyzer, macOS 26).
/// Le temps « audio » exclut les pauses : il sert à la fois pour la transcription et pour relier les notes au cours.
@available(macOS 26.0, *)
final class LectureRecorder {
    enum State: String { case idle, preparing, recording, paused }

    /// Événements pour l'interface : état, niveau du micro, phrase en cours, phrase terminée.
    var onEvent: (([String: Any]) -> Void)?
    /// Phrases terminées (début, fin, texte), à enregistrer au fil de l'eau.
    var onSegments: (([[String: Any]], Double) -> Void)?

    var state: State = .idle
    private(set) var recordingId: String?
    /// Refait à chaque écoute : un moteur garde le format du micro qu'il a connu à sa création.
    private var engine = AVAudioEngine()
    /// Le micro est branché (une seule écoute permise à la fois).
    private var tapped = false
    private var file: AVAudioFile?
    private var fileFormat: AVAudioFormat?
    private var toFile: AVAudioConverter?
    /// Format des derniers morceaux reçus du micro : il change avec le micro.
    private var micFormat: AVAudioFormat?
    private var toAnalyzer: AVAudioConverter?
    private var analyzerFormat: AVAudioFormat?
    private var analyzer: SpeechAnalyzer?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var resultsTask: Task<Void, Never>?
    private var segments: [[String: Any]] = []
    private var framesRecorded: AVAudioFramePosition = 0
    /// Images audio envoyées à la transcription (diagnostic).
    private(set) var framesToAnalyzer: AVAudioFramePosition = 0
    private var lastLevelSent = Date.distantPast
    private let audioQueue = DispatchQueue(label: "amphi.recorder")

    // Surveillance du micro (sur le fil principal, sauf lastAudio).
    private var engineObserver: NSObjectProtocol?
    private var watchingDefault = false
    private var watchdog: Timer?
    /// Micro par défaut du Mac au moment du dernier branchement, et dernier micro connu de l'interface.
    private var micInUse: AudioDeviceID = 0
    private var shownMic: AudioDeviceID = 0
    private var openedAt = Date.distantPast
    /// Dernier son reçu (lu et écrit sur audioQueue seulement).
    private var lastAudio = Date.distantPast
    /// Un nouveau branchement est déjà prévu.
    private var reopening = false
    /// Essais rapprochés : on espace, un casque Bluetooth met une à deux secondes à se stabiliser.
    private var tries = 0
    /// Plus aucun son depuis quelques secondes : l'interface l'affiche.
    private var lost = false
    private var stopping = false

    var seconds: Double {
        guard let format = fileFormat else { return 0 }
        return Double(framesRecorded) / format.sampleRate
    }

    // MARK: - Démarrer, mettre en pause, arrêter

    func start(id: String, url: URL) async throws {
        guard state == .idle else { return }
        state = .preparing
        emitState()
        do {
            guard await AVCaptureDevice.requestAccess(for: .audio) else {
                throw RecorderError("Amphi n'a pas accès au micro. Autorise-le dans Réglages Système › Confidentialité › Micro.")
            }
            let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "fr-FR")) ?? Locale(identifier: "fr-FR")
            let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [.audioTimeRange])
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                emit(["state": "preparing", "message": "Téléchargement du modèle de transcription…"])
                try await request.downloadAndInstall()
            }
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            let analyzerFormat = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
            let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
            try await analyzer.start(inputSequence: stream)

            // Micro → mono 32 bits (pour le fichier AAC) → format du moteur de transcription.
            try await MainActor.run { try self.newEngine() }
            let micFormat = engine.inputNode.outputFormat(forBus: 0)
            try prepare(id: id, url: url, micFormat: micFormat, analyzer: analyzer, analyzerFormat: analyzerFormat, continuation: continuation, transcriber: transcriber)

            try await MainActor.run {
                try self.startEngine()
                self.stopping = false
                self.state = .recording
                self.shownMic = self.micInUse
                self.startWatching()
                self.emitState()
            }
            Log.info("Enregistrement du cours démarré")
        } catch {
            // Micro branché mais moteur refusé : sans le débrancher, le prochain essai ferait planter l'app.
            await MainActor.run { self.closeMic() }
            state = .idle
            cleanUp()
            emitState()
            throw error
        }
    }

    /// Fichier audio, convertisseurs et écoute des résultats (séparé du micro pour pouvoir le tester avec un fichier).
    func prepare(id: String, url: URL, micFormat: AVAudioFormat, analyzer: SpeechAnalyzer, analyzerFormat: AVAudioFormat?,
                 continuation: AsyncStream<AnalyzerInput>.Continuation, transcriber: SpeechTranscriber) throws {
            guard micFormat.sampleRate > 0, let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: micFormat.sampleRate, channels: 1, interleaved: false) else {
                throw RecorderError("Aucun micro disponible.")
            }
            let file = try AVAudioFile(forWriting: url, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: mono.sampleRate,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 64_000,
            ], commonFormat: .pcmFormatFloat32, interleaved: false)

            self.recordingId = id
            self.file = file
            self.fileFormat = mono
            self.toFile = AVAudioConverter(from: micFormat, to: mono)
            self.micFormat = micFormat
            if let analyzerFormat { self.toAnalyzer = AVAudioConverter(from: mono, to: analyzerFormat) }
            self.analyzerFormat = analyzerFormat
            self.analyzer = analyzer
            self.input = continuation
            self.segments = []
            self.framesRecorded = 0
            listen(to: transcriber)
    }

    func pause() {
        guard state == .recording else { return }
        state = .paused
        stopWatching()
        closeMic()
        emitState()
    }

    /// Le micro a pu changer pendant la pause : on se rebranche toujours. S'il manque, la surveillance réessaie.
    func resume() {
        guard state == .paused, !stopping else { return }
        state = .recording
        startWatching()
        emitState()
        openMic()
    }

    /// Arrête, termine la transcription et rend les phrases et la durée.
    func stop() async -> (segments: [[String: Any]], duration: Double) {
        guard state == .recording || state == .paused else { return ([], 0) }
        await MainActor.run {
            self.stopping = true
            self.stopWatching()
            self.closeMic()
        }
        // Laisse passer les derniers morceaux d'audio avant de clore l'entrée.
        await withCheckedContinuation { done in audioQueue.async { done.resume() } }
        input?.finish()
        try? await analyzer?.finalizeAndFinishThroughEndOfInput()
        await resultsTask?.value
        let duration = seconds
        let result = segments
        cleanUp()
        state = .idle
        emitState()
        Log.info("Enregistrement terminé : \(Int(duration)) s, \(result.count) phrases")
        return (result, duration)
    }

    private func cleanUp() {
        file = nil
        toFile = nil
        micFormat = nil
        toAnalyzer = nil
        analyzer = nil
        input = nil
        resultsTask = nil
        recordingId = nil
    }

    // MARK: - Micro
    // Tout ceci s'exécute sur le fil principal.

    /// Moteur neuf, branché sur le micro par défaut du Mac.
    private func newEngine() throws {
        closeMic()
        engine = AVAudioEngine()
        micInUse = Self.defaultMic()
        let format = engine.inputNode.outputFormat(forBus: 0)
        // Sans micro, brancher l'écoute ferait planter l'app.
        guard micInUse != 0, format.sampleRate > 0, format.channelCount > 0 else { throw RecorderError("Aucun micro disponible.") }
    }

    private func startEngine() throws {
        let current = engine
        // Le moteur s'arrête tout seul quand son micro change de format (AirPods, écran, station d'accueil…).
        engineObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: current, queue: .main) { [weak self] _ in
            Log.info("Enregistrement : le micro a changé de format")
            self?.reopenMic()
        }
        // Sans format imposé : celui du micro à cet instant, il a pu changer depuis la création du moteur.
        current.inputNode.installTap(onBus: 0, bufferSize: 4096, format: nil) { [weak self] buffer, _ in
            self?.audioQueue.async { self?.process(buffer) }
        }
        tapped = true
        openedAt = Date()
        current.prepare()
        try current.start()
    }

    private func closeMic() {
        if let engineObserver { NotificationCenter.default.removeObserver(engineObserver) }
        engineObserver = nil
        if tapped { engine.inputNode.removeTap(onBus: 0) }
        tapped = false
        engine.stop()
    }

    private func openMic() {
        do {
            try newEngine()
            try startEngine()
        } catch {
            Log.info("Enregistrement : micro indisponible (\(error.localizedDescription))")
            closeMic()
            reopenMic()
        }
    }

    /// Prévoit un nouveau branchement ; plusieurs signaux rapprochés n'en font qu'un.
    private func reopenMic() {
        guard state == .recording, !stopping, !reopening else { return }
        reopening = true
        let delay = [0.3, 0.6, 1.2, 2.4][min(tries, 3)]
        tries += 1
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            self.reopening = false
            guard self.state == .recording, !self.stopping else { return }
            self.openMic()
        }
    }

    private func startWatching() {
        tries = 0
        audioQueue.async { self.lastAudio = Date() }
        watchDefaultMic()
        watchdog?.invalidate()
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            // Demandé sur audioQueue : le son déjà reçu mais pas encore traité est compté.
            self?.audioQueue.async {
                guard let self else { return }
                let silence = Date().timeIntervalSince(self.lastAudio)
                DispatchQueue.main.async { self.checkMic(silence: silence) }
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        watchdog = timer
    }

    private func stopWatching() {
        watchdog?.invalidate()
        watchdog = nil
        lost = false
    }

    /// Chaque seconde : le son arrive-t-il toujours ? Couvre aussi les coupures sans signal (réveil du Mac, casque éteint).
    private func checkMic(silence: Double) {
        guard state == .recording, !stopping else { return }
        let opened = Date().timeIntervalSince(openedAt)
        if silence < 3 {
            if opened > 5 { tries = 0 }
            // Seulement si du son est arrivé depuis le dernier branchement.
            if silence < opened, lost || micInUse != shownMic {
                lost = false
                shownMic = micInUse
                let name = AVCaptureDevice.default(for: .audio)?.localizedName ?? ""
                Log.info("Enregistrement : le son arrive de nouveau (\(name))")
                emit(["lost": false, "mic": name])
            }
            return
        }
        if !lost {
            lost = true
            Log.info("Enregistrement : plus aucun son du micro")
            emit(["lost": true, "level": 0])
        }
        // Un micro Bluetooth peut mettre quelques secondes à répondre : on lui en laisse le temps.
        if opened > 4 { reopenMic() }
    }

    /// Le micro par défaut du Mac a changé (casque branché, retiré, ou choisi dans les réglages).
    private func watchDefaultMic() {
        guard !watchingDefault else { return }
        watchingDefault = true
        var address = Self.defaultMicAddress
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, DispatchQueue.main) { [weak self] _, _ in
            guard let self, Self.defaultMic() != self.micInUse else { return }
            Log.info("Enregistrement : le Mac a changé de micro")
            self.reopenMic()
        }
    }

    private static var defaultMicAddress: AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultInputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    }

    private static func defaultMic() -> AudioDeviceID {
        var id = AudioDeviceID(0)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        var address = defaultMicAddress
        let status = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id)
        return status == noErr ? id : 0
    }

    // MARK: - Audio

    func process(_ buffer: AVAudioPCMBuffer) {
        guard let mono = fileFormat else { return }
        // Autre micro, autre format : le fichier garde le sien, on convertit depuis le nouveau.
        if buffer.format != micFormat {
            micFormat = buffer.format
            toFile = AVAudioConverter(from: buffer.format, to: mono)
        }
        guard let toFile else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * mono.sampleRate / buffer.format.sampleRate) + 32
        guard let converted = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: capacity) else { return }
        var fed = false
        var error: NSError?
        toFile.convert(to: converted, error: &error) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, converted.frameLength > 0 else { return }
        lastAudio = Date()
        try? file?.write(from: converted)
        framesRecorded += AVAudioFramePosition(converted.frameLength)

        // Vers la transcription, au format attendu par le moteur.
        if let toAnalyzer, let format = analyzerFormat {
            let outCapacity = AVAudioFrameCount(Double(converted.frameLength) * format.sampleRate / mono.sampleRate) + 32
            if let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: outCapacity) {
                var given = false
                toAnalyzer.convert(to: out, error: nil) { _, status in
                    if given { status.pointee = .noDataNow; return nil }
                    given = true
                    status.pointee = .haveData
                    return converted
                }
                framesToAnalyzer += AVAudioFramePosition(out.frameLength)
                // Flux continu (les pauses ne produisent pas d'audio) : le moteur compte le temps lui-même.
                if out.frameLength > 0 { input?.yield(AnalyzerInput(buffer: out)) }
            }
        }

        // Niveau du micro (pour l'indicateur), une dizaine de fois par seconde.
        if Date().timeIntervalSince(lastLevelSent) > 0.09, let data = converted.floatChannelData?[0] {
            lastLevelSent = Date()
            var sum: Float = 0
            let n = Int(converted.frameLength)
            for i in 0..<n { sum += data[i] * data[i] }
            let rms = sqrt(sum / Float(max(n, 1)))
            let level = min(1, max(0, (20 * log10(max(rms, 0.000_01)) + 55) / 50))
            let seconds = self.seconds
            DispatchQueue.main.async { [weak self] in self?.emit(["level": level, "time": seconds]) }
        }
    }

    // MARK: - Transcription

    private func listen(to transcriber: SpeechTranscriber) {
        resultsTask = Task { [weak self] in
            do {
                for try await result in transcriber.results {
                    let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { continue }
                    if result.isFinal {
                        let pieces = Self.sentences(result)
                        await MainActor.run {
                            guard let self else { return }
                            self.segments += pieces
                            self.emit(["segments": pieces, "partial": ""])
                            self.onSegments?(self.segments, self.seconds)
                        }
                    } else {
                        await MainActor.run { self?.emit(["partial": text]) }
                    }
                }
            } catch {
                Log.info("Transcription interrompue : \(error)")
            }
        }
    }

    /// Découpe un résultat en phrases horodatées grâce au temps de chaque mot.
    private static func sentences(_ result: SpeechTranscriber.Result) -> [[String: Any]] {
        var out: [[String: Any]] = []
        var current = ""
        var start: Double?
        var end = result.range.end.seconds
        for run in result.text.runs {
            let piece = String(result.text[run.range].characters)
            if let range = run.audioTimeRange {
                if start == nil { start = range.start.seconds }
                end = range.end.seconds
            }
            current += piece
            let trimmed = current.trimmingCharacters(in: .whitespaces)
            let closes = trimmed.hasSuffix(".") || trimmed.hasSuffix("?") || trimmed.hasSuffix("!")
            if closes || (start.map { end - $0 > 25 } ?? false) {
                if !trimmed.isEmpty { out.append(["start": start ?? result.range.start.seconds, "end": end, "text": trimmed]) }
                current = ""
                start = nil
            }
        }
        let rest = current.trimmingCharacters(in: .whitespaces)
        if !rest.isEmpty { out.append(["start": start ?? result.range.start.seconds, "end": end, "text": rest]) }
        return out
    }

    // MARK: - Événements

    private func emitState() {
        emit(["state": state.rawValue, "id": (recordingId as Any?) ?? NSNull(), "time": seconds, "lost": lost])
    }

    private func emit(_ payload: [String: Any]) {
        var event = payload
        event["type"] = "recorder"
        onEvent?(event)
    }
}

struct RecorderError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
