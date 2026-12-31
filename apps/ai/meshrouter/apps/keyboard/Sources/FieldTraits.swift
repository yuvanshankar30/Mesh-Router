import UIKit

extension TypingTraits {
    /// What a field asks of a keyboard. iOS leaves out what the app never said.
    init(_ field: any UITextInputTraits) {
        self.init()
        let type = field.keyboardType ?? .default
        rows = switch type {
        case .URL: .web
        case .emailAddress: .email
        case .webSearch: .search
        case .twitter: .social
        case .numberPad, .asciiCapableNumberPad, .phonePad: .digits(decimal: nil)
        case .decimalPad: .digits(decimal: Locale.current.decimalSeparator ?? ".")
        default: .normal
        }
        opensOnNumbers = type == .numbersAndPunctuation
        enter = switch field.returnKeyType ?? .default {
        case .go: .go
        case .google, .yahoo, .search: .search
        case .join: .join
        case .next: .next
        case .route: .route
        case .send: .send
        case .done: .done
        case .emergencyCall: .emergency
        case .continue: .proceed
        default: .line
        }
        enterNeedsText = field.enablesReturnKeyAutomatically ?? false
        let content = field.textContentType ?? nil
        isPrivate = field.isSecureTextEntry == true || content.map(Self.privateContent.contains) == true
        capitals = switch field.autocapitalizationType ?? .sentences {
        case _ where isPrivate: .none
        case .none: .none
        case .words: .words
        case .allCharacters: .all
        default: .sentences
        }
        // A field without spelling checks, as for code, wants no corrections unless it says so.
        corrects = switch field.autocorrectionType ?? .default {
        case .no: false
        case .yes: true
        default: field.spellCheckingType != .no
        }
        // The other types promise plain characters.
        smartQuotes = type == .default && field.smartQuotesType != .no
        smartDashes = type == .default && field.smartDashesType != .no
    }

    private static let privateContent: Set<UITextContentType> = [
        .username, .password, .newPassword, .oneTimeCode, .creditCardNumber, .creditCardSecurityCode, .creditCardName,
        .creditCardGivenName, .creditCardMiddleName, .creditCardFamilyName, .creditCardExpiration,
        .creditCardExpirationMonth, .creditCardExpirationYear, .creditCardType,
    ]
}
