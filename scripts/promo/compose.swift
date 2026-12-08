// 広報動画の合成（縦 1080×1920）。シミュレータの録画をつなぎ、上に字幕を重ねる。
// ffmpeg なしで動くよう AVFoundation だけで書いている。
//
//   swift scripts/promo/compose.swift <config.json> <out.mp4>
//
// config.json:
// { "segments": [
//     { "title": "撮るだけ・話すだけ。", "sub": "家計簿アプリ エンログ", "duration": 2.5 },        // 文字だけの場面
//     { "file": "clip.mov", "start": 1.0, "duration": 4.0, "title": "…", "sub": "…" }      // 録画の場面
// ] }
import AVFoundation
import AppKit
import QuartzCore

struct Segment: Decodable {
  let file: String?
  let start: Double?
  let duration: Double
  let title: String?
  let sub: String?
}
struct Config: Decodable { let segments: [Segment] }

let W: CGFloat = 1080, H: CGFloat = 1920
let BG = CGColor(red: 0x0B / 255, green: 0x0E / 255, blue: 0x14 / 255, alpha: 1)
let FG = CGColor(red: 0xE6 / 255, green: 0xEA / 255, blue: 0xF0 / 255, alpha: 1)
let MUTED = CGColor(red: 0x9B / 255, green: 0xA4 / 255, blue: 0xB4 / 255, alpha: 1)
let ACCENT = CGColor(red: 0x2D / 255, green: 0xD4 / 255, blue: 0xBF / 255, alpha: 1)
let TIMESCALE: CMTimeScale = 600
let FADE = 0.25

func t(_ s: Double) -> CMTime { CMTime(seconds: s, preferredTimescale: TIMESCALE) }

let args = CommandLine.arguments
guard args.count == 3 else {
  print("usage: compose.swift <config.json> <out.mp4>")
  exit(2)
}
let configURL = URL(fileURLWithPath: args[1])
let baseDir = configURL.deletingLastPathComponent()
let outURL = URL(fileURLWithPath: args[2])
let config = try JSONDecoder().decode(Config.self, from: Data(contentsOf: configURL))

let comp = AVMutableComposition()
guard let track = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
  fatalError("track")
}

var cursor = 0.0
var instructions: [AVMutableVideoCompositionInstruction] = []
var overlays: [(Segment, Double)] = []

for seg in config.segments {
  let range = CMTimeRange(start: t(cursor), duration: t(seg.duration))
  let ins = AVMutableVideoCompositionInstruction()
  ins.timeRange = range
  ins.backgroundColor = BG

  // 文字だけの場面も、空の区間にすると末尾が書き出されないので録画を埋め草に入れる（字幕側の不透明な背景で隠す）。
  guard let file = seg.file ?? config.segments.first(where: { $0.file != nil })?.file else { fatalError("no clip") }
  let asset = AVURLAsset(url: baseDir.appendingPathComponent(file))
  let src = try await asset.loadTracks(withMediaType: .video)[0]
  let size = try await src.load(.naturalSize)
  let prefT = try await src.load(.preferredTransform)
  try track.insertTimeRange(
    CMTimeRange(start: t(seg.file == nil ? 0.5 : (seg.start ?? 0)), duration: t(seg.duration)), of: src, at: t(cursor))
  // 画面録画を下寄せで縮小（上 400px は字幕の帯）
  let videoH: CGFloat = 1480
  let scale = videoH / size.height
  let videoW = size.width * scale
  let tx = (W - videoW) / 2
  let ty: CGFloat = 400  // AVVideoComposition は左上原点
  let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
  layer.setTransform(
    prefT.concatenating(CGAffineTransform(scaleX: scale, y: scale))
      .concatenating(CGAffineTransform(translationX: tx, y: ty)),
    at: t(cursor))
  // 映像側の不透明度は触らない（0 にすると空の YUV フレーム＝緑が出る）。場面転換はカット。
  ins.layerInstructions = [layer]
  instructions.append(ins)
  overlays.append((seg, cursor))
  cursor += seg.duration
}

