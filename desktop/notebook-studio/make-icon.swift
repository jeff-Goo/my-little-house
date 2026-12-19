// Notebook J app icon: a beige 1984-style compact computer on a dithered desk.
// The screen shows a pixel smiley whose nose is a "J"; rainbow badge + floppy slot below.
//   swiftc -O make-icon.swift -o make-icon && ./make-icon icon-1024.png
import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write(Data("Usage: make-icon /path/to/icon-1024.png\n".utf8))
    exit(2)
}

let size = 1024
let colorSpace = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else { exit(1) }

let w = CGFloat(size)
func rgba(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: colorSpace, components: [r / 255, g / 255, b / 255, a])!
}
func rounded(_ r: CGRect, _ radius: CGFloat) -> CGPath {
    CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

let ink = rgba(28, 25, 21)

// 1. macOS squircle with a warm dithered "desk" pattern
let pad: CGFloat = 56
let bgRect = CGRect(x: pad, y: pad, width: w - pad * 2, height: w - pad * 2)
let bgPath = rounded(bgRect, 205)
ctx.saveGState()
ctx.addPath(bgPath)
ctx.clip()
ctx.setFillColor(rgba(226, 218, 197))
ctx.fill(bgRect)
ctx.setFillColor(rgba(196, 187, 164))
let cell: CGFloat = 8
var yy = pad
var row = 0
while yy < w - pad {
    var xx = pad + (row % 2 == 0 ? 0 : cell)
    while xx < w - pad {
        ctx.fill(CGRect(x: xx, y: yy, width: cell, height: cell))
        xx += cell * 2
    }
    yy += cell
    row += 1
}
// soft vignette so the computer pops
let vignette = CGGradient(colorsSpace: colorSpace,
                          colors: [rgba(255, 250, 232, 0.55), rgba(255, 250, 232, 0)] as CFArray,
                          locations: [0, 1])!
ctx.drawRadialGradient(vignette, startCenter: CGPoint(x: 512, y: 560), startRadius: 0,
                       endCenter: CGPoint(x: 512, y: 560), endRadius: 520, options: [])

// 2. Drop shadow (hard, offset — like a 1-bit window shadow)
let body = CGRect(x: 262, y: 150, width: 500, height: 700)
ctx.setFillColor(rgba(28, 25, 21, 0.85))
ctx.addPath(rounded(body.offsetBy(dx: 22, dy: -22), 48))
ctx.fillPath()

// 3. Beige case with a darker right side and chin
ctx.saveGState()
ctx.addPath(rounded(body, 48))
ctx.clip()
let caseGrad = CGGradient(colorsSpace: colorSpace,
                          colors: [rgba(240, 232, 208), rgba(222, 211, 182)] as CFArray,
                          locations: [0, 1])!
ctx.drawLinearGradient(caseGrad, start: CGPoint(x: 262, y: 850), end: CGPoint(x: 762, y: 150), options: [])
ctx.setFillColor(rgba(196, 184, 152, 0.65))
ctx.fill(CGRect(x: 722, y: 150, width: 40, height: 700))
ctx.setFillColor(rgba(196, 184, 152, 0.45))
ctx.fill(CGRect(x: 262, y: 150, width: 500, height: 34))
ctx.restoreGState()
ctx.setStrokeColor(ink)
ctx.setLineWidth(14)
ctx.addPath(rounded(body, 48))
ctx.strokePath()

// 4. Recessed screen bezel + glowing CRT
let bezel = CGRect(x: 318, y: 420, width: 388, height: 362)
ctx.setFillColor(rgba(204, 193, 164))
ctx.addPath(rounded(bezel, 34))
ctx.fillPath()
ctx.setStrokeColor(rgba(150, 138, 108))
ctx.setLineWidth(6)
ctx.addPath(rounded(bezel, 34))
ctx.strokePath()

let screen = CGRect(x: 350, y: 452, width: 324, height: 298)
ctx.saveGState()
ctx.addPath(rounded(screen, 26))
ctx.clip()
let crt = CGGradient(colorsSpace: colorSpace,
                     colors: [rgba(255, 253, 244), rgba(236, 232, 214)] as CFArray,
                     locations: [0, 1])!
ctx.drawRadialGradient(crt, startCenter: CGPoint(x: 500, y: 620), startRadius: 10,
                       endCenter: CGPoint(x: 512, y: 600), endRadius: 230, options: [.drawsAfterEndLocation])
// faint scanlines
ctx.setFillColor(rgba(28, 25, 21, 0.045))
var sy = screen.minY
while sy < screen.maxY {
    ctx.fill(CGRect(x: screen.minX, y: sy, width: screen.width, height: 3))
    sy += 7
}

// 5. Pixel face: two eyes, a "J" nose, a smile
ctx.setFillColor(ink)
let pixels: [CGRect] = [
    // eyes
    CGRect(x: 452, y: 642, width: 20, height: 56),
    CGRect(x: 552, y: 642, width: 20, height: 56),
    // J nose: top bar, stem, bottom hook, left tick
    CGRect(x: 494, y: 624, width: 44, height: 18),
    CGRect(x: 518, y: 574, width: 20, height: 68),
    CGRect(x: 480, y: 558, width: 58, height: 18),
    CGRect(x: 480, y: 576, width: 18, height: 18),
    // smile
    CGRect(x: 452, y: 508, width: 120, height: 18),
    CGRect(x: 434, y: 526, width: 18, height: 18),
    CGRect(x: 572, y: 526, width: 18, height: 18),
]
pixels.forEach { ctx.fill($0) }
ctx.restoreGState()
ctx.setStrokeColor(ink)
ctx.setLineWidth(9)
ctx.addPath(rounded(screen, 26))
ctx.strokePath()

// 6. Rainbow badge (bottom-left) and floppy slot (bottom-right)
let badge = CGRect(x: 314, y: 286, width: 52, height: 60)
let stripes: [CGColor] = [
    rgba(79, 174, 63), rgba(245, 179, 36), rgba(240, 124, 34),
    rgba(220, 59, 63), rgba(142, 61, 150), rgba(31, 151, 214),
]
ctx.saveGState()
ctx.addPath(rounded(badge, 10))
ctx.clip()
let stripeH = badge.height / CGFloat(stripes.count)
for (i, color) in stripes.enumerated() {
    ctx.setFillColor(color)
    ctx.fill(CGRect(x: badge.minX, y: badge.maxY - CGFloat(i + 1) * stripeH, width: badge.width, height: stripeH + 1))
}
ctx.restoreGState()
ctx.setStrokeColor(ink)
ctx.setLineWidth(5)
ctx.addPath(rounded(badge, 10))
ctx.strokePath()

let slot = CGRect(x: 520, y: 304, width: 178, height: 24)
ctx.setFillColor(ink)
ctx.addPath(rounded(slot, 8))
ctx.fillPath()
ctx.setFillColor(rgba(120, 110, 88))
ctx.fill(CGRect(x: 532, y: 314, width: 154, height: 5))

// two little vents on the chin
ctx.setStrokeColor(rgba(150, 138, 108))
ctx.setLineWidth(6)
for vx in stride(from: CGFloat(330), through: 420, by: 18) {
    ctx.move(to: CGPoint(x: vx, y: 200))
    ctx.addLine(to: CGPoint(x: vx, y: 236))
}
ctx.strokePath()

ctx.restoreGState()

// 7. Thin inner border on the squircle
ctx.setStrokeColor(rgba(28, 25, 21, 0.35))
ctx.setLineWidth(10)
ctx.addPath(bgPath)
ctx.strokePath()

guard let image = ctx.makeImage() else { exit(1) }
let rep = NSBitmapImageRep(cgImage: image)
guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
