import CoreImage
import ExpoModulesCore
import UIKit
import Vision
import VisionKit

#if canImport(FoundationModels)
import FoundationModels
#endif

// 端末内レシートOCR（§11.9）。画像・テキストは一切外部送信しない。
// 撮影: VisionKit の書類スキャナ（縁検出・台形補正・コントラスト補正・複数枚）または写真1枚。
// 文字起こし: Apple Vision。抽出: 対応機（iOS 26+ / Apple Intelligence）は端末内 LLM（Foundation Models）、
// それ以外は JS 側のヒューリスティック（parse.ts）。
public class VisionOcrModule: Module {
  private var scanner: DocumentScannerSession?

  public func definition() -> ModuleDefinition {
    Name("VisionOcr")

    AsyncFunction("getCapabilities") { () -> [String: Any] in
      return [
        "onDeviceLLM": onDeviceLLMAvailable(),
        "documentScanner": VNDocumentCameraViewController.isSupported,
      ]
    }

    // 書類スキャナを開き、撮影ページを一時 JPEG に書き出してパスを返す。キャンセルは空配列。
    AsyncFunction("scanDocument") { (promise: Promise) in
      guard VNDocumentCameraViewController.isSupported else {
        promise.reject("E_UNSUPPORTED", "この端末では書類スキャナを使えません")
        return
      }
      guard let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject("E_NO_VC", "画面を取得できませんでした")
        return
      }
      let session = DocumentScannerSession { [weak self] result in
        self?.scanner = nil
        switch result {
        case .success(let paths): promise.resolve(["paths": paths])
        case .failure(let error): promise.reject("E_SCAN", error.localizedDescription)
        }
      }
      self.scanner = session
      session.present(from: presenter)
    }.runOnQueue(.main)

    AsyncFunction("recognizeText") { (path: String, promise: Promise) in
      guard let cgImage = loadCGImage(path) else {
        promise.reject("E_IMAGE", "画像を読み込めませんでした")
        return
      }
      // 写真（アルバム等）は書類矩形を検出して台形補正。スキャナ経由は補正済みなので検出が外れても原画像のまま。
      let target = correctDocumentPerspective(cgImage)

      let request = VNRecognizeTextRequest { request, error in
        if let error = error {
          promise.reject("E_OCR", error.localizedDescription)
          return
        }
        let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
        var lines: [[String: Any]] = []
        for o in observations {
          guard let top = o.topCandidates(1).first else { continue }
          let b = o.boundingBox
          lines.append([
            "text": top.string,
            "confidence": top.confidence,
            "x": b.minX,
            "y": b.minY,
            "width": b.width,
            "height": b.height,
          ])
        }
        promise.resolve(["lines": lines])
      }
      request.recognitionLanguages = ["ja-JP", "en-US"]
      request.recognitionLevel = .accurate
      // レシートは金額・店舗番号が多く、言語補正の誤補正の害が大きい（§11.9）。
      request.usesLanguageCorrection = false
      if #available(iOS 16.0, *) {
        request.revision = VNRecognizeTextRequestRevision3
      }

      DispatchQueue.global(qos: .userInitiated).async {
        let handler = VNImageRequestHandler(cgImage: target, options: [:])
        do {
          try handler.perform([request])
        } catch {
          promise.reject("E_OCR", error.localizedDescription)
        }
      }
    }

    // 端末内 LLM で、レシート全文（OCR）または話し言葉から支出を構造化して取り出す。
    // mode: "receipt" | "voice"。categories はユーザーのカテゴリ名（この中から選ばせる）。
    // today は "YYYY-MM-DD"（「昨日」などの相対日付の基準）。非対応機では reject（JS 側でヒューリスティックへ）。
    AsyncFunction("extractExpense") {
      (text: String, mode: String, categories: [String], today: String, promise: Promise) in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        guard SystemLanguageModel.default.availability == .available else {
          promise.reject("E_LLM_UNAVAILABLE", "端末内 AI を利用できません")
          return
        }
        Task {
          do {
            let result = try await extractWithLLM(
              text: text, mode: mode, categories: categories, today: today)
            promise.resolve(result)
          } catch {
            promise.reject("E_LLM", error.localizedDescription)
          }
        }
        return
      }
      #endif
      promise.reject("E_LLM_UNAVAILABLE", "端末内 AI を利用できません")
    }
  }
}

// MARK: - 端末内 LLM（Foundation Models）

private func onDeviceLLMAvailable() -> Bool {
  #if canImport(FoundationModels)
  if #available(iOS 26.0, *) {
    return SystemLanguageModel.default.availability == .available
  }
  #endif
  return false
}

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable(description: "支出1件の抽出結果。読み取れない項目は空文字か0にする。推測で埋めない。")
struct ExtractedExpense {
  @Guide(description: "支払った合計金額（税込・円・整数）。お預り・お釣り・小計・税額・ポイントは除く。不明なら0")
  var total: Int
  @Guide(description: "店名またはサービス名。レシート上部の店名をそのまま。不明なら空文字")
  var merchant: String
  @Guide(description: "支払日 YYYY-MM-DD。相対表現（今日・昨日など）は基準日から計算。不明なら空文字")
  var date: String
  @Guide(description: "支払時刻 HH:mm（24時間表記）。不明なら空文字")
  var time: String
  @Guide(description: "カテゴリ名。候補一覧の中から最も近いものを1つ。判断できなければ空文字")
  var category: String
  @Guide(description: "補足メモ（品目の要約など、20文字以内）。不要なら空文字")
  var memo: String
}

