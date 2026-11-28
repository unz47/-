import AVFoundation
import ExpoModulesCore
import Speech

// 支出の音声入力（端末内認識のみ）。requiresOnDeviceRecognition=true で Apple のサーバーへ音声を送らない。
// 端末内認識に対応しない言語/端末では使えない扱いにする（外部送信なしの不変条件を優先, PROJECT_PLAN §10）。
public class SpeechInputModule: Module {
  private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ja-JP"))
  private let audioEngine = AVAudioEngine()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?

  public func definition() -> ModuleDefinition {
    Name("SpeechInput")

    Events("onResult", "onEnd", "onError")

    /// 端末内認識が使えるか（権限は見ない）。
    Function("isAvailable") { () -> Bool in
      guard let r = self.recognizer else { return false }
      return r.supportsOnDeviceRecognition
    }

    /// 音声認識とマイクの権限を求める。両方許可で true。
    AsyncFunction("requestPermissions") { (promise: Promise) in
      SFSpeechRecognizer.requestAuthorization { status in
        guard status == .authorized else {
          promise.resolve(false)
          return
        }
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
          promise.resolve(granted)
        }
      }
    }

    /// 認識開始。途中経過と確定を onResult {text, isFinal} で送る。
    AsyncFunction("start") { (promise: Promise) in
      do {
        try self.startRecognition()
        promise.resolve(nil)
      } catch {
        self.cleanup()
        promise.reject("E_SPEECH_START", error.localizedDescription)
      }
    }.runOnQueue(.main)

    /// 録音を止めて確定させる（最後の onResult(isFinal) → onEnd が来る）。
    Function("stop") {
      self.audioEngine.stop()
      self.audioEngine.inputNode.removeTap(onBus: 0)
      self.request?.endAudio()
    }

    /// 結果を待たずに中止。
    Function("cancel") {
      self.task?.cancel()
      self.cleanup()
    }

    OnDestroy {
      self.task?.cancel()
      self.cleanup()
    }
  }

  private func startRecognition() throws {
    guard let recognizer = recognizer, recognizer.isAvailable,
      recognizer.supportsOnDeviceRecognition
    else {
      throw NSError(
        domain: "SpeechInput", code: 1,
        userInfo: [NSLocalizedDescriptionKey: "この端末では端末内の音声認識を使えません"])
    }
    task?.cancel()
    cleanup()

    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.record, mode: .measurement, options: .duckOthers)
    try session.setActive(true, options: .notifyOthersOnDeactivation)

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.requiresOnDeviceRecognition = true  // 音声を外部送信しない
    request.taskHint = .dictation
    if #available(iOS 16.0, *) {
      request.addsPunctuation = false
    }
    self.request = request

    let input = audioEngine.inputNode
    let format = input.outputFormat(forBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
    audioEngine.prepare()
    try audioEngine.start()

    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      guard let self = self else { return }
      if let result = result {
        self.sendEvent(
          "onResult",
          ["text": result.bestTranscription.formattedString, "isFinal": result.isFinal])
        if result.isFinal {
          self.cleanup()
          self.sendEvent("onEnd", [:])
          return
        }
      }
      if let error = error {
        self.cleanup()
        // 無音で止めた等の「結果なし」はエラー扱いせず終了として返す。
        let nsError = error as NSError
        if nsError.domain == "kAFAssistantErrorDomain" && nsError.code == 1110 {
          self.sendEvent("onEnd", [:])
        } else {
          self.sendEvent("onError", ["message": error.localizedDescription])
        }
      }
    }
  }

  private func cleanup() {
    if audioEngine.isRunning {
      audioEngine.stop()
      audioEngine.inputNode.removeTap(onBus: 0)
    }
    request = nil
    task = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
