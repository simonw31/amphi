import AppKit
import CoreImage
import Vision

/// Traitement local des photos : redressement de la diapo, réduction, JPEG, lecture du texte (OCR).
enum ImageProcessor {
    struct Result {
        let jpeg: Data
        let original: Data?
        let straightened: Bool
    }

    private static let maxSide: CGFloat = 2400
    private static let context = CIContext()

    static func prepare(_ cgImage: CGImage, straighten: Bool) -> Result? {
        var image = CIImage(cgImage: cgImage)
        var straightened = false
        if straighten, let corrected = perspectiveCorrected(image) {
            image = corrected
            straightened = true
        }
        guard let jpeg = encode(image) else { return nil }
        let original = straightened ? encode(CIImage(cgImage: cgImage)) : nil
        return Result(jpeg: jpeg, original: original, straightened: straightened)
    }

    /// Cherche la diapo (un grand quadrilatère) et la remet à plat. Ne fait rien si la détection est douteuse.
    private static func perspectiveCorrected(_ image: CIImage) -> CIImage? {
        let handler = VNImageRequestHandler(ciImage: image, options: [:])
        let request = VNDetectRectanglesRequest()
        request.maximumObservations = 1
        request.minimumConfidence = 0.75
        request.minimumSize = 0.35
        request.minimumAspectRatio = 0.3
        request.quadratureTolerance = 25
        do {
            try handler.perform([request])
        } catch {
            Log.info("Détection de la diapo impossible : \(error)")
            return nil
        }
        guard let rect = request.results?.first else { return nil }
        let box = rect.boundingBox
        // Une diapo qui occupe moins d'un quart de la photo est sans doute une fausse détection.
        guard box.width * box.height > 0.25 else { return nil }

        let size = image.extent.size
        func point(_ p: CGPoint) -> CIVector { CIVector(x: p.x * size.width, y: p.y * size.height) }
        let corrected = image.applyingFilter("CIPerspectiveCorrection", parameters: [
            "inputTopLeft": point(rect.topLeft),
            "inputTopRight": point(rect.topRight),
            "inputBottomLeft": point(rect.bottomLeft),
            "inputBottomRight": point(rect.bottomRight),
        ])
        Log.info("Diapo redressée (confiance \(rect.confidence))")
        return corrected
    }

    private static func encode(_ image: CIImage) -> Data? {
        var output = image
        let extent = image.extent
        let longest = max(extent.width, extent.height)
        if longest > maxSide {
            let scale = maxSide / longest
            output = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        }
        output = output.transformed(by: CGAffineTransform(translationX: -output.extent.minX, y: -output.extent.minY))
        guard let cg = context.createCGImage(output, from: output.extent) else { return nil }
        return NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.82])
    }

    /// Lit le texte de l'image, en français puis en anglais. Tourne hors du fil principal.
    static func recognizeText(in data: Data) -> String {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let cg = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return "" }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["fr-FR", "en-US"]
        request.usesLanguageCorrection = true
        do {
            try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request])
        } catch {
            Log.info("OCR impossible : \(error)")
            return ""
        }
        return (request.results ?? [])
            .compactMap { $0.topCandidates(1).first?.string }
            .joined(separator: "\n")
    }
}
