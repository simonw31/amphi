// Dessine l'icône de l'app (1024 px) : swift scripts/make-icon.swift sortie.png
import AppKit

let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()
let inset: CGFloat = 100
let rect = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let shape = NSBezierPath(roundedRect: rect, xRadius: 185, yRadius: 185)
NSGradient(starting: NSColor(red: 0.13, green: 0.20, blue: 0.36, alpha: 1),
           ending: NSColor(red: 0.14, green: 0.51, blue: 0.89, alpha: 1))!.draw(in: shape, angle: 90)
let font = NSFont.systemFont(ofSize: 520, weight: .heavy)
let rounded = font.fontDescriptor.withDesign(.rounded).flatMap { NSFont(descriptor: $0, size: 520) } ?? font
let text = NSAttributedString(string: "A", attributes: [.font: rounded, .foregroundColor: NSColor.white])
let textSize = text.size()
text.draw(at: NSPoint(x: (size - textSize.width) / 2, y: (size - textSize.height) / 2 + 10))
NSColor(white: 1, alpha: 0.9).setFill()
NSBezierPath(ovalIn: NSRect(x: 650, y: 640, width: 90, height: 90)).fill()
image.unlockFocus()
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