@available(iOS 26.0, *)
private func extractWithLLM(
  text: String, mode: String, categories: [String], today: String
) async throws -> [String: Any] {
  let instructions = """
    あなたは家計簿アプリの入力補助です。与えられた日本語テキストから支出1件を抽出します。
    数値は書かれているものだけを使い、推測で作らないでください。
    基準日（今日）は \(today) です。
    カテゴリ候補: \(categories.joined(separator: "、"))
    """
  let session = LanguageModelSession(instructions: instructions)
  let prompt: String
  if mode == "voice" {
    prompt = "次は支出を記録するために話した内容です。\n「\(text)」"
  } else {
    // 長いレシートでもコンテキストに収まるよう上限を設ける（店名・合計・日時は前後に集中している）。
    let clipped = text.count > 2500 ? String(text.prefix(1500)) + "\n…\n" + String(text.suffix(1000)) : text
    prompt = "次はレシートを OCR したテキストです（上から順）。\n\(clipped)"
  }
  let response = try await session.respond(
    to: prompt, generating: ExtractedExpense.self,
    options: GenerationOptions(temperature: 0))
  let r = response.content
  return [
    "total": r.total,
    "merchant": r.merchant,
    "date": r.date,
    "time": r.time,
    "category": r.category,
    "memo": r.memo,
  ]
}
#endif

// MARK: - 書類スキャナ（VisionKit）

private final class DocumentScannerSession: NSObject, VNDocumentCameraViewControllerDelegate {
  private let completion: (Result<[String], Error>) -> Void
  private var finished = false

  init(completion: @escaping (Result<[String], Error>) -> Void) {
    self.completion = completion
  }

  func present(from presenter: UIViewController) {
    let vc = VNDocumentCameraViewController()
    vc.delegate = self
    presenter.present(vc, animated: true)
  }

  private func finish(_ controller: VNDocumentCameraViewController, _ result: Result<[String], Error>) {
    guard !finished else { return }
    finished = true
    controller.dismiss(animated: true) { self.completion(result) }
  }

  func documentCameraViewController(
    _ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan
  ) {
    var paths: [String] = []
    let dir = FileManager.default.temporaryDirectory
    for i in 0..<scan.pageCount {
      let image = scan.imageOfPage(at: i)
      guard let data = image.jpegData(compressionQuality: 0.9) else { continue }
      let url = dir.appendingPathComponent("receipt-\(UUID().uuidString).jpg")
      do {
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        paths.append(url.absoluteString)
      } catch {
        continue
      }
    }
    finish(controller, .success(paths))
  }

  func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
    finish(controller, .success([]))
  }

  func documentCameraViewController(
    _ controller: VNDocumentCameraViewController, didFailWithError error: Error
  ) {
    finish(controller, .failure(error))
  }
}

// MARK: - 画像処理

private func loadCGImage(_ path: String) -> CGImage? {
  let url = path.hasPrefix("file://")
    ? (URL(string: path) ?? URL(fileURLWithPath: path))
    : URL(fileURLWithPath: path)
  guard let data = try? Data(contentsOf: url), let img = UIImage(data: data) else {
    return nil
  }
  return normalizedCGImage(img)
}

/// UIImage の向き（EXIF）を反映した CGImage。写真ライブラリの縦向き画像が横倒しで OCR されるのを防ぐ。
private func normalizedCGImage(_ image: UIImage) -> CGImage? {
  if image.imageOrientation == .up { return image.cgImage }
  let format = UIGraphicsImageRendererFormat.default()
  format.scale = image.scale
  let renderer = UIGraphicsImageRenderer(size: image.size, format: format)
  let redrawn = renderer.image { _ in image.draw(in: CGRect(origin: .zero, size: image.size)) }
  return redrawn.cgImage
}

/// 撮影画像から書類の矩形を検出し、台形補正した画像を返す。検出/補正に失敗したら原画像。
private func correctDocumentPerspective(_ cgImage: CGImage) -> CGImage {
  let ciImage = CIImage(cgImage: cgImage)
  let width = ciImage.extent.width
  let height = ciImage.extent.height

  let request = VNDetectDocumentSegmentationRequest()
  let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
  do {
    try handler.perform([request])
  } catch {
    return cgImage
  }
  guard let obs = (request.results as? [VNRectangleObservation])?.first,
    obs.confidence > 0.6
  else {
    return cgImage
  }
  // 画像のほぼ全面を占める検出（スキャナ済み画像など）は補正不要。
  if obs.boundingBox.width > 0.95 && obs.boundingBox.height > 0.95 { return cgImage }

  // 正規化座標（原点左下）→ ピクセル座標へ。
  func vec(_ p: CGPoint) -> CIVector {
    return CIVector(x: p.x * width, y: p.y * height)
  }
  guard let filter = CIFilter(name: "CIPerspectiveCorrection") else {
    return cgImage
  }
  filter.setValue(ciImage, forKey: kCIInputImageKey)
  filter.setValue(vec(obs.topLeft), forKey: "inputTopLeft")
  filter.setValue(vec(obs.topRight), forKey: "inputTopRight")
  filter.setValue(vec(obs.bottomLeft), forKey: "inputBottomLeft")
  filter.setValue(vec(obs.bottomRight), forKey: "inputBottomRight")

  guard let output = filter.outputImage else { return cgImage }
  let context = CIContext()
  return context.createCGImage(output, from: output.extent) ?? cgImage
}
