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

let w = CGFloat(size), h = CGFloat(size)
func rgba(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: colorSpace, components: [r / 255, g / 255, b / 255, a])!
}

// macOS squircle background with warm twilight sky gradient
let pad: CGFloat = 56
let rect = CGRect(x: pad, y: pad, width: w - pad * 2, height: h - pad * 2)
let bgPath = CGPath(roundedRect: rect, cornerWidth: 205, cornerHeight: 205, transform: nil)
ctx.saveGState()
ctx.addPath(bgPath)
ctx.clip()

let sky = CGGradient(
    colorsSpace: colorSpace,
    colors: [rgba(28, 22, 54), rgba(74, 44, 88), rgba(196, 114, 96), rgba(248, 198, 134)] as CFArray,
    locations: [0.0, 0.45, 0.80, 1.0]
)!
ctx.drawLinearGradient(sky, start: CGPoint(x: w / 2, y: h - pad), end: CGPoint(x: w / 2, y: pad), options: [])

// Subtle stars in upper twilight sky
let stars: [(CGFloat, CGFloat, CGFloat)] = [
    (220, 810, 8), (320, 860, 5), (710, 845, 7), (815, 770, 9), (640, 790, 5), (260, 720, 5)
]
ctx.setFillColor(rgba(255, 244, 214, 0.92))
for (sx, sy, sr) in stars {
    ctx.fillEllipse(in: CGRect(x: sx - sr, y: sy - sr, width: sr * 2, height: sr * 2))
}

// Warm crescent moon
ctx.setFillColor(rgba(255, 232, 168, 0.96))
ctx.fillEllipse(in: CGRect(x: 720, y: 720, width: 92, height: 92))
ctx.setFillColor(rgba(52, 34, 72, 1))
ctx.fillEllipse(in: CGRect(x: 744, y: 734, width: 84, height: 84))

// Soft storybook hillside
ctx.setFillColor(rgba(58, 42, 66))
ctx.fillEllipse(in: CGRect(x: -120, y: -120, width: 1260, height: 420))
ctx.setFillColor(rgba(82, 56, 76))
ctx.fillEllipse(in: CGRect(x: 60, y: -140, width: 1120, height: 360))

// Warm golden lantern aura behind house
let aura = CGGradient(
    colorsSpace: colorSpace,
    colors: [rgba(255, 224, 148, 0.55), rgba(255, 190, 110, 0.0)] as CFArray,
    locations: [0.0, 1.0]
)!
ctx.drawRadialGradient(aura, startCenter: CGPoint(x: 512, y: 470), startRadius: 40, endCenter: CGPoint(x: 512, y: 470), endRadius: 340, options: [])

// House body (warm cream plaster)
let houseRect = CGRect(x: 276, y: 218, width: 472, height: 342)
ctx.setFillColor(rgba(250, 238, 218))
ctx.addPath(CGPath(roundedRect: houseRect, cornerWidth: 18, cornerHeight: 18, transform: nil))
ctx.fillPath()

// Subtle warm wood base trim
ctx.setFillColor(rgba(116, 74, 54))
ctx.fill(CGRect(x: 266, y: 204, width: 492, height: 36))

// Pitched terracotta-plum roof with golden ridge
let roof = CGMutablePath()
roof.move(to: CGPoint(x: 212, y: 528))
roof.addLine(to: CGPoint(x: 512, y: 762))
roof.addLine(to: CGPoint(x: 812, y: 528))
roof.closeSubpath()
ctx.setFillColor(rgba(176, 68, 62))
ctx.addPath(roof)
ctx.fillPath()
ctx.setStrokeColor(rgba(255, 210, 134))
ctx.setLineWidth(14)
ctx.setLineJoin(.round)
ctx.addPath(roof)
ctx.strokePath()

// Seven-hued court rainbow round window in gable
let colors: [CGColor] = [
    rgba(255, 107, 107), rgba(255, 169, 77), rgba(255, 224, 102),
    rgba(105, 219, 124), rgba(77, 171, 247), rgba(116, 143, 252), rgba(218, 119, 242)
]
ctx.saveGState()
let oculus = CGRect(x: 454, y: 558, width: 116, height: 116)
ctx.addEllipse(in: oculus)
ctx.clip()
let stripeW = oculus.width / CGFloat(colors.count)
for (i, c) in colors.enumerated() {
    ctx.setFillColor(c)
    ctx.fill(CGRect(x: oculus.minX + CGFloat(i) * stripeW, y: oculus.minY, width: stripeW + 1, height: oculus.height))
}
ctx.restoreGState()
ctx.setStrokeColor(rgba(255, 228, 168))
ctx.setLineWidth(10)
ctx.strokeEllipse(in: oculus)

// Glowing arched central door
let doorPath = CGMutablePath()
doorPath.move(to: CGPoint(x: 446, y: 240))
doorPath.addLine(to: CGPoint(x: 446, y: 392))
doorPath.addArc(center: CGPoint(x: 512, y: 392), radius: 66, startAngle: .pi, endAngle: 0, clockwise: true)
doorPath.addLine(to: CGPoint(x: 578, y: 240))
doorPath.closeSubpath()
let doorGrad = CGGradient(
    colorsSpace: colorSpace,
    colors: [rgba(255, 245, 200), rgba(255, 188, 92)] as CFArray,
    locations: [0.0, 1.0]
)!
ctx.saveGState()
ctx.addPath(doorPath)
ctx.clip()
ctx.drawLinearGradient(doorGrad, start: CGPoint(x: 512, y: 458), end: CGPoint(x: 512, y: 240), options: [])
ctx.restoreGState()
ctx.setStrokeColor(rgba(138, 76, 52))
ctx.setLineWidth(12)
ctx.addPath(doorPath)
ctx.strokePath()

// Warm side windows
for wx in [324, 620] as [CGFloat] {
    let win = CGRect(x: wx, y: 344, width: 80, height: 96)
    ctx.setFillColor(rgba(255, 226, 140))
    ctx.addPath(CGPath(roundedRect: win, cornerWidth: 12, cornerHeight: 12, transform: nil))
    ctx.fillPath()
    ctx.setStrokeColor(rgba(138, 76, 52))
    ctx.setLineWidth(9)
    ctx.addPath(CGPath(roundedRect: win, cornerWidth: 12, cornerHeight: 12, transform: nil))
    ctx.strokePath()
}

// Golden inner border frame
ctx.restoreGState()
ctx.setStrokeColor(rgba(255, 218, 152, 0.45))
ctx.setLineWidth(12)
ctx.addPath(bgPath)
ctx.strokePath()

guard let cgImg = ctx.makeImage() else { exit(1) }
let rep = NSBitmapImageRep(cgImage: cgImg)
guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
