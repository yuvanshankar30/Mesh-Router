import UIKit

// What the typing keys make of a field's wishes, with UIKit as Mac Catalyst has it.

var failures = 0
func same<T: Equatable>(_ got: T, _ wanted: T, _ name: String, line: Int = #line) {
    if got == wanted { return }
    failures += 1
    print("FAIL line \(line): \(name): \(got), not \(wanted)")
}

/// An app that says nothing.
final class Silent: NSObject, UITextInputTraits {}

final class Field: NSObject, UITextInputTraits {
    var keyboardType = UIKeyboardType.default
    var returnKeyType = UIReturnKeyType.default
    var autocapitalizationType = UITextAutocapitalizationType.sentences
    var autocorrectionType = UITextAutocorrectionType.default
    var spellCheckingType = UITextSpellCheckingType.default
    var smartQuotesType = UITextSmartQuotesType.default
    var smartDashesType = UITextSmartDashesType.default
    var enablesReturnKeyAutomatically = false
    var isSecureTextEntry = false
    var textContentType: UITextContentType! = nil
}

func traits(_ change: (Field) -> Void) -> TypingTraits {
    let field = Field()
    change(field)
    return TypingTraits(field)
}

same(TypingTraits(Silent()), TypingTraits(), "a field that says nothing is a normal one")
same(traits { _ in }, TypingTraits(), "and so is one with the usual answers")

let point = Locale.current.decimalSeparator ?? "."
let rows: [(UIKeyboardType, KeyRows)] = [
    (.asciiCapable, .normal), (.numbersAndPunctuation, .normal), (.URL, .web), (.emailAddress, .email),
    (.webSearch, .search), (.twitter, .social), (.numberPad, .digits(decimal: nil)),
    (.asciiCapableNumberPad, .digits(decimal: nil)), (.decimalPad, .digits(decimal: point)),
]
for (type, wanted) in rows {
    let got = traits { $0.keyboardType = type }
    same(got.rows, wanted, "keys of type \(type.rawValue)")
    same(got.opensOnNumbers, type == .numbersAndPunctuation, "first page of type \(type.rawValue)")
    same(got.smartQuotes || got.smartDashes, false, "plain characters in type \(type.rawValue)")
}

let enters: [(UIReturnKeyType, EnterKey)] = [
    (.go, .go), (.google, .search), (.yahoo, .search), (.search, .search), (.join, .join), (.next, .next),
    (.route, .route), (.send, .send), (.done, .done), (.emergencyCall, .emergency), (.continue, .proceed),
]
for (type, wanted) in enters { same(traits { $0.returnKeyType = type }.enter, wanted, "return key \(type.rawValue)") }
same(traits { $0.enablesReturnKeyAutomatically = true }.enterNeedsText, true, "return waits for text")

let capitals: [(UITextAutocapitalizationType, TypingTraits.Capitals)] = [
    (.none, .none), (.words, .words), (.sentences, .sentences), (.allCharacters, .all),
]
for (type, wanted) in capitals {
    same(traits { $0.autocapitalizationType = type }.capitals, wanted, "capitals \(type.rawValue)")
}

same(traits { $0.autocorrectionType = .no }.corrects, false, "refuses corrections")
same(traits { $0.spellCheckingType = .no }.corrects, false, "no spelling, no corrections")
same(traits { $0.autocorrectionType = .yes; $0.spellCheckingType = .no }.corrects, true, "unless it asks for them")
same(traits { $0.smartQuotesType = .no }.smartQuotes, false, "straight quotes")
same(traits { $0.smartDashesType = .no }.smartDashes, false, "plain dashes")

for content in [UITextContentType.username, .password, .newPassword, .oneTimeCode, .creditCardNumber, .creditCardSecurityCode] {
    let got = traits { $0.textContentType = content }
    same(got.isPrivate, true, "\(content.rawValue) is private")
    same(got.capitals, .none, "\(content.rawValue) starts small")
}
same(traits { $0.isSecureTextEntry = true }.isPrivate, true, "so is a hidden text")
same(traits { $0.textContentType = .name }.isPrivate, false, "a name is not")

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("traits: all passed")
