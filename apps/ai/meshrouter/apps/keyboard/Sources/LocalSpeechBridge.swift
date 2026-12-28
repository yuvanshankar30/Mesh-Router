import LocalSpeech

/// Gives the Engine the speech model of `apps/local-speech`. Only this file knows that package here; the app has
/// its own in `apps/mobile/local-speech-start`.
nonisolated extension ParakeetSpeech: PhoneModel {}

enum LocalSpeechBridge {
    static func make() -> PhoneSpeech { PhoneSpeech(store: .shared, model: ParakeetSpeech(), isKeyboard: true) }
}
