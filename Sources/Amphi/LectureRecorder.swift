import AVFoundation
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
    private let engine = AVAudioEngine()
    /// Le micro est branché (une seule écoute permise à la fois).
    private var tapped = false
    private var file: AVAudioFile?
    private var fileFormat: AVAudioFormat?
    private var toFile: AVAudioConverter?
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
            let inputNode = engine.inputNode
            let micFormat = inputNode.outputFormat(forBus: 0)
            try prepare(id: id, url: url, micFormat: micFormat, analyzer: analyzer, analyzerFormat: analyzerFormat, continuation: continuation, transcriber: transcriber)

            inputNode.installTap(onBus: 0, bufferSize: 4096, format: micFormat) { [weak self] buffer, _ in
                self?.audioQueue.async { self?.process(buffer) }
            }
            tapped = true
            engine.prepare()
            try engine.start()
            state = .recording
            emitState()
            Log.info("Enregistrement du cours démarré")
        } catch {
            // Micro branché mais moteur refusé : sans le débrancher, le prochain essai ferait planter l'app.
            if tapped { engine.inputNode.removeTap(onBus: 0) }
            tapped = false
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
        engine.pause()
        state = .paused
        emitState()
    }

    func resume() throws {
        guard state == .paused else { return }
        try engine.start()
        state = .recording
        emitState()
    }

    /// Arrête, termine la transcription et rend les phrases et la durée.
    func stop() async -> (segments: [[String: Any]], duration: Double) {
        guard state == .recording || state == .paused else { return ([], 0) }
        engine.inputNode.removeTap(onBus: 0)
        tapped = false
        engine.stop()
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
        toAnalyzer = nil
        analyzer = nil
        input = nil
        resultsTask = nil
        recordingId = nil
    }

    // MARK: - Audio

    func process(_ buffer: AVAudioPCMBuffer) {
        guard let toFile, let mono = fileFormat else { return }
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
        emit(["state": state.rawValue, "id": (recordingId as Any?) ?? NSNull(), "time": seconds])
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
