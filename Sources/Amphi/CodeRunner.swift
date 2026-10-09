import Foundation

/// Exécute un bloc de code Python ou R du cours, dans un dossier temporaire, avec ses graphiques.
enum CodeRunner {
    struct Output {
        var stdout = ""
        var stderr = ""
        var status: Int32 = 0
        var seconds = 0.0
        var images: [String] = []

        var json: [String: Any] {
            ["stdout": stdout, "stderr": stderr, "status": Int(status), "seconds": seconds, "images": images]
        }
    }

    static func run(language: String, code: String, environment: [String: String],
                    completion: @escaping (Output) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let directory = FileManager.default.temporaryDirectory
                .appendingPathComponent("amphi-run-\(UUID().uuidString)", isDirectory: true)
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: directory) }

            let python = language.lowercased().hasPrefix("py")
            let script: String
            let executable: String
            if python {
                // Les figures matplotlib sont enregistrées au lieu de s'ouvrir dans une fenêtre.
                script = """
                import matplotlib
                matplotlib.use("Agg")
                \(code)
                import matplotlib.pyplot as _amphi_plt
                for _n in _amphi_plt.get_fignums():
                    _amphi_plt.figure(_n).savefig(f"plot_{_n:02d}.png", dpi=150, bbox_inches="tight")
                """
                executable = "python3"
            } else {
                script = """
                png("plot_%02d.png", width = 1400, height = 900, res = 160)
                \(code)
                invisible(graphics.off())
                """
                executable = "Rscript"
            }
            let file = directory.appendingPathComponent(python ? "code.py" : "code.R")
            try? script.write(to: file, atomically: true, encoding: .utf8)
            // Sans matplotlib installé, on relance le code tel quel.
            let usesPlots = !python || code.contains("matplotlib") || code.contains("plt.")
            if python && !usesPlots { try? code.write(to: file, atomically: true, encoding: .utf8) }

            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            process.arguments = [executable, file.path]
            process.currentDirectoryURL = directory
            process.environment = environment.merging(["PYTHONUNBUFFERED": "1", "MPLBACKEND": "Agg"]) { $1 }
            let out = Pipe(), err = Pipe()
            process.standardOutput = out
            process.standardError = err
            process.standardInput = FileHandle.nullDevice

            var result = Output()
            let start = Date()
            do {
                try process.run()
            } catch {
                result.stderr = "Impossible de lancer \(executable) : \(error.localizedDescription)"
                result.status = -1
                return DispatchQueue.main.async { completion(result) }
            }
            let timer = DispatchWorkItem { if process.isRunning { process.terminate() } }
            DispatchQueue.global().asyncAfter(deadline: .now() + 60, execute: timer)
            let stdoutData = out.fileHandleForReading.readDataToEndOfFile()
            let stderrData = err.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            timer.cancel()

            result.stdout = String(data: stdoutData.prefix(200_000), encoding: .utf8) ?? ""
            result.stderr = String(data: stderrData.prefix(50_000), encoding: .utf8) ?? ""
            result.status = process.terminationStatus
            result.seconds = Date().timeIntervalSince(start)
            if process.terminationReason == .uncaughtSignal { result.stderr += "\nArrêté après 60 secondes." }
            let plots = ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? [])
                .filter { $0.hasPrefix("plot_") && $0.hasSuffix(".png") }
                .sorted()
            result.images = plots.compactMap { name in
                (try? Data(contentsOf: directory.appendingPathComponent(name))).map { "data:image/png;base64,\($0.base64EncodedString())" }
            }
            DispatchQueue.main.async { completion(result) }
        }
    }
}