// --- 字幕（Core Animation。y は左下原点） ---
let parent = CALayer()
parent.frame = CGRect(x: 0, y: 0, width: W, height: H)
parent.isGeometryFlipped = false
let videoLayer = CALayer()
videoLayer.frame = parent.frame
parent.addSublayer(videoLayer)

/// 文字を自前でビットマップに描く（コマンドラインの書き出しでは CATextLayer が描画されないため）。
func textLayer(_ s: String, size: CGFloat, color: CGColor, weight: String, y: CGFloat, height: CGFloat) -> CALayer {
  let w = Int(W - 120), h = Int(height)
  let ctx = CGContext(
    data: nil, width: w * 2, height: h * 2, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.scaleBy(x: 2, y: 2)
  let para = NSMutableParagraphStyle()
  para.alignment = .center
  let str = NSAttributedString(
    string: s,
    attributes: [
      .font: NSFont(name: weight, size: size) ?? NSFont.boldSystemFont(ofSize: size),
      .foregroundColor: NSColor(cgColor: color)!,
      .paragraphStyle: para,
    ])
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
  let bounds = str.boundingRect(with: CGSize(width: CGFloat(w), height: CGFloat(h)), options: [.usesLineFragmentOrigin])
  str.draw(with: CGRect(x: 0, y: (CGFloat(h) - bounds.height) / 2, width: CGFloat(w), height: bounds.height),
           options: [.usesLineFragmentOrigin])
  NSGraphicsContext.restoreGraphicsState()
  let l = CALayer()
  l.contents = ctx.makeImage()
  l.frame = CGRect(x: 60, y: y, width: W - 120, height: height)
  return l
}

/// 区間の間だけ見せる。書き出しでは isRemovedOnCompletion=true のアニメーションが無視されるので false にし、
/// 区間の前はモデル値（0）、後ろは最後の値（0）で隠す。fade=true なら出入りを少しフェード。
func showDuring(_ layer: CALayer, begin: Double, duration: Double, fade: Bool) {
  layer.opacity = 0
  let a = CAKeyframeAnimation(keyPath: "opacity")
  let f = fade ? FADE / duration : 0.001
  a.values = fade ? [0, 1, 1, 0] : [1, 1, 1, 0]
  a.keyTimes = [0, NSNumber(value: f), NSNumber(value: 1 - f), 1]
  a.beginTime = begin == 0 ? AVCoreAnimationBeginTimeAtZero : begin
  a.duration = duration
  a.isRemovedOnCompletion = false
  a.fillMode = .forwards
  layer.add(a, forKey: "show")
}

for (seg, begin) in overlays {
  let isCard = seg.file == nil
  if isCard {
    let bg = CALayer()
    bg.frame = parent.frame
    bg.backgroundColor = BG
    showDuring(bg, begin: begin, duration: seg.duration, fade: false)
    parent.addSublayer(bg)
  }
  let group = CALayer()
  group.frame = parent.frame
  if let title = seg.title {
    let y: CGFloat = isCard ? H / 2 - 40 : H - 250
    group.addSublayer(
      textLayer(title, size: isCard ? 76 : 68, color: isCard ? ACCENT : FG, weight: "HiraginoSans-W7", y: y, height: isCard ? 230 : 130))
  }
  if let sub = seg.sub {
    let y: CGFloat = isCard ? H / 2 - 140 : H - 340
    group.addSublayer(textLayer(sub, size: 40, color: MUTED, weight: "HiraginoSans-W4", y: y, height: 80))
  }
  showDuring(group, begin: begin, duration: seg.duration, fade: true)
  parent.addSublayer(group)
}

let vc = AVMutableVideoComposition()
vc.renderSize = CGSize(width: W, height: H)
vc.frameDuration = CMTime(value: 1, timescale: 30)
vc.instructions = instructions
vc.animationTool = AVVideoCompositionCoreAnimationTool(postProcessingAsVideoLayer: videoLayer, in: parent)

try? FileManager.default.removeItem(at: outURL)
guard let export = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else {
  fatalError("export session")
}
export.videoComposition = vc
try await export.export(to: outURL, as: .mp4)
print("wrote \(outURL.path) (\(String(format: "%.1f", cursor))s)")
