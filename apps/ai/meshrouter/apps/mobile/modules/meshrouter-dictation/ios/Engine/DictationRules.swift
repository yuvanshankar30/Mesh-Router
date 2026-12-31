import Foundation

/// Cleans up a dictation on the phone itself: at once, on every iPhone, without a key, a model or the network.
/// It takes back what the speaker took back, and writes the marks and lists they said. It never writes a word that
/// was not said, and where the words don't show clearly what is meant, they stay as they were said.
nonisolated enum DictationRules {
    /// Empty only when the speaker took all of it back.
    static func clean(_ heard: String, language: String?) -> String {
        let spoken = DictationHeard.withoutFillers(heard, language: language)
        guard spoken.contains(where: \.isLetter) || spoken.contains(where: \.isNumber) else { return heard }
        var text = spoken
        // After each change the words around it may read differently. What lies well before it is done with.
        var from = 0
        for _ in 0..<100 {
            let speech = Speech(text, language: language)
            var next: String?
            var reach = 300
            while next == nil, from < speech.written.length {
                next = speech.marks(from: from, to: from + reach).lazy.compactMap(speech.takeBack).first
                from += reach
                reach *= 2
            }
            guard let next else { break }
            if next.isEmpty { return "" }
            from = max(0, (text as NSString).commonPrefix(with: next, options: .literal).utf16.count - 200)
            text = next
        }
        text = withoutRepeats(text, language: language)
        text = withMarks(text, language: language)
        text = withList(text, language: language)
        // French has a space before "?" and "!".
        return tidy(text, tight: language == "fr" ? ",." : ",.?!;:", startsWithCapital: heard.first { $0.isLetter }?.isUppercase == true)
    }

    private static func tidy(_ text: String, tight: String, startsWithCapital: Bool) -> String {
        var text = text
        for (pattern, template) in [
            (#"[ \t]{2,}"#, " "), (#"[ \t]+([\#(tight)])(?=\s|$)"#, "$1"), (#",(?:\s*,)+"#, ","),
            (#",\s*([.?!])(?=\s|$)"#, "$1"), (#"^[\s,;.]+(?=[\p{L}\p{N}])"#, ""), (#"[ \t]+(?=\n)"#, ""),
        ] {
            text = DictationPattern.replace(pattern, in: text, with: template)
        }
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return startsWithCapital ? capitalized(text) : text
    }

    /// "iPhone" and "example.com" keep their first letter.
    static func capitalized(_ text: String) -> String {
        guard let first = text.first, first.isLowercase else { return text }
        let word = text.prefix { !$0.isWhitespace }
        if word.dropFirst().contains(where: \.isUppercase) { return text }
        if !DictationPattern.matches(#"^\S*[\p{L}\p{N}][._@/][\p{L}\p{N}]"#, in: String(word)).isEmpty { return text }
        return first.uppercased() + text.dropFirst()
    }

    // MARK: Repeats

    /// Words that are never said twice in a row on purpose, for the languages where we know them.
    private static let stutters: [String: Set<String>] = [
        "en": ["i", "the", "a", "to", "and", "we", "it", "of", "is", "my"], "de": ["ich", "und", "wir", "zu", "mit"],
        "fr": ["je", "le", "et", "de"], "es": ["el", "la", "y", "de", "que"],
    ]

    /// "I think, I think we should" and "the the report". One of the two goes.
    private static func withoutRepeats(_ heard: String, language: String?) -> String {
        var text = heard
        for length in [3, 2, 1] {
            let speech = Speech(text, language: language)
            let words = speech.words
            var gone: [NSRange] = []
            var index = 0
            while index + 2 * length < words.count {
                let first = index..<(index + length), second = (index + length)..<(index + 2 * length)
                guard speech.isRepeat(first, second, of: stutters[language ?? ""] ?? []) else {
                    index += 1
                    continue
                }
                gone.append(NSRange(location: words[first.upperBound - 1].end, length: words[second.upperBound - 1].end - words[first.upperBound - 1].end))
                index = second.upperBound
            }
            for range in gone.reversed() { text = (text as NSString).replacingCharacters(in: range, with: "") }
        }
        return text
    }

    // MARK: Spoken marks

    private enum Mark {
        case sign(String), line(String), period, underscore, flag, decimal
    }
    private static let marks: [String: [(words: [String], mark: Mark)]] = [
        "en": [
            (["comma"], .sign(",")), (["full", "stop"], .sign(".")), (["question", "mark"], .sign("?")),
            (["exclamation", "mark"], .sign("!")), (["exclamation", "point"], .sign("!")),
            (["new", "line"], .line("\n")), (["new", "paragraph"], .line("\n\n")), (["period"], .period),
            (["underscore"], .underscore), (["dash", "dash"], .flag), (["dash-dash"], .flag),
        ],
        "de": [
            (["komma"], .sign(",")), (["fragezeichen"], .sign("?")), (["ausrufezeichen"], .sign("!")),
            (["neue", "zeile"], .line("\n")), (["neuer", "absatz"], .line("\n\n")),
        ],
        "fr": [
            (["virgule"], .sign(",")), (["point", "d'interrogation"], .sign("?")),
            (["point", "d'exclamation"], .sign("!")), (["nouvelle", "ligne"], .line("\n")),
            (["nouveau", "paragraphe"], .line("\n\n")), (["à", "la", "ligne"], .line("\n")),
        ],
        "es": [
            (["signo", "de", "interrogación"], .sign("?")), (["nueva", "línea"], .line("\n")),
            (["nuevo", "párrafo"], .line("\n\n")),
        ],
    ]
    /// Behind one of these the words name a thing: "add a comma", "the last question mark".
    private static let naming = words("""
        the a an this that these those my our your his her its their one two each every another no any some with without \
        and or missing extra last first second third next previous trailing leading single double big huge giant real \
        large small little red oxford serial decimal inverted add adding added remove removing delete deleting insert \
        put type use using used write called named say said says word symbol have has had need needs want wants see is \
        are was were not in on of for as by from start starts trial time waiting grace free replace replacing change \
        changing launch launched launching
        der die das den dem ein eine einen einer einem kein keine mit ohne und oder im am zum zur dieses diese dieser \
        diesem fehlt fehlende
        le la les un une des du de cette ce sans avec et ou au aller va vais retour passe passer passez revenir pêche \
        pêcher
        el los las una esta otro otra con sin y o del al
        """)
    /// Before one of these they do too: "comma separated", "new line items".
    private static let named = words("""
        of is was in at are were has should separated delimited key keys character characters symbol button icon item \
        items manager managers break breaks emoji sign signs before after between when instead and or
        ist war im am fehlt zwischen vor nach
        est était dans manque entre
        es está en falta entre
        """)

    /// "A whole new line", "ein großes Komma": such words may stand between the article and the thing.
    private static let determiners = words("""
        a an the this that these those my our your his her its their one each every another no any some
        der die das den dem ein eine einen einer einem eines kein keine keinen mein meine dein deine sein seine ihr ihre unser unsere jede jeder jedes diese dieser dieses
        le la les un une des du cette ce cet mon ma ton ta son sa notre votre leur chaque aucune aucun
        el los las una este esta mi tu su nuestra nuestro cada otro otra ningún ninguna
        """)
    private static let describing = words("""
        whole brand entire complete total totally completely entirely absolutely really truly very quite pretty rather fairly slightly \
        bigger biggest smaller smallest larger largest greatest great nice perfect proper simple clear obvious certain fresh blank empty \
        main separate different exciting new wrong unnecessary needless
        ganz völlig komplett total absolut wirklich sehr echt richtig einfach
        tout toute totalement complètement vraiment très grand grande gros grosse petit petite autre seul seule simple immense énorme \
        véritable vrai vraie nouveau nouvelle belle dernier dernière premier première deuxième
        completamente totalmente realmente muy gran grande pequeño pequeña verdadero verdadera simple nuevo nueva único única último \
        última primer primera segundo segunda
        """)
    private static func describes(_ word: String) -> Bool {
        describing.contains(word) || !DictationPattern.matches(
            #"^(?:\w{4,}(?:ous|ful)|(?:ganz|völlig|komplett|groß|größer|größt|klein|kleiner|kleinst|einzig|einzeln|neu|riesig|dick|letzt|erst|nächst|zweit|"#
                + #"zusätzlich|falsch|überflüssig|echt|richtig|einfach|leer|ander)(?:e[rsnm]?))$"#, in: word).isEmpty
    }

    private static func withMarks(_ heard: String, language: String?) -> String {
        guard let marks = marks[language ?? ""] else { return heard }
        let speech = Speech(heard, language: language)
        let words = speech.words
        var found: [(range: Range<Int>, mark: Mark)] = []
        var index = 0
        while index < words.count {
            // "3 Komma 5" is one number. "Drei Komma fünf" stays as it was said.
            if let isDigits = speech.isDecimalComma(index) {
                if isDigits { found.append((index..<(index + 1), .decimal)) }
                index += 1
                continue
            }
            let hit = marks.first { entry in
                let end = index + entry.words.count
                guard end <= words.count, zip(index..<end, entry.words).allSatisfy({ words[$0].text == $1 }) else { return false }
                return (index + 1..<end).allSatisfy { !speech.pauses($0) } && speech.isSaidAsMark(index..<end, naming, named)
                    && !speech.isDescribed(index, determiners, describes)
            }
            if let hit { found.append((index..<(index + hit.words.count), hit.mark)) }
            index += hit?.words.count ?? 1
        }
        // "Period" is a word of its own, so it is a mark only beside another one and at the end of something.
        let starts = Set(found.map(\.range.lowerBound))
        let isDictated = found.contains { if case .sign = $0.mark { true } else if case .line = $0.mark { true } else { false } }
        found = found.filter {
            guard case .period = $0.mark else { return true }
            let end = $0.range.upperBound
            return isDictated && (end == words.count || speech.pauses(end) || starts.contains(end))
        }
        // "Il attend à la ligne rouge": as a mark it stands beside another one, or after a pause.
        let ends = Set(found.map(\.range.upperBound))
        found = found.filter {
            let (start, end) = ($0.range.lowerBound, $0.range.upperBound)
            guard words[start].text == "à", !ends.contains(start), !starts.contains(end) else { return true }
            return speech.pauses(start) && end < words.count && (speech.pauses(end) || !speech.namesALine(end))
        }
        guard !found.isEmpty else { return heard }
        return speech.writing(found.map { hit in
            switch hit.mark {
            case .sign(let sign): (hit.range, sign, false)
            case .line(let line): (hit.range, line, false)
            case .period: (hit.range, ".", false)
            case .underscore: (hit.range, "_", true)
            case .flag: (hit.range, "--", true)
            case .decimal: (hit.range, ",", true)
            }
        })
    }

    // MARK: Lists

    /// "Make a bullet list, milk, eggs and bread". Anything less clear stays a sentence.
    private static func withList(_ heard: String, language: String?) -> String {
        let plain = heard.replacingOccurrences(of: "’", with: "'")
        guard DictationPattern.ranges(DictationCleanup.listRequest, in: plain).count == 1,
              DictationPattern.ranges(DictationCleanup.listOrder, in: plain).isEmpty,
              let request = DictationPattern.ranges(DictationCleanup.ownListRequest, in: plain).first
        else { return heard }
        let whole = heard as NSString
        let asked = whole.substring(with: request)
        // The mark that ends the sentence before belongs to that sentence.
        let head = whole.substring(to: request.location) + asked.prefix { ".!?…\n".contains($0) }
        let rest = String(whole.substring(from: NSMaxRange(request)).drop { !$0.isLetter && !$0.isNumber })
        let isNumbered = !DictationPattern.matches(#"number|nummer|numer|numér"#, in: asked).isEmpty

        let numbered = numberedItems(rest, language: language)
        guard let (items, after) = numbered ?? items(rest, language: language) else { return heard }
        if numbered == nil, isAboutTheList(items, asked: asked) { return heard }
        let cleaned = items.map {
            capitalized($0.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".,;:"))))
        }
        // "One, buy milk, two, call Sam" has its numbers as items.
        let numbers = DictationCleanup.numberWords + DictationCleanup.orderWords
        guard cleaned.count > 1, cleaned.allSatisfy({
            !$0.isEmpty && $0.split(whereSeparator: \.isWhitespace).count <= 12 && !$0.contains("\n") && !numbers.contains($0.lowercased())
        }) else { return heard }
        let lines = cleaned.enumerated().map { (isNumbered ? "\($0.offset + 1). " : "- ") + $0.element }
        let front = head.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ",")))
        let back = after.trimmingCharacters(in: .whitespacesAndNewlines)
        let list = ([front] + lines + [capitalized(back)]).filter { !$0.isEmpty }.joined(separator: "\n")
        return DictationCleanup.keepsList(list, heard: heard, taken: []) ? list : heard
    }

    /// An order for an AI may say what the list should be: "Make a bullet list, with all the bugs, and put it in the
    /// readme". Then it stays a sentence, and so it does where a "no" stands between the items.
    private static func isAboutTheList(_ items: [String], asked: String) -> Bool {
        let items = items.map { $0.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" && $0 != "’" }.map(String.init) }
        guard let first = items.first, let opening = first.first else { return true }
        // "A bullet list of things we need, milk and eggs."
        if first.count > 1, !DictationPattern.matches(#"\b(?:of|for|with)$"#, in: asked).isEmpty { return true }
        return aboutLists.contains(opening) || items.contains { $0.count == 1 && ["no", "nein", "non", "nee", "não", "nu"].contains($0[0]) }
            || items.contains { !listed.isDisjoint(with: $0) }
    }
    private static let aboutLists = words("""
        with without about of for from in as to on by sorted ordered grouped one no not but if only just please then so i you we it that which \
        where use keep include add put make sort no at up
        mit ohne über von für aus in als nach bitte dann ich es nur kein keine wenn nutze sortiert
        avec sans sur de des du pour en dans par qui que je s'il triée
        con sin sobre de para en por que yo ordenada
        """)
    /// What an order says of the list itself: "put it in the readme".
    private static let listed = words("it them me sie mir es")

    /// "First, buy milk, second, call Sam."
    private static func numberedItems(_ text: String, language: String?) -> ([String], String)? {
        let numbers = DictationPattern.ranges(DictationCleanup.listNumbers, in: text)
        guard numbers.count > 1, numbers[0].location == 0 else { return nil }
        let whole = text as NSString
        var items = zip(numbers, numbers.dropFirst()).map {
            whole.substring(with: NSRange(location: NSMaxRange($0), length: $1.location - NSMaxRange($0)))
        }
        let (last, after) = firstSentence(whole.substring(from: NSMaxRange(numbers[numbers.count - 1])), language: language)
        items.append(last)
        return (items, after)
    }

    private static func items(_ text: String, language: String?) -> ([String], String)? {
        // "Bullet list, new line, milk, new line, eggs."
        if text.contains("\n") {
            let block = text.components(separatedBy: "\n\n")
            let lines = block[0].split(separator: "\n").map(String.init)
            if lines.count > 1 { return (lines, block.dropFirst().joined(separator: "\n\n")) }
        }
        let (sentence, after) = firstSentence(text, language: language)
        let and = #"\s+(?:and|und|y|et)\s+"#
        func split(_ text: String, _ pattern: String) -> [String] {
            DictationPattern.replace(pattern, in: text, with: "\u{1}").split(separator: "\u{1}").map(String.init)
        }
        var items = split(sentence, #",\s+"#)
        if items.count > 1 {
            // "Milk, eggs and bread", and "milk, eggs, and bread".
            let last = items.removeLast()
            let bare = DictationPattern.replace(#"^(?:and|und|y|et)\s+"#, in: last, with: "")
            let pieces = bare == last ? split(last, and) : [bare]
            items += pieces.count > 2 ? [last] : pieces
        } else {
            items = split(sentence, and)
            if items.contains(where: { $0.split(whereSeparator: \.isWhitespace).count > 2 }) { return nil }
        }
        return items.count > 1 ? (items, after) : nil
    }

    private static func firstSentence(_ text: String, language: String?) -> (String, String) {
        let speech = Speech(text, language: language)
        guard let end = (1..<max(1, speech.words.count)).first(where: speech.ends) else { return (text, "") }
        let start = speech.words[end].start
        return ((text as NSString).substring(to: start), (text as NSString).substring(from: start))
    }

    // MARK: Formal

    private static let pronouns = "i|you|he|she|it|we|they|there|this|that"
    private static let subjects = "it|that|there|he|she|what|who|where|here|how"
    private static let adverbs = "(?:already|never|always|just|not|also|only|ever|really|recently|finally|still|now|since|once|probably|all|both)"
    /// Words that may follow "has". Those in "-ed" and "-en" that never do, or hardly, are left out.
    private static let participles = #"(?!(?:red|ten|\w*teen|seven|eleven|open|even|often|when|then|indeed|between|children|men|women|golden|"#
        + #"wooden|tired|excited|interested|supposed|based|worried|scared|married|confused|located|related)\b)\w+(?:ed|en)|"#
        + "seen|left|told|made|come|came|lost|found|won|said|sent|paid|kept|held|met|read|put|set|cut|hit|let|run|shown|grown|known|"
        + "begun|bought|brought|built|caught|felt|fought|heard|led|meant|sat|slept|sold|spent|stood|taught|thought|thrown|understood|"
        + "worn|flown|drawn|drunk|hurt|quit|shut|split|spread|cost|swum|sung|rung|sunk|stuck|struck|torn|born|sworn|lent|bent|dealt|dug|fed|fled|"
        + "hung|laid|lain|lit|shot|swept|won|wound"
    private static let asking = "what|where|who|how|when|why"
    private static let subject = #"(?:he|she|it|this|that|everyone|everybody|(?:the|my|your|his|her|our|their|this|that)\s+\w+)"#
    /// Changes in this order. The first letter keeps its size.
    private static let writtenOut: [(String, String)] = [
        (#"\b(\w+n't)'ve\b"#, "$1 have"),
        // "Don't you think": the pronoun comes first. Not "don't you dare", nor "if you don't you will".
        (#"((?:^|[.,;:!?…—–\n]\s*|\b(?:why|how|when|where|what|who|and|but|so|or)\s+)["“']?)can't\s+(\#(pronouns))\b(?!\s+(?:dare|worry|ever|and|or)\b)"#, "$1can $2 not"),
        (#"((?:^|[.,;:!?…—–\n]\s*|\b(?:why|how|when|where|what|who|and|but|so|or)\s+)["“']?)won't\s+(\#(pronouns))\b(?!\s+(?:dare|worry|ever|and|or)\b)"#, "$1will $2 not"),
        (#"((?:^|[.,;:!?…—–\n]\s*|\b(?:why|how|when|where|what|who|and|but|so|or)\s+)["“']?)(do|does|did|is|are|was|were|have|has|had|would|could|should|must)n't\s+(\#(pronouns))\b(?!\s+(?:dare|worry|ever|and|or)\b)"#, "$1$2 $3 not"),
        // "Isn't Sam coming?" has no pronoun to put first, so it stays.
        (#"((?:^|[.,;:!?…—–\n]\s*|\b(?:why|how|when|where|what|who|and|but|so|or)\s+)["“']?\w+n)'(?=t\b[^.!?\n]*\?)"#, "$1\u{E001}"),
        (#"\bcan't\b"#, "cannot"), (#"\bwon't\b"#, "will not"), (#"\bshan't\b"#, "shall not"),
        (#"\b(do|does|did|is|are|was|were|have|has|had|would|could|should|must|need)n't\b"#, "$1 not"),
        (#"(?:'ve|\s+have)\s+gotta\b"#, " have to"), (#"(?:'s|\s+has)\s+gotta\b"#, " has to"),
        (#"\b(he|she|it|that|this)\s+gotta\b"#, "$1 has to"), (#"\bgotta\b"#, "have to"),
        (#"\b(i|you|we|they|there)'ve\b"#, "$1 have"), (#"\b(would|could|should|might|must)'ve\b"#, "$1 have"),
        (#"\b(you|we|they|who|what|there)'re\b"#, "$1 are"), (#"\bi'm\b"#, "I am"),
        (#"\b(i|you|he|she|it|we|they|there|that|this|who|what)'ll\b"#, "$1 will"),
        // "He's gone home" has, "it's done" is.
        (#"\b(\#(subjects))'s(?=\s+(?:\#(adverbs)\s+)*(?:been|got|gotten|had|become)\b)"#, "$1 has"),
        (#"\b(he|she|who)'s(?=\s+(?:\#(adverbs)\s+)*(?:gone\s+\w|done\s+(?:it|this|that|a|the|his|her|my|your|our|their|all|everything|nothing|well|so)\b))"#, "$1 has"),
        // "What's he done?", "where's the milk gone?" and "how's your day been?" have the subject first.
        (#"\b(\#(asking))'s(?=\s+\#(subject)\s+(?:\#(adverbs)\s+)*(?:been|got|gotten|had|become)\b)"#, "$1 has"),
        (#"\b(where)'s(?=\s+\#(subject)\s+(?:\#(adverbs)\s+)*gone\b)"#, "$1 has"),
        (#"\b(what)'s(?=\s+(?:he|she|it)\s+(?:\#(adverbs)\s+)*done\b)"#, "$1 has"),
        (#"\b(how|where|when|why)'s(?=\s+(?:it|this|that)\s+(?:\#(adverbs)\s+)*done\b)"#, "$1 is"),
        // "What's he told you?" and "what's it made of?": as it was said.
        (#"\b(\#(asking))'(?=s\s+(?:\w+\s+){1,3}(?!(?:called|named|used)\b)(?:\#(participles)|been|got|gotten|had|become|gone|done)\b)"#, "$1\u{E001}"),
        // "He's seen it" has and "it's seen as" is: with such a word it stays as it was said.
        (#"\b(\#(subjects))'s\b(?!\s+(?:\#(adverbs)\s+)*(?:\#(participles))\b)"#, "$1 is"),
        (#"\b(i|you|he|she|it|we|they|there|that|who)'d(?=\s+(?:(?:already|never|always|just|also|only|ever|really)\s+)?(?:better|been|done|gone|had)\b)"#, "$1 had"),
        (#"\b(i|you|he|she|it|we|they|there|that|who)'d(?=\s+(?:(?:never|always|just|also|only|really|probably|definitely)\s+)?(?:like|love|be|say|prefer|have|need|want|go|rather|suggest|recommend|appreciate|expect)\b)"#, "$1 would"),
        (#"\bgonna\b"#, "going to"), (#"\bwanna\b"#, "want to"), (#"\bkinda\b"#, "kind of"), (#"\bgimme\b"#, "give me"),
        (#"\blemme\b"#, "let me"), (#"\b(i|you|we|they)\s+dunno\b"#, "$1 do not know"), (#"\bdunno\b"#, "I do not know"),
        (#"\b(?:yeah|yep|yup)\b"#, "yes"), (#"\bnope\b"#, "no"), ("\u{E001}", "'"),
    ]

    /// English only: contractions and slang written out. Other languages come back unchanged. Quotes, links, code
    /// and the words of the word list stay as they are.
    static func formal(_ text: String, language: String?, words: [String] = []) -> String {
        guard language == "en" else { return text }
        let terms = words.map { #"(?<!\w)"# + NSRegularExpression.escapedPattern(for: $0) + #"(?!\w)"# }
        let kept = ([#""[^"]*"|“[^”]*”|«[^»]*»|`[^`]*`"#, DictationCleanup.links, #"\S*(?:_|--|/|\\)\S*"#] + terms)
            .joined(separator: "|")
        // Each kept part stands aside as one sign that no pattern knows.
        let parts = DictationPattern.ranges(kept, in: text)
        var result = text as NSString
        for range in parts.reversed() { result = result.replacingCharacters(in: range, with: "\u{E000}") as NSString }
        result = (result as String).replacingOccurrences(of: "’", with: "'") as NSString
        for (pattern, template) in writtenOut {
            guard let regex = DictationPattern.regex(pattern) else { continue }
            for match in regex.matches(in: result as String, range: NSRange(location: 0, length: result.length)).reversed() {
                let old = result.substring(with: match.range)
                var new = regex.replacementString(for: match, in: result as String, offset: 0, template: template)
                if old.first(where: \.isLetter)?.isUppercase == true, let first = new.firstIndex(where: \.isLetter) {
                    new.replaceSubrange(first...first, with: new[first].uppercased())
                }
                result = result.replacingCharacters(in: match.range, with: new) as NSString
            }
        }
        var pieces = (result as String).components(separatedBy: "\u{E000}")
        // A sign that was in the text before leaves the count wrong: then nothing is changed.
        guard pieces.count == parts.count + 1 else { return text }
        if text.contains("’") { pieces = pieces.map { $0.replacingOccurrences(of: "'", with: "’") } }
        for (index, range) in parts.enumerated() { pieces[index] += (text as NSString).substring(with: range) }
        return pieces.joined()
    }

    static func words(_ list: String) -> Set<String> { Set(list.split(whereSeparator: \.isWhitespace).map(String.init)) }
}

/// One text as its words and what stands between them, and what each word means for a correction.
private nonisolated struct Speech {
    struct Word {
        /// Lower case, with straight apostrophes.
        let text: String
        let start: Int
        let end: Int
        let isCapital: Bool
        /// "I'm" is "i" here.
        var stem: String { String(text.prefix { $0 != "'" }) }
    }
    /// Words by which the speaker takes something back.
    struct Mark {
        /// Its words, with those that lead up to it: "oh, okay, never mind".
        let range: Range<Int>
        let text: String
        /// Not only "no" or "I mean": the words can take back a whole passage.
        let isStrong: Bool
    }
    private enum Kind { case day, month, number, order, name }

    let written: NSString
    let language: String?
    let words: [Word]
    /// What stands before each word, and after the last one.
    private let gaps: [String]

    private static let word = #"[#$€£@]?[\p{L}\p{M}\p{N}]+(?:['._@/:&-][\p{L}\p{M}\p{N}]+|(?<=\d),\d+)*[%€°]?"#

    init(_ text: String, language: String?) {
        written = text as NSString
        self.language = language
        let plain = text.replacingOccurrences(of: "’", with: "'")
        let line = plain as NSString
        words = DictationPattern.ranges(Self.word, in: plain).map {
            let word = line.substring(with: $0)
            return Word(
                text: word.lowercased(), start: $0.location, end: NSMaxRange($0),
                isCapital: word.first { $0.isLetter }?.isUppercase == true)
        }
        var gaps: [String] = []
        var end = 0
        for word in words {
            gaps.append(line.substring(with: NSRange(location: end, length: word.start - end)))
            end = word.end
        }
        self.gaps = gaps + [line.substring(from: end)]
    }

    // MARK: Between the words

    /// Whether a sentence ends before this word. "3 p.m. on Friday" goes on.
    func ends(_ index: Int) -> Bool {
        guard index > 0, index < words.count else { return true }
        let gap = gaps[index]
        if gap.contains(where: { "!?\n".contains($0) }) { return true }
        return gap.contains(where: { ".…".contains($0) })
            && !(written.substring(with: NSRange(location: words[index].start, length: 1)).first?.isLowercase ?? false)
    }

    func pauses(_ index: Int) -> Bool {
        guard index > 0, index < words.count else { return true }
        return gaps[index].contains { ".,;:!?…—–\n".contains($0) } || gaps[index].contains(" - ")
    }

    private func next(after index: Int, where isEnd: (Int) -> Bool) -> Int {
        var end = index + 1
        while end < words.count, !isEnd(end) { end += 1 }
        return min(end, words.count)
    }
    /// Up to the next mark of punctuation.
    private func clause(_ start: Int) -> Range<Int> { start..<next(after: start, where: pauses) }
    private func sentence(_ start: Int) -> Range<Int> { start..<next(after: start, where: ends) }

    /// Begins a part of its own after a comma: Parakeet writes one where others write a full stop.
    private static let unitStarters = DictationCleanup.askingWords.union(["i", "we", "you", "he", "she", "it", "they", "the", "let"])
    private static let conditions = DictationRules.words(
        "if when because while although since as after before once unless until whenever wenn weil falls obwohl bevor si quand cuando")

    /// The first word of the sentence, or the part of one, that ends before `end`.
    private func unit(before end: Int) -> Int {
        var start = end - 1
        while start > 0, !ends(start) { start -= 1 }
        guard language == "en", !Self.conditions.contains(words[start].text) else { return start }
        for index in stride(from: start + 1, to: end, by: 1) where gaps[index].contains(",") {
            // "Fix the color, check the tests, update the docs" are three orders.
            if (index - start >= 3 && Self.unitStarters.contains(words[index].stem))
                || (index - start >= 2 && index + 1 < end && !pauses(index + 1) && Self.orders.contains(words[index].text)) {
                start = index
            }
        }
        return start
    }

    /// Whether so much may go at once. A long part, or one with several commas, may hold more than was taken back.
    private func isOnePart(_ unit: Int, _ start: Int) -> Bool {
        let inside = unit + 1..<max(unit + 1, start)
        // "I need the report, the slides, scratch that": these are things, and no sentence of their own.
        if words[unit].text == "the", !ends(unit), !inside.contains(where: isVerb) { return false }
        return start - unit <= Self.longestPart && (ends(start) || inside.count { gaps[$0].contains(",") } < 2)
            && !inside.contains { ["and", "or"].contains(words[$0 - 1].text) && Self.orders.contains(words[$0].text) }
    }
    private static let longestPart = 30

    // MARK: What is taken back

    private static let leadIns = DictationRules.words("actually oh ok okay no nah wait um uh hmm hm well sorry ach äh ähm")
    private static let sounds = DictationCleanup.hesitations

    /// The marks that begin between these two places. Each search of a long text takes a while, so never all of it again.
    func marks(from: Int, to: Int) -> [Mark] {
        let line = written.replacingOccurrences(of: "’", with: "'")
        // A mark at either edge must be seen whole. None is as long as this.
        let start = max(0, from - 120)
        let around = NSRange(location: start, length: min(written.length, to + 120) - start)
        func find(_ pattern: String) -> [NSRange] { DictationPattern.ranges(pattern, in: line, within: around) }
        let found = find(DictationCleanup.takeBack).map { ($0, true) } + find(DictationCleanup.corrections).map { ($0, false) }
        guard !found.isEmpty else { return [] }
        var marks: [(range: Range<Int>, isStrong: Bool)] = []
        for (range, isStrong) in found.sorted(by: { $0.0.location < $1.0.location }) {
            guard var start = words.firstIndex(where: { $0.start >= range.location }) else { continue }
            let end = words.firstIndex { $0.end > NSMaxRange(range) } ?? words.count
            // The pattern for "…, no" looks at the last letter before it, which may be a word: "plan B, no wait".
            if !isStrong, words[start].start == range.location, words[start].text.count == 1, start + 1 < end,
               words[start].text != "i" || pauses(start + 1) {
                start += 1
            }
            guard start < end else { continue }
            if let last = marks.last, start <= last.range.upperBound {
                marks[marks.count - 1] = (last.range.lowerBound..<max(end, last.range.upperBound), last.isStrong || isStrong)
            } else {
                marks.append((start..<end, isStrong))
            }
        }
        return marks.filter { (from..<to).contains(words[$0.range.lowerBound].start) }.map { mark in
            var range = mark.range
            // "Sorry, I meant" and "Hmm, no, forget it": what leads up to it goes with it.
            var start = range.lowerBound
            while start > 0, Self.leadIns.contains(words[start - 1].text) { start -= 1 }
            while start < range.lowerBound, !pauses(start) { start += 1 }
            range = start..<range.upperBound
            // "No, I mean".
            for phrase in Self.meaning where words[range.upperBound...].prefix(phrase.count).map(\.text) == phrase
                && range.upperBound + phrase.count < words.count {
                range = range.lowerBound..<(range.upperBound + phrase.count)
                break
            }
            return Mark(range: range, text: words[range].map(\.text).joined(separator: " "), isStrong: mark.isStrong)
        }
    }
    private static let meaning = [
        "i mean", "i meant", "ich meine", "ich meinte", "quiero decir", "je veux dire", "voglio dire", "quero dizer", "ik bedoel",
    ].map { $0.split(separator: " ").map(String.init) }

    /// Without the words that only lead up to it.
    private func core(_ mark: Mark) -> String {
        let core = words[mark.range].drop { Self.leadIns.contains($0.text) && $0.text != "actually" }
        return core.map(\.text).joined(separator: " ")
    }

    /// Everything said before it goes.
    private static let all = #"\ball (?:of )?that\b|\beverything\b|\blet me (?:start (?:over|again)|restart)\b|^from the top$|\bvon vorne?\b|"#
        + #"\bfang\w* (?:neu|noch ?mal) an\b|\bempiezo de nuevo\b|\bje re(?:commence|prends)\b|\bricomincio\b|\btout ça\b|\btodo eso\b|\bcancella tutto\b"#
    /// These are often the dictation itself.
    private static let weak = #"^(?:(?:go(?:ing)? back|back up|start(?:ing)? (?:over|again)|cancel that|from the top)|(?:no ?){3,})$"#
    /// So are these inside a sentence: "select the line, delete that, and save".
    private static let literal = #"^(?:please )?(?:delete|erase|ignore|strike|disregard|forget (?:about )?(?:it|this)|(?:i )?take (?:that|it) back|"#
        + #"lösche? das|streich das|(?:borra|elimina|tacha) eso|(?:efface|supprime) ça|cancella questo|apaga isso|schrap dat|[șş]terge asta)\b"#
    /// Before one of these, with no pause, the words are no correction: "he said no, wait", "what I mean".
    private static let content = DictationRules.words("""
        is was are were be been being has have had there's said say says saying means means so almost with almost to can could will
        would should must don't didn't doesn't won't please let's i'll we'll you'll what when if how who which because by and or do did
        that you never just
        """)
    private static let sayings = DictationRules.words("said say says told wrote asked like thought think replied answered sagte dijo dit")
    private static let orders = DictationRules.words("""
        open select click go find copy move take add put check run fix press choose pick highlight save turn set remove buy call meet
        tap scroll navigate walk drive close enter type cut paste drag drop push pull start stop install update
        rename change use switch swap replace edit test build deploy merge commit revert undo restart refactor clean read
        do keep leave hold pour mix plug unplug wash turn
        """)
    /// "Delete that" and "ignore that" with nothing before them may be meant for the reader.
    private static let plainOrder = #"^(?:please )?(?:(?:delete|erase|ignore|strike|disregard|forget(?: about)?) (?:that|it|this)|"#
        + #"(?:lösche?|streich) das(?: wieder)?|vergiss (?:das|es)|(?:borra|elimina|tacha|olvida) eso|(?:efface|supprime|oublie) (?:ça|cela)|"#
        + #"cancella questo|apaga isso|(?:schrap|vergeet) dat|[șş]terge asta)$"#
    /// After "I lost my keys" these are an answer to it, and take nothing back.
    private static let mild = #"^(?:never ?mind|egal|laisse tomber|lascia (?:stare|perdere)|laat maar|deixa (?:pra|para) lá|olvídalo|dimenticalo|las-o(?: baltă)?|lasă)$"#

    private static let yeses: [String: Set<String>] = [
        "de": ["ja"], "es": ["sí"], "fr": ["oui"], "it": ["sì"], "pt": ["sim"], "nl": ["ja"], "ro": ["da"],
    ]
    private func isYes(_ index: Int) -> Bool {
        (Self.yeses[language ?? "en"] ?? ["yes", "yeah", "yep"]).contains(words[index].text)
    }
    private static let noes: [String: Set<String>] = [
        "en": DictationRules.words("no not cannot never nobody nothing none nowhere neither nor without hardly dont cant wont"),
        "de": DictationRules.words("nicht kein keine keinen keinem keiner nie niemals niemand nichts nein ohne"),
        "es": DictationRules.words("no nunca nadie nada ningún ninguna ni sin tampoco"),
        "fr": DictationRules.words("ne pas jamais rien aucun aucune non sans"),
        "it": DictationRules.words("non no mai niente nessuno nessuna senza"), "pt": DictationRules.words("não nunca nem sem ninguém nada"),
        "nl": DictationRules.words("niet geen nooit niets niemand nee zonder"), "ro": DictationRules.words("nu niciodată nimic nimeni fără"),
    ]
    /// "Don't use tabs, no, use spaces": with a "not" before the new words they would say the opposite.
    private func holdsNo(_ range: Range<Int>) -> Bool {
        range.drop { DictationCleanup.openers.contains(words[$0].text) }.contains {
            Self.noes[language ?? "en"]?.contains(words[$0].text) == true || (isEnglish && words[$0].text.hasSuffix("n't"))
        }
    }

    /// The text without what this mark takes back, or null when that is not clear.
    func takeBack(_ mark: Mark) -> String? {
        let start = mark.range.lowerBound, core = core(mark)
        // Nothing before it: an order for the reader.
        guard words[..<start].contains(where: { !DictationCleanup.openers.contains($0.text) }) else { return nil }
        let before = words[start - 1].text
        // "The buttons are Yes, No, Cancel" and "5, no, 6, yes" are lists.
        if isYes(start - 1) { return nil }
        if mark.range.count == 1, Self.noes[language ?? "en"]?.contains(mark.text) == true {
            if words[start].isCapital, !ends(start) { return nil }
            let first = (0...start).last(where: ends) ?? 0
            if (first + 1..<max(first + 1, next(after: start, where: ends))).contains(where: isYes) { return nil }
        }
        if !pauses(start), Self.content.contains(before) || Self.sayings.contains(before) { return nil }
        if Self.sayings.contains(before), !ends(start) { return nil }
        if core.hasPrefix("make that") || core.hasPrefix("i mean"), !pauses(start), mark.range.count < 3 { return nil }

        // "Paint the wall, from the top."
        if core == "from the top", !ends(start) { return nil }
        let isAll = has(Self.all, core), isWeak = has(Self.weak, core) || has(Self.weak, mark.text)
        let saysNo = words[mark.range].contains { $0.text == "no" }
        var after = mark.range.upperBound
        while after < words.count, Self.sounds.contains(words[after].text) { after += 1 }
        if isOver(after, since: mark.range.upperBound) { return isWeak && !isAll ? nil : withoutEnd(mark, isAll: isAll) }

        if isAll { return isFragment(after) ? nil : without(from: 0, mark, after) }
        let unit = unit(before: start)
        if ["actually", "you know what"].contains(mark.text) , mark.isStrong {
            return startAgain(mark, unit, after) ?? (doesItInstead(unit, start, after) ? without(from: unit, mark, after) : nil)
        }
        // "Turn it off, wait, turn it on" are three orders. "Meet at 3, wait, at 4" is a slip.
        if mark.text == "wait", isOrder(unit, after), !(isPlace(after) && isFragment(after)) { return nil }
        if isWeak, !saysNo || has(Self.weak, mark.text) {
            // "Go to the settings. Go back. Go to the profile." and "if it fails, start over" are for the reader.
            if isOrder(unit, nil), words[unit].text != "buy", words[unit].text != "call" { return nil }
            if Self.conditions.contains(words[unit].text) { return nil }
            return startAgain(mark, unit, after, onlyWhole: true)
        }
        // "The first test fails. Ignore that. The second one matters." is said to the reader.
        if ends(start), core == mark.text, has(Self.plainOrder, core) { return isFragment(after) ? nil : startAgain(mark, unit, after) }
        if let text = slip(mark, unit, after) { return text }
        guard mark.isStrong, !isWeak, isOnePart(unit, start), takesWholeUnit(mark, core, unit, after) else { return nil }
        return without(from: unit, mark, after)
    }

    /// Whether this part tells the reader to do something. A verb we don't know shows when it is said again.
    private func isOrder(_ unit: Int, _ after: Int?) -> Bool {
        guard let first = words[unit...].firstIndex(where: { !DictationCleanup.openers.contains($0.text) }) else { return false }
        return Self.orders.contains(words[first].text)
            || (after.map { words[$0].text == words[first].text && !isSmall($0) && words[$0].stem != "let" } ?? false)
    }

    private func has(_ pattern: String, _ text: String) -> Bool { !DictationPattern.ranges(pattern, in: text).isEmpty }

    /// Nothing, or only "ok", follows.
    private func isOver(_ after: Int, since end: Int) -> Bool {
        after == words.count || (words.count - after <= 3 && !ends(end)
            && words[after...].allSatisfy { Self.sounds.contains($0.text) || ["ok", "okay", "alright", "so", "well"].contains($0.text) })
    }

    // MARK: Whole parts

    /// "Hi Sam," at the very start: how many words it has.
    private var greeting: Int {
        guard let first = words.first, DictationCleanup.greetings.contains(first.text) else { return 0 }
        let end = clause(0).upperBound
        if end <= 4 { return end }
        return words[1].isCapital && words[1].stem != "i" ? 2 : 0
    }

    /// Without the words from `start` up to the mark. A greeting stays, and so does the "second," of a list.
    private func without(from start: Int, _ mark: Mark, _ after: Int) -> String? {
        var cut = start
        if start == 0, greeting < mark.range.lowerBound, !DictationCleanup.greetings.contains(words[after].text) { cut = greeting }
        if cut + 1 < mark.range.lowerBound, pauses(cut + 1), isListNumber(cut) { cut += 1 }
        return joined(cut, after)
    }
    private func isListNumber(_ index: Int) -> Bool {
        has("^" + DictationCleanup.listNumbers + "$", words[index].text + ",")
    }

    /// Nothing follows, so the part before the mark goes, or all of it.
    private func withoutEnd(_ mark: Mark, isAll: Bool) -> String? {
        let start = mark.range.lowerBound
        let takesAll = isAll || has(DictationCleanup.takesAll, mark.text) || (ends(start) && mark.text.contains("forget"))
        let letters = (written as String).filter { $0.isLetter || $0.isNumber }.count
        guard mark.isStrong || isAll, !["actually", "you know what"].contains(mark.text), takesAll || (ends(start) && letters < 60)
        else { return nil }
        if !isAll, core(mark) == mark.text, has(Self.plainOrder, mark.text), !takesAll { return nil }
        let unit = isAll ? 0 : unit(before: start)
        guard isAll || isOnePart(unit, start) else { return nil }
        // "If it is too much work, never mind" and "It's fine, never mind" are whole messages.
        if !ends(start), Self.conditions.contains(words[unit].text) { return nil }
        if core(mark) == "never mind", ["it's", "that's", "thanks", "thank", "sorry", "no", "okay", "ok"].contains(words[unit].text) { return nil }
        guard unit > max(greeting, 0) else { return "" }
        var head = written.substring(to: words[unit].start).trimmingCharacters(in: .whitespacesAndNewlines)
        if head.hasSuffix(",") {
            head = head.dropLast() + String((gaps.last ?? "").first { ".!?".contains($0) }.map(String.init) ?? "")
        }
        return head
    }

    /// Whether all that was said in this part goes, and not only a slip in it.
    private func takesWholeUnit(_ mark: Mark, _ core: String, _ unit: Int, _ after: Int) -> Bool {
        let start = mark.range.lowerBound
        if isFragment(after) || sentence(after).count < 2 { return false }
        if !ends(start), Self.conditions.contains(words[unit].text) { return false }
        if core == mark.text, has(Self.plainOrder, core) { return false }
        // Only something asked for can be no longer needed.
        if has(Self.mild, mark.text), !gaps[start].contains("?"), !isAsked(unit) { return false }
        let isLiteral = has(Self.literal, core)
        if isLiteral {
            let isPlain = core == mark.text
            if isPlain, !ends(start) || Self.orders.contains(words[unit].text) { return false }
            if ["and", "then", "but", "or", "so", "und", "dann", "y", "et", "puis"].contains(words[after].text) { return false }
        }
        // "No, sorry" and "no, actually" also answer.
        let mildly = Set(words[mark.range].map(\.text)).subtracting(["no", "actually", "sorry", "oh", "well", "um", "uh"]).isEmpty
        if mildly {
            if mark.text.contains("sorry") { return false }
            if gaps[start].contains("?"), !isRequest(unit) || refersBack(after) { return false }
        }
        if mildly || mark.text.contains("wait"), refersBack(after) { return false }
        if isElliptic(after) { return false }
        let line = written.replacingOccurrences(of: "’", with: "'") as NSString
        let asksForList = { (range: NSRange) in !DictationPattern.ranges(DictationCleanup.listRequest, in: line.substring(with: range)).isEmpty }
        return !asksForList(NSRange(location: words[unit].start, length: words[start - 1].end - words[unit].start))
            || asksForList(NSRange(location: words[after].start, length: line.length - words[after].start))
    }

    /// "Ask Sam to review it", "can you call me".
    private func isAsked(_ unit: Int) -> Bool {
        isRequest(unit) || isOrder(unit, nil)
            || words[unit...].first { !DictationCleanup.openers.contains($0.text) }.map { DictationCleanup.askingWords.contains($0.text) } == true
    }

    /// "It's not": about what was said before, so that must stay.
    private func refersBack(_ after: Int) -> Bool {
        ["it", "he", "she", "they", "that", "not"].contains(words[after].stem)
            || (["make", "do"].contains(words[after].text) && after + 1 < words.count && ["it", "that"].contains(words[after + 1].text))
    }
    /// "I don't."
    private func isElliptic(_ after: Int) -> Bool {
        let clause = clause(after)
        guard clause.count <= 3, let last = clause.last.map({ words[$0].text }) else { return false }
        return last.hasSuffix("n't") || ["not", "is", "am", "are", "was", "do", "did", "can", "will"].contains(last)
    }

    private func isRequest(_ unit: Int) -> Bool {
        let start = words[unit...].drop { DictationCleanup.openers.contains($0.text) || DictationCleanup.greetings.contains($0.text) }
        let ask = start.first { ["can", "could", "would", "will"].contains($0.text) } == nil ? nil
            : words[unit...].indices.first { ["can", "could", "would", "will"].contains(words[$0].text) }
        guard let ask, ask + 1 < words.count, ask - unit <= 4 else { return false }
        return words[ask + 1].text == "you"
    }

    /// "Could you ask Tom? Actually, I'll ask him myself."
    private func doesItInstead(_ unit: Int, _ start: Int, _ after: Int) -> Bool {
        let opening = words[after...].prefix(3).map(\.text).joined(separator: " ")
        let first = words[unit..<start].first { !DictationCleanup.openers.contains($0.text) }?.text ?? ""
        let isOrder = !["is", "are", "was", "do", "does", "did", "can", "could", "would", "will", "let", "what", "who", "where", "when", "why", "how", "which"]
            .contains(first) && (DictationCleanup.askingWords.contains(first) || Self.orders.contains(first))
        guard isRequest(unit) || isOrder else { return false }
        let said = Set(words[unit..<start].map(\.text).filter { $0.count > 3 })
        let refers = words[sentence(after)].contains {
            ["it", "that", "him", "her", "them", "myself", "already"].contains($0.text) || said.contains($0.text)
        }
        if has(#"^(?:i'll|we'll|(?:i|we) will|let's|let us|just|(?:i|we|i've|we've) already)\b"#, opening) { return refers }
        return isRequest(unit) && refers && has(#"^(?:i|we) don't (?:need|want)\b"#, opening)
    }

    // MARK: Slips

    private func slip(_ mark: Mark, _ unit: Int, _ after: Int) -> String? {
        // "Fiction, no Internet" and "sorry for the delay" need a pause, or a number or day behind them.
        let alone = ["no", "nein", "non", "sorry", "wait", "actually", "rather"]
        let isBare = mark.range.count == 1 && alone.contains(mark.text) && !pauses(mark.range.upperBound)
        if isBare, mark.text == "wait" { return nil }
        if !isBare || mark.text == "actually" || mark.text == "rather", let text = startAgain(mark, unit, after) { return text }
        let (from, isSwap) = withoutLeadIn(after, unit, mark.range.lowerBound)
        guard from < words.count else { return nil }
        if !isBare || mark.text == "actually" || mark.text == "rather", let text = samePlace(mark, unit, from) { return text }
        if let text = sameKind(mark, unit, from, namesToo: !isBare || mark.text == "actually" || mark.text == "rather") { return text }
        if isSwap { return nil }
        return oneWord(mark, unit, after, from)
    }

    /// 1. The speaker begins again: the first words after the mark stand before it too.
    private func startAgain(_ mark: Mark, _ unit: Int, _ after: Int, onlyWhole: Bool = false) -> String? {
        let start = mark.range.lowerBound
        let isFresh = ends(start)
        // "Can you ask if it is done? Never mind, it is here." is no new version of the question.
        if gaps[start].contains("?"), !gaps[sentence(after).upperBound].contains("?"), !isFragment(after) { return nil }
        let isSoft = ["actually", "sorry", "rather", "i mean", "enfin"].contains(mark.text)
            && !(mark.isStrong && ends(start)) && !isFragment(after)
        if startsPhrase(after), isFragment(after), let text = samePlace(mark, unit, after) { return text }
        let most = min(4, sentence(after).count)
        var found: Int?
        for length in stride(from: most, through: isSoft || onlyWhole ? 3 : 2, by: -1) where found == nil {
            let again = words[after..<(after + length)].map(\.text)
            guard start - unit >= length else { continue }
            // "She is" or "das ist" alone says too little: "She is in Paris, no, she is not coming back".
            if length == 2, !mark.isStrong, !isFragment(after), (after..<(after + 2)).allSatisfy(isSmall) { continue }
            found = (unit...(start - length)).last { words[$0..<($0 + length)].map(\.text) == again }
            // "We take the train, or rather the train takes us": nothing was said another way.
            if let cut = found, cut > unit, cut + length == start, after + length < words.count {
                // Nor by "move the file to the folder, no, the folder to the file".
                let goesOn = words[(after + length)..<max(after + length, clause(after).upperBound)].map(\.text)
                if !isPlace(after + length) || words[unit..<cut].indices.contains(where: { !isSmall($0) && goesOn.contains(words[$0].text) }) { return nil }
            }
        }
        // "Call Sam, no, call Priya", and "turn left at the light, no, turn right at the light".
        let part = clause(after)
        let endsAlike = part.count > 4 && zip(words[..<start].suffix(2), words[part].suffix(2)).allSatisfy { $0.text == $1.text }
        if found == nil, !isSoft, !onlyWhole, (2...4).contains(part.count) || endsAlike, start - part.count >= unit,
           words[start - part.count].text == words[after].text, !isSmall(after) {
            found = start - part.count
        }
        guard let cut = found, start - cut <= Self.longestPart, !holdsNo(unit..<cut) else { return nil }
        let isFromStart = words[unit..<cut].allSatisfy { DictationCleanup.openers.contains($0.text) }
        if onlyWhole, !isFromStart { return nil }
        // "Tell Sam the report is late. Never mind, the report is here."
        if isFresh, !isFromStart, mark.text.contains("never mind"), !isFragment(after) { return nil }
        if let text = replacing(cut..<start, with: part, mark), isFragment(after), part.count <= 4 { return text }
        return joined(cut, after, asks: gaps[start].contains("?"))
    }

    /// "To the team, no wait, just to Sam". Not "to Sam and to Tom, no wait, just to Tom": there "just" says it all.
    private func isJust(_ index: Int, _ unit: Int, _ start: Int) -> Bool {
        words[index].text == "just" && isPlace(index + 1) && words[unit..<start].count { $0.text == words[index + 1].text } == 1
    }

    /// "Make it 5" and "it's at 4": where the new words begin.
    private func withoutLeadIn(_ after: Int, _ unit: Int, _ start: Int) -> (from: Int, isSwap: Bool) {
        var from = after
        if from + 1 < words.count, !pauses(from + 1) || words[from].text == "actually",
           ["rather", "actually", "well", "okay", "ok", "maybe", "better", "mejor", "plutôt", "lieber", "besser", "meglio", "melhor", "liever"]
            .contains(words[from].text) || isJust(from, unit, start) {
            from += 1
        }
        let clause = clause(from)
        var next = from
        if ["it's", "its", "that's"].contains(words[from].text) {
            next += 1
        } else if ["make", "do", "give", "write", "say"].contains(words[from].text) {
            next += 1
            if next < clause.upperBound, ["it", "that", "them"].contains(words[next].text) { next += 1 }
        }
        guard next > from, next < clause.upperBound else { return (from, false) }
        let isPlace = startsPhrase(next)
        let hasItem = item(next, clause.upperBound) != nil || (isPlace && item(next + 1, clause.upperBound) != nil)
        if hasItem || (isPlace && words[from].text.hasSuffix("s")) { return (next, hasItem) }
        // "The report is late, no wait, it's done": handled as one word, which needs an "is" before it.
        return (from, false)
    }

    private var isEnglish: Bool { language == nil || language == "en" }
    private static let articles: [String: Set<String>] = [
        "en": DictationRules.words("the a an my your his her its our their"),
        "de": DictationRules.words("der die das den dem ein eine einen einem einer mein meine meinen"),
        "es": DictationRules.words("el la los las un una mi su"), "fr": DictationRules.words("le la les un une des du mon ma mes"),
        "it": DictationRules.words("il lo la gli le un una"), "pt": DictationRules.words("o os as um uma meu minha"),
        "nl": DictationRules.words("de het een mijn"), "ro": DictationRules.words("un o"),
    ]
    private static let places: [String: Set<String>] = [
        "en": DictationRules.words("to for at on in by with about from into until till before after around near under over"),
        "de": DictationRules.words("zu zum zur an am um im in auf mit von für nach bei bis aus"),
        "es": DictationRules.words("a al en con por para"), "fr": DictationRules.words("à au aux en avec pour par chez"),
        "it": DictationRules.words("a al alla in con per su"), "pt": DictationRules.words("em no na com para ao às"),
        "nl": DictationRules.words("op aan met voor naar bij om"), "ro": DictationRules.words("cu pentru din pe la"),
    ]
    private func isArticle(_ index: Int) -> Bool {
        guard Self.articles[language ?? "en"]?.contains(words[index].text) == true else { return false }
        // "Le ho trovate" and "les ai vus": them, and not "the".
        return isEnglish || index + 1 >= words.count || !Self.helpers.contains(words[index + 1].text)
    }
    private static let helpers = DictationRules.words("ho hai ha abbiamo avete hanno he has hemos han ai as a avons avez ont est è")
    private func isPlace(_ index: Int) -> Bool { Self.places[language ?? "en"]?.contains(words[index].text) == true }
    /// "To Priya" and "the blue one" need what was said before them.
    private func startsPhrase(_ index: Int) -> Bool { isPlace(index) || isArticle(index) }
    private static let little = DictationRules.words("""
        i you we he she it they there no not ich du wir er sie es ihr habe haben hast sind bin bist nicht yo tú él ella je tu il elle nous vous on ne
        """)
    /// A word that nearly every sentence has.
    private func isSmall(_ index: Int) -> Bool {
        startsPhrase(index) || isVerb(index) || Self.little.contains(words[index].text) || Self.links.contains(words[index].text)
    }
    private static let links = DictationRules.words("""
        and or but because when if so that which who saying where while und oder aber weil dass y o pero porque que et ou mais parce e ma en of maar
        """)
    /// "To the office", "on Monday": where each such part begins.
    private func parts(_ range: Range<Int>) -> [Range<Int>] {
        let starts = range.filter { index in
            index == range.lowerBound || (isPlace(index) && !isPlace(index - 1))
                || (Self.links.contains(words[index].text) && !["of", "o", "e", "en", "y", "et"].contains(words[index].text))
                || (item(index, range.upperBound)?.kind == .day && !isPlace(index - 1) && !isArticle(index - 1))
        }
        return zip(starts, starts.dropFirst() + [range.upperBound]).map { $0..<$1 }
    }
    /// "On Friday", "to Sam", "at 3 pm".
    private func isPlaceAndItem(_ part: Range<Int>) -> Bool {
        if let item = item(part.lowerBound, part.upperBound), item.kind == .day { return item.range.upperBound == part.upperBound }
        guard isPlace(part.lowerBound), let item = item(part.lowerBound + 1, part.upperBound) else { return false }
        return withUnit(item.range, part.upperBound).upperBound == part.upperBound
    }

    /// Phrases that begin like a place and are none.
    private static let stock = [
        "to be", "to tell", "at least", "at all", "at first", "at last", "for example", "for sure", "for now", "for once", "for real",
        "in fact", "in general", "in the end", "in case", "of course", "by the", "to me", "on the other", "on the one", "with respect",
        "in other", "to put", "on top",
    ]
    private static let subjects = DictationRules.words("i we he she they there")

    /// 2. The new words begin with the same small word as some before them: "to Sam, no, to Priya".
    private func samePlace(_ mark: Mark, _ unit: Int, _ from: Int) -> String? {
        let start = mark.range.lowerBound, first = words[from].text
        guard isPlace(from) || isArticle(from), let cut = (unit..<start).last(where: { words[$0].text == first }) else { return nil }
        let new = clause(from), old = cut..<start
        let opening = words[new].prefix(2).map(\.text).joined(separator: " ")
        guard new.count > 1, old.count > 1, !Self.stock.contains(opening) else { return nil }
        // "On Tuesday I will fly" takes the place only of a whole part.
        if let subject = new.dropFirst().first(where: { Self.subjects.contains(words[$0].stem) }),
           !Self.links.contains(words[subject - 1].text), words[unit..<cut].contains(where: { !DictationCleanup.openers.contains($0.text) }) {
            return nil
        }
        // Nor does "at 6 the bus comes".
        let own = new.dropFirst(2).prefix { !Self.links.contains(words[$0].text) }
        if isPlace(from), own.contains(where: isVerb), words[unit..<cut].contains(where: { !DictationCleanup.openers.contains($0.text) }) {
            return nil
        }
        // "Go to the party" and "to be honest": a thing and a deed.
        if first == "to" {
            let isThing = { (index: Int) in
                isArticle(index) || words[index].isCapital || item(index, words.count) != nil
            }
            if isThing(cut + 1) != isThing(from + 1) { return nil }
        }
        if !isPlace(from) {
            // "The door was open" is a sentence, and "the blue one" needs another "one".
            if new.count > 5 || new.contains(where: { isVerb($0) }) || new.count > old.count + 1 { return nil }
            if words[new.upperBound - 1].text == "one", words[start - 1].text != "one",
               (unit..<start).filter({ words[$0].text == first }).count > 1 || old.count > 3 {
                return nil
            }
        }
        let oldParts = parts(old), newParts = parts(new)
        if newParts.count < oldParts.count {
            let rest = oldParts[newParts.count...]
            if rest.allSatisfy(isPlaceAndItem), zip(oldParts, newParts).allSatisfy({ words[$0.lowerBound].text == words[$1.lowerBound].text }) {
                return replacing(cut..<rest[newParts.count].lowerBound, with: new, mark)
            }
            if !isPlace(from) { return nil }
        }
        guard old.count <= 6, old.count <= new.count + 2 else { return nil }
        // "The red team won, no wait, the blue team": what the first words did may still hold.
        if old.count > new.count, words[unit..<cut].allSatisfy({ DictationCleanup.openers.contains($0.text) }) { return nil }
        return replacing(old, with: new, mark)
    }

    private static let verbs = DictationRules.words("""
        is are was were am be has have had do does did will would can could should must may might need needs want wants goes go went come
        comes came got get gets says said works work looks look seems ist sind war hat haben wird kann muss soll will geht kommt es son está
        están fue era hay tiene va est sont était a ont sera è sono ha
        """)
    private func isVerb(_ index: Int) -> Bool {
        let word = words[index].text
        if isEnglish, ["es", "a", "will", "son", "era", "hat", "war", "ha", "sera", "sono"].contains(word), word != "will" { return false }
        return Self.verbs.contains(word) || word.contains("'") && !word.hasSuffix("'s")
            || ["it's", "that's", "there's", "he's", "she's", "what's"].contains(word)
    }

    /// Words that need what was said before them, such as "to Priya", "four" or "the blue one".
    private func isFragment(_ after: Int) -> Bool {
        let sentence = sentence(after)
        if sentence.count == 1 { return true }
        guard var first = sentence.first(where: { !DictationCleanup.openers.contains(words[$0].text) }) else { return true }
        // "Just to Sam."
        if ["just", "only"].contains(words[first].text), first + 1 < sentence.upperBound, startsPhrase(first + 1) { first += 1 }
        if ["because", "that", "which", "who", "and", "or", "than", "weil", "dass", "und", "que", "porque", "parce", "y", "et"].contains(words[first].text) { return true }
        let hasSubject = sentence.dropFirst().contains { Self.subjects.contains(words[$0].stem) && !Self.links.contains(words[$0 - 1].text) }
        if isPlace(first) { return !hasSubject }
        if isArticle(first) || item(first, sentence.upperBound)?.kind == .number { return !hasSubject && !sentence.contains(where: isVerb) }
        if item(first, sentence.upperBound)?.kind == .name { return sentence.count <= 2 }
        return false
    }

    // MARK: Words of one kind

    private static let days = DictationRules.words("""
        monday tuesday wednesday thursday friday saturday sunday today tomorrow tonight yesterday
        montag dienstag mittwoch donnerstag freitag samstag sonnabend sonntag heute morgen übermorgen gestern
        lunes martes miércoles jueves viernes sábado domingo hoy mañana ayer
        lundi mardi mercredi jeudi vendredi samedi dimanche aujourd'hui demain après-demain hier
        lunedì martedì mercoledì giovedì venerdì sabato domenica oggi domani dopodomani ieri
        segunda-feira terça-feira quarta-feira quinta-feira sexta-feira hoje amanhã ontem
        maandag dinsdag woensdag donderdag vrijdag zaterdag zondag vandaag overmorgen gisteren
        luni marți miercuri joi vineri sâmbătă duminică azi mâine poimâine ieri
        """)
    private static let months = DictationRules.words("""
        january february march april may june july august september october november december
        januar februar märz mai juni juli oktober dezember enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre
        diciembre janvier février mars avril juin juillet août septembre octobre novembre décembre
        """)
    private static let numbers: [String: Set<String>] = [
        "en": Set(DictationCleanup.numberWords).union(DictationRules.words("""
            thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand
            million noon midnight
            """)),
        "de": DictationRules.words("zwei drei vier fünf sechs sieben acht neun zehn elf zwölf fünfzehn zwanzig dreißig vierzig fünfzig hundert tausend"),
        "es": DictationRules.words("dos tres cuatro cinco seis siete ocho nueve diez once doce quince veinte treinta cuarenta cincuenta cien mil"),
        "fr": DictationRules.words("deux trois quatre cinq six sept huit neuf dix onze douze quinze vingt trente quarante cinquante cent mille midi minuit"),
        "it": DictationRules.words("due tre quattro cinque sei sette otto nove dieci undici dodici venti trenta"),
        "pt": DictationRules.words("dois duas três quatro cinco seis sete oito nove dez onze doze vinte trinta"),
        "nl": DictationRules.words("twee drie vier vijf zes zeven acht negen tien elf twaalf twintig dertig"),
        "ro": DictationRules.words("doi două trei patru cinci șase șapte opt nouă zece"),
    ]
    private static let units = DictationRules.words("am pm a.m p.m o'clock uhr heures horas percent prozent")

    private func isNumber(_ index: Int) -> Bool {
        let word = words[index].text
        if has(#"^[#$€£]?\d[\d.,:/-]*(?:am|pm|%|€|°|k|h)?$"#, word) { return true }
        let numbers = Self.numbers[language ?? "en"] ?? []
        let halves = word.split(separator: "-").map(String.init)
        return !halves.isEmpty && halves.allSatisfy(numbers.contains)
    }

    /// The day, number or name that begins at this word.
    private func item(_ index: Int, _ limit: Int) -> (kind: Kind, range: Range<Int>)? {
        guard index < limit, index < words.count else { return nil }
        let word = words[index].text
        if word == "pasado", index + 1 < limit, words[index + 1].text == "mañana" { return (.day, index..<(index + 2)) }
        if Self.days.contains(word) { return (.day, index..<(index + 1)) }
        if Self.months.contains(word), words[index].isCapital || !["may", "march", "august", "mars"].contains(word) { return (.month, index..<(index + 1)) }
        if DictationCleanup.orderWords.contains(word), index > 0, words[index - 1].text == "the" || pauses(index) { return (.order, index..<(index + 1)) }
        var end = index
        while end < limit, isNumber(end), end == index || !pauses(end) { end += 1 }
        if end > index { return (.number, index..<end) }
        // German writes every noun with a capital, so there a capital marks no name. Nor does it where a sentence begins.
        guard language != "de" else { return nil }
        while end < limit, isName(end), end == index || !pauses(end) { end += 1 }
        return end > index ? (.name, index..<end) : nil
    }
    private func isName(_ index: Int) -> Bool {
        let word = words[index]
        return word.isCapital && word.text.count > 1 && !ends(index) && word.stem != "i" && !Self.days.contains(word.text)
            && !Self.months.contains(word.text) && !isNumber(index) && !DictationCleanup.greetings.contains(word.text)
            && !isYes(index) && !["no", "ok", "okay"].contains(word.text)
    }
    /// "3 pm" is one time.
    private func withUnit(_ item: Range<Int>, _ limit: Int) -> Range<Int> {
        item.upperBound < limit && Self.units.contains(words[item.upperBound].text) ? item.lowerBound..<(item.upperBound + 1) : item
    }
    /// "The red one" and "no one" are no number.
    private func counts(_ index: Int) -> Bool {
        guard words[index].text == "one" else { return true }
        guard index > 0 else { return true }
        if ["the", "that", "this", "which", "any", "no", "some", "every", "each", "another"].contains(words[index - 1].text) { return false }
        return isPlace(index - 1) || (index + 1 < words.count && !pauses(index + 1)) || Self.orders.contains(words[index - 1].text)
    }

    /// 3. A day, month, number or name in the place of the last one of its kind.
    private func sameKind(_ mark: Mark, _ unit: Int, _ from: Int, namesToo: Bool) -> String? {
        let start = mark.range.lowerBound, clause = clause(from)
        // "On Friday" may take the place of "tomorrow".
        let hasPlace = isPlace(from) || ["el", "le"].contains(words[from].text)
        var found = item(from, clause.upperBound)
        if found == nil, hasPlace, let day = item(from + 1, clause.upperBound), day.kind == .day {
            found = (.day, from..<day.range.upperBound)
        }
        guard let new = found, new.kind != .name || namesToo else { return nil }
        // "We won 3 to 2, no, 4 to 2": the same words with other numbers.
        if new.kind == .number, clause.count > 1, start - clause.count >= unit {
            let old = (start - clause.count)..<start
            if zip(old, clause).allSatisfy({ words[$0].text == words[$1].text || (isNumber($0) && isNumber($1)) }) {
                return replacing(old, with: clause, mark)
            }
        }
        // "Set the size to 5, no 6 allowed."
        if new.kind == .number, mark.text == "no", !pauses(from), withUnit(new.range, clause.upperBound).upperBound < clause.upperBound { return nil }
        var olds: [Range<Int>] = []
        var index = unit
        while index < start {
            if let item = item(index, start) {
                if item.kind == new.kind, counts(index), !(words[index].text == "mañana" && index > 0 && words[index - 1].text == "la"),
                   !(words[index].text == "morgen" && words[index].isCapital) {
                    olds.append(item.range)
                }
                index = item.range.upperBound
            } else {
                index += 1
            }
        }
        // "Monday, Tuesday, no Wednesday, and Friday" is a list, and Wednesday is not in it.
        if mark.text == "no", !pauses(from) {
            let next = clause.upperBound
            let goesOn = next + 1 < words.count && !ends(next) && ["and", "or", "y", "o"].contains(words[next].text)
                && item(next + 1, words.count)?.kind == new.kind
            if goesOn || (olds.count > 1 && olds[olds.count - 2].upperBound == olds[olds.count - 1].lowerBound) { return nil }
        }
        // Two of them, and the last one not right before the mark: no telling which one is meant.
        guard var old = olds.last, olds.count == 1 || withUnit(old, start).upperBound == start else { return nil }
        // Said of a person spoken to: "I can't come with Priya, sorry, Sam".
        if new.kind == .name, mark.text == "sorry", old.upperBound != start { return nil }
        if new.kind == .day, old.lowerBound > unit, isPlace(old.lowerBound - 1), new.range.count > 1 || Self.isToday(words[from].text) {
            old = (old.lowerBound - 1)..<old.upperBound
        }
        let rest = new.range.upperBound..<clause.upperBound, tail = old.upperBound..<start
        if rest.isEmpty { return replacing(old, with: new.range, mark) }
        // "4 pm" for "3 am", and "5 dollars" for "4 dollars today".
        let (newUnit, oldUnit) = (withUnit(new.range, clause.upperBound), withUnit(old, start))
        if newUnit.upperBound == clause.upperBound, newUnit != new.range, oldUnit != old || tail.isEmpty {
            return replacing(oldUnit, with: newUnit, mark)
        }
        if words[tail].prefix(rest.count).map(\.text) == words[rest].map(\.text) {
            return replacing(old.lowerBound..<(old.upperBound + rest.count), with: clause, mark)
        }
        // "Wednesday after lunch", but not "Wednesday works better".
        let second = words[rest.lowerBound].text
        let goesOn = isPlace(rest.lowerBound) || Self.links.contains(second) || item(rest.lowerBound, rest.upperBound) != nil
            || ["morning", "afternoon", "evening", "night", "früh", "abend"].contains(second)
        let isShort = new.kind == .number && !rest.contains(where: isVerb)
            && (rest.count == 1 || (rest.count > 1 && (isPlace(rest.lowerBound + 1) || Self.links.contains(words[rest.lowerBound + 1].text))))
        guard goesOn || isShort, tail.count < 4 else { return nil }
        let heads = Set(parts(rest).map { words[$0.lowerBound].text })
        // "June 4" for "May 3".
        let areNumbers = rest.count == tail.count && isNumber(rest.lowerBound) && tail.first.map(isNumber) == true
        guard tail.isEmpty || areNumbers || (isShort && !tail.contains(where: isPlace))
                || parts(tail).allSatisfy({ heads.contains(words[$0.lowerBound].text) })
        else { return nil }
        return replacing(old.lowerBound..<start, with: clause, mark)
    }
    private static func isToday(_ word: String) -> Bool {
        ["today", "tomorrow", "tonight", "yesterday", "heute", "morgen", "übermorgen", "gestern", "hoy", "mañana", "pasado"].contains(word)
    }

    /// 4. "Let's have pizza. No wait, pasta."
    private static let oneWordMarks = #"no,? wait|wait,? no|actually no|no actually|hold on|hang on|i mean|or rather|scratch that|oh no|besser gesagt|"#
        + #"ich mein|mejor dicho|ou plutôt|nein warte"#
    private static let asides = DictationRules.words("""
        whatever obviously seriously really honestly sure maybe yeah yes no well right okay ok hello hey come look wow bye thanks thank please sir
        guys everyone man mate again anyway instead love dear now later stop wait go never always probably definitely basically literally like
        """)
    private static let persons = DictationRules.words("it him her them me us you this that these those")

    private func oneWord(_ mark: Mark, _ unit: Int, _ after: Int, _ from: Int) -> String? {
        let start = mark.range.lowerBound
        // "Je veux dire merci" may be all it says, and needs a pause for a correction.
        let isSaying = ["je veux dire", "je voulais dire", "quiero decir"].contains(mark.text) && pauses(after)
        guard has(Self.oneWordMarks, mark.text) || isSaying, !pauses(from) || from == after else { return nil }
        var new = clause(from), start0 = unit
        let last = words[start - 1]
        // "It's done" in the place of "is late".
        if ["it's", "its", "that's"].contains(words[after].text) {
            guard start - unit > 2, ["is", "are", "was", "it's", "that's"].contains(words[start - 2].text) else { return nil }
            if from == after, new.count == 2 { new = (from + 1)..<new.upperBound }
        }
        guard new.count == 1, new.upperBound == words.count || ends(new.upperBound) || startsClause(new.upperBound) else { return nil }
        // The words that ask for a list don't count.
        if let colon = (unit + 1..<start).last(where: { gaps[$0].contains(":") }) { start0 = colon }
        guard (2...5).contains(start - start0) || (start0 != unit && start - start0 == 1) else { return nil }
        let word = words[new.lowerBound]
        let isTurn = ["left", "right"].contains(word.text) && ["left", "right"].contains(last.text)
        if item(new.lowerBound, new.upperBound) != nil || (Self.asides.contains(word.text) && !isTurn) || word.text.hasSuffix("ly") { return nil }
        if startsPhrase(start - 1) || isVerb(start - 1) || word.text.contains("'") { return nil }
        if Self.persons.contains(word.text) != Self.persons.contains(last.text) { return nil }
        if item(start - 1, start) != nil { return isName(start - 1) && word.isCapital ? replacing((start - 1)..<start, with: new, mark) : nil }
        return replacing((start - 1)..<start, with: new, mark)
    }

    // MARK: The new text

    private func startsClause(_ index: Int) -> Bool {
        index < words.count && (Self.unitStarters.contains(words[index].stem) || Self.leadIns.contains(words[index].text)
            || ["and", "but", "or", "so", "because", "then", "which", "who", "please", "und", "aber", "oder", "dann", "y", "pero", "et", "mais", "e", "ma", "en", "maar"]
                .contains(words[index].text))
    }

    /// `old` before the mark becomes `new` after it. What stands between them stays, and the mark goes.
    private func replacing(_ old: Range<Int>, with new: Range<Int>, _ mark: Mark) -> String? {
        let start = mark.range.lowerBound
        if holdsNo(unit(before: start)..<old.lowerBound) || holdsNo(old.upperBound..<max(old.upperBound, start)) { return nil }
        var piece = written.substring(with: NSRange(location: words[new.lowerBound].start, length: words[new.upperBound - 1].end - words[new.lowerBound].start))
        if ends(old.lowerBound), words[old.lowerBound].isCapital {
            piece = DictationRules.capitalized(piece)
        } else if ends(new.lowerBound), !isName(old.lowerBound), !["i"].contains(words[new.lowerBound].stem),
                  !Self.days.contains(words[new.lowerBound].text), !Self.months.contains(words[new.lowerBound].text) {
            // A capital that only began a sentence.
            piece = lowered(piece)
        }
        let between = old.upperBound < start
            ? written.substring(with: NSRange(location: words[old.upperBound - 1].end, length: words[start - 1].end - words[old.upperBound - 1].end)) : ""
        var tail = written.substring(from: words[new.upperBound - 1].end)
        // "Tell Sam, or rather Priya, that": the second comma closed what is gone.
        if tail.hasPrefix(","), gaps[start].contains(",") || !pauses(start), new.count < 5, !startsClause(new.upperBound) { tail.removeFirst() }
        if gaps[start].contains("?") { tail = asking(tail, from: new.upperBound, offset: words[new.upperBound - 1].end) }
        return written.substring(to: words[old.lowerBound].start) + piece + between + tail
    }

    /// The text up to word `cut`, and from word `next` on.
    private func joined(_ cut: Int, _ next: Int, asks: Bool = false) -> String {
        var from = words[next].start
        while from > 0, "\"“„«([".contains(written.substring(with: NSRange(location: from - 1, length: 1))) { from -= 1 }
        var head = written.substring(to: words[cut].start), tail = written.substring(from: from)
        if asks { tail = asking(tail, from: next + 1, offset: from) }
        let isSmall = DictationCleanup.askingWords.contains(words[next].text) || startsPhrase(next)
            || ["you", "he", "she", "it", "they", "it's", "there", "just"].contains(words[next].stem)
        if ends(cut) {
            if words[cut].isCapital { tail = DictationRules.capitalized(tail) }
        } else if cut > 0, gaps[cut].contains(","), ends(next), cut != greeting, words[next].isCapital, !isListNumber(cut - 1) {
            // The part before ended with a comma only because more was to come.
            head = head.trimmingCharacters(in: .whitespaces).dropLast() + ". "
        } else if ends(next), isSmall {
            tail = lowered(tail)
        }
        return head + tail
    }

    private func lowered(_ text: String) -> String {
        guard text.dropFirst().prefix(while: \.isLetter).allSatisfy(\.isLowercase) else { return text }
        return text.prefix(1).lowercased() + text.dropFirst()
    }

    /// The question stays one: the first sentence of `tail`, whose words from `from` on lie `offset` further, ends with "?".
    private func asking(_ tail: String, from: Int, offset: Int) -> String {
        var end = from
        while end < words.count, !ends(end) { end += 1 }
        let line = tail as NSString
        let place = max(0, words[end - 1].end - offset)
        let gap = line.substring(from: place)
        if let sign = gap.first(where: { !$0.isWhitespace }), ".!?…".contains(sign) {
            let range = (gap as NSString).range(of: String(sign))
            return line.replacingCharacters(in: NSRange(location: place + range.location, length: range.length), with: "?")
        }
        return line.replacingCharacters(in: NSRange(location: place, length: 0), with: "?")
    }

    // MARK: For the other rules

    private static let phrases = DictationRules.words("no very that had nous vous bye so really")

    private static let saidTwice: Set<String> = ["thank you", "i love you", "love you", "well done", "tell me", "look at that", "come on", "good night"]

    private static let clauseOpeners = conditions.union(DictationRules.words("""
        whatever whoever whichever wherever however who whom whose which what where how why as matter whether though here there all everything anything
        was wer wo wie wohin soweit sobald solange ob dass sofern
        ce qui que où comme comment lorsque puisque tout quoi
        lo quien donde como aunque mientras todo
        """))
    /// Words that may well end a clause.
    private static let clauseEnds = DictationRules.words("is my to of ich wir zu mit")

    /// Whether the same words stand twice in a row by mistake.
    func isRepeat(_ first: Range<Int>, _ second: Range<Int>, of stutters: Set<String>) -> Bool {
        let said = words[first].map(\.text), next = second.upperBound
        guard next < words.count, words[second].map(\.text) == said, !pauses(next), words[next].text != said[0],
              !ends(second.lowerBound), !gaps[second.lowerBound].contains(where: { ":;".contains($0) })
        else { return false }
        for index in [first, second].flatMap({ $0.dropFirst() }) where pauses(index) { return false }
        // Names and numbers may well be said twice.
        for index in first.lowerBound..<second.upperBound {
            if isNumber(index), words[index].text != "one" { return false }
            if words[index].isCapital, words[index].stem != "i", !(index == first.lowerBound && ends(index)) { return false }
        }
        if said.count > 1 {
            // "What I do I do for you" and "the company the company bought".
            if !pauses(second.lowerBound), !pauses(first.lowerBound) || isArticle(first.lowerBound) { return false }
            if Self.saidTwice.contains(said.joined(separator: " ")) { return false }
            // "Again and again and again", "over and over and".
            if ["and", "or", "by", "after"].contains(said[said.count - 1]), !pauses(second.lowerBound) { return false }
            if first.lowerBound > 0, words[first.lowerBound - 1].text == said[said.count - 1] { return false }
            // "If I can, I can bring it": the first one ends a clause, and the second begins the next.
            if pauses(second.lowerBound), !pauses(first.lowerBound) {
                let opening = (0..<first.lowerBound).last(where: pauses) ?? 0
                if words[opening..<first.lowerBound].contains(where: { Self.clauseOpeners.contains($0.stem) }) { return false }
            }
            return Set(said).count > 1 && !said.allSatisfy(Self.phrases.contains)
        }
        guard stutters.contains(said[0]) else { return false }
        guard first.lowerBound > 0, !pauses(first.lowerBound) else { return true }
        let before = words[first.lowerBound - 1].text
        // "What I like about it is, it is fast", "oh my, my phone", "ich komme mit, mit dem Auto".
        if pauses(second.lowerBound), Self.clauseEnds.contains(said[0]) { return false }
        switch said[0] {
        // "What it is is a mess", "if you like it it works", "you and I, I think".
        case "is": return !["it", "that", "this", "there", "he", "she", "what", "problem"].contains(before)
        case "it": return ["that", "and", "but", "if", "because", "when", "so", "think", "then"].contains(before)
        case "i", "we":
            return !["and", "or", "am", "are", "do", "did", "can", "will", "should", "than", "as", "was", "were", "have", "had"].contains(before)
        case "to": return !["go", "going", "went", "come", "listen", "talk", "used", "up"].contains(before)
        default: return true
        }
    }

    /// "À la ligne 5", "à la ligne de départ", "à la ligne rouge".
    func namesALine(_ index: Int) -> Bool {
        isNumber(index) || ["de", "du", "des", "rouge", "verte", "bleue", "jaune", "noire", "blanche", "suivante"].contains(words[index].text)
    }

    /// Whether "comma" is meant as the mark here, and not as the word.
    func isSaidAsMark(_ range: Range<Int>, _ naming: Set<String>, _ named: Set<String>) -> Bool {
        let start = range.lowerBound, end = range.upperBound
        let isFlag = words[start].text.hasPrefix("dash")
        if isFlag { return end < words.count && !pauses(end) }
        guard start > 0 else { return false }
        if !pauses(start), naming.contains(words[start - 1].text) { return false }
        if end < words.count, !pauses(end), named.contains(words[end].text) { return false }
        // "User underscore id" is one word.
        if words[start].text == "underscore" { return end < words.count && !pauses(end) && !pauses(start) }
        return true
    }

    /// "A brand new line": an article stands before, with only words between that describe the thing.
    func isDescribed(_ start: Int, _ determiners: Set<String>, _ describes: (String) -> Bool) -> Bool {
        var index = start
        while index > 0, start - index < 3, !pauses(index), describes(words[index - 1].text) { index -= 1 }
        guard index < start, index > 0, !pauses(index), determiners.contains(words[index - 1].text) else { return false }
        // German gives the word right before a noun an ending: "ist das richtig Fragezeichen" asks.
        if language == "de", !words[start].text.hasPrefix("neu"),
           !["e", "er", "es", "en", "em"].contains(where: words[start - 1].text.hasSuffix) { return false }
        // "Is that clear question mark" and "not that simple full stop" point at no thing.
        return !(Self.pointing.contains(words[index - 1].text) && index > 1 && !pauses(index - 1)
            && Self.beforePointing.contains(words[index - 2].text))
    }
    /// Determiners that also stand alone or say how much.
    private static let pointing = DictationRules.words("this that these those any no")
    private static let beforePointing = DictationRules.words("is isn't are aren't was wasn't were weren't be it it's not")

    private static let decimalWords = [
        "de": #"(?!und$)(?:null|eins?|zwei|zwo|zwan|drei|vier|fünf|sechs?|sieb(?:en)?|acht|neun|zehn|elf|zwölf|und|zig|ßig|ssig|hundert|tausend)+"#,
        "fr": #"(?!et$)(?:(?:zéro|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|"#
            + #"quarante|cinquante|soixante|septante|huitante|octante|nonante|cents?|mille|et)(?:-(?!$)|$))+"#,
    ]
    /// For the "Komma" or "virgule" inside one number: whether both sides are digits. Null for every other word.
    func isDecimalComma(_ index: Int) -> Bool? {
        let comma = ["de": "komma", "fr": "virgule"][language ?? ""]
        guard let comma, words[index].text == comma, let number = Self.decimalWords[language ?? ""],
              index > 0, index + 1 < words.count, !pauses(index), !pauses(index + 1) else { return nil }
        // "Eins Komma zwei Komma drei" is a list.
        if index > 1, words[index - 2].text == comma { return nil }
        if index + 2 < words.count, words[index + 2].text == comma { return nil }
        let (before, after) = (words[index - 1].text, words[index + 1].text)
        let isDigits = (has(#"^[$€£]?\d[\d.]*$"#, before), has(#"^\d+[%€°]?$"#, after))
        guard isDigits.0 || has("^\(number)$", before), isDigits.1 || has("^\(number)$", after) else { return nil }
        return isDigits.0 && isDigits.1
    }

    /// The text with each range of words written as a sign. A tight one joins the words around it.
    func writing(_ signs: [(range: Range<Int>, sign: String, isTight: Bool)]) -> String {
        var text = "", from = 0, needsCapital = false
        func add(_ piece: String) {
            guard needsCapital, let first = piece.firstIndex(where: { $0.isLetter || $0.isNumber }) else {
                text += piece
                return
            }
            text += piece[..<first] + DictationRules.capitalized(String(piece[first...]))
            needsCapital = false
        }
        func others(_ gap: String) -> String { gap.filter { !$0.isWhitespace && !".,;:!?…".contains($0) } }
        for (range, sign, isTight) in signs {
            let start = range.lowerBound, end = range.upperBound
            // Two signs in a row have no words between them.
            let last = start > 0 ? words[start - 1].end : 0
            if last > from { add(written.substring(with: NSRange(location: from, length: last - from))) }
            let isLine = sign.hasPrefix("\n")
            if last >= from {
                let gap = gaps[start]
                if sign == "--" { text += gap.isEmpty ? "" : gap } else if !isTight {
                    text += others(gap)
                    if isLine, let mark = gap.first(where: { ".!?:".contains($0) }), text.last.map({ !".!?:".contains($0) }) ?? false { text.append(mark) }
                }
            }
            while !isLine, !isTight, let mark = text.last, mark == "," || mark == " " { text.removeLast() }
            // The comma of a greeting stays: "Dear Priya, new line".
            if isLine, gaps[start].contains(","), text.last != ",", let line = text.split(separator: "\n").last,
               case let greeting = line.split(separator: " "), greeting.count <= 4,
               DictationCleanup.greetings.contains(greeting.first?.lowercased() ?? "") {
                text += ","
            }
            text += sign
            from = end < words.count ? words[end].start - (isTight ? 0 : others(gaps[end]).count) : written.length
            if end < words.count, !isTight, !isLine { text += " " }
            if end == words.count { text += others(gaps[end]) }
            if isLine || ".?!".contains(sign) { needsCapital = true }
        }
        if from < written.length { add(written.substring(from: from)) }
        return text
    }
}
