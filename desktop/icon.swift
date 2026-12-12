import AppKit

let edge = 1024
let image = NSImage(size: NSSize(width: edge, height: edge), flipped: false) { _ in
    let background = NSBezierPath(roundedRect: NSRect(x: 96, y: 96, width: 832, height: 832),
                                  xRadius: 194, yRadius: 194)
    NSColor(srgbRed: 0, green: 47.0/255, blue: 167.0/255, alpha: 1).setFill()
    background.fill()
    NSColor.white.setStroke()
    let chip = NSBezierPath(roundedRect: NSRect(x: 336, y: 336, width: 352, height: 352),
                            xRadius: 78, yRadius: 78)
    chip.lineWidth = 38
    chip.stroke()
    let pins = NSBezierPath()
    pins.lineCapStyle = .round
    pins.lineWidth = 38
    for point: CGFloat in [438, 586] {
        for (inner, outer): (CGFloat, CGFloat) in [(336, 255), (688, 769)] {
            pins.move(to: NSPoint(x: point, y: inner)); pins.line(to: NSPoint(x: point, y: outer))
            pins.move(to: NSPoint(x: inner, y: point)); pins.line(to: NSPoint(x: outer, y: point))
        }
    }
    pins.move(to: NSPoint(x: 411, y: 491))
    pins.line(to: NSPoint(x: 495, y: 491))
    pins.line(to: NSPoint(x: 538, y: 560))
    pins.line(to: NSPoint(x: 615, y: 560))
    pins.lineJoinStyle = .round
    pins.stroke()
    return true
}
let png = NSBitmapImageRep(data: image.tiffRepresentation!)!.representation(using: .png, properties: [:])!
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
