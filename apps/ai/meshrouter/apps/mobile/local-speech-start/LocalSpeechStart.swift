import Foundation
import LocalSpeech
// Expo's generated ExpoModulesProvider.swift imports it as internal, and Swift then wants the level said here too.
// Public, because the conformance below is.
public import MeshRouterDictation
import UIKit

// The dictation module is a pod, and a pod can't use a Swift package. So this file is compiled into the app
// itself by `plugins/withLocalSpeech.cjs`, and the module finds it by its name.

extension ParakeetSpeech: @retroactive PhoneModel {}

@objc(MeshRouterLocalSpeechStart)
final class LocalSpeechStart: NSObject {
  @objc static func start() {
    PhoneModelStore.shared = PhoneModelStore.shared ?? ParakeetStore()
  }
}

/// Parakeet Ultra for the app: its download, and the app's own use of it.
private final class ParakeetStore: PhoneModelStore, @unchecked Sendable {
  private let store = DictationStore.shared
  private let speech: PhoneSpeech
  private lazy var download = ModelDownload(
    folder: store.phoneModelFolder, mark: DictationNames.phoneModelMark
  ) { [weak self] state in self?.changed(state) }

  override init() {
    speech = PhoneSpeech(store: store, model: ParakeetSpeech(), isKeyboard: false)
    super.init()
    // Made now, or two threads could make two of them.
    _ = download
    DictationEngine.shared.phone = speech
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) {
      [speech] _ in speech.drop()
    }
    // iOS keeps the Neural Engine for the app in front, and ends large apps behind it first.
    center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) {
      [speech] _ in speech.closed()
    }
  }

  override var isSupported: Bool { ParakeetSpeech.isSupported }
  override var totalBytes: Int { download.files.bytes }
  override var state: [String: Any] { values(download.state) }
  /// The model, or what there is of it, and the copies iOS made of it for the app and the keyboard.
  override var usedBytes: Int { download.bytesHere + store.compiledBytes }

  override func start() { download.start() }
  override func stop() { download.stop() }
  override func delete() throws {
    // First the choice, so no dictation looks for a model that is going.
    choose(.groq)
    speech.drop()
    try download.delete()
    speech.tidy()
  }

  private func changed(_ state: ModelDownload.State) {
    // The person asked for it by downloading. Until now Groq stayed on, and it stays for a language the model
    // doesn't know, or while it isn't sure that the keyboard has the memory: the tab says so.
    if state == .ready, PhoneSpeech.mayStartByItself(store) { choose(.phone) }
    onChange?(values(state))
  }

  private func choose(_ place: SpeechPlace) {
    var settings = store.settings
    settings.speech = place
    store.settings = settings
  }

  private func values(_ state: ModelDownload.State) -> [String: Any] {
    switch state {
    case .missing(let bytes): ["state": "missing", "bytes": bytes]
    case .downloading(let bytes): ["state": "downloading", "bytes": bytes]
    case .waitingForWiFi(let bytes): ["state": "waiting", "bytes": bytes]
    case .noSpace: ["state": "noSpace", "bytes": download.bytesHere]
    case .failed: ["state": "failed", "bytes": download.bytesHere]
    case .ready: ["state": "ready", "bytes": 0]
    }
  }
}
