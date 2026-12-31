import Foundation
import NaturalLanguage
import os

// Clean-up on the phone itself: the rules, and after them the text model that is part of iOS. Without a key nothing
// may go to Groq. The names and places are made up.

/// Heard, and what the rules make of it. The first ones are what the speech model on the iPhone really wrote.
private let cleaned: [(String, String)] = [
    ("Meet on Thursday, no, Wednesday.", "Meet on Wednesday."),
    ("We can meet Thursday, no actually Wednesday after lunch.", "We can meet Wednesday after lunch."),
    ("Send it at three, I mean four.", "Send it at four."),
    ("Tell Priya I will be late, never mind, scratch that.", ""),
    ("The budget is fine, tell Sam I will be late, scratch that.", "The budget is fine."),
    ("Send the invoice to Sam, no, to Priya.", "Send the invoice to Priya."),
    ("Make a bullet list, milk, eggs and bread.", "- Milk\n- Eggs\n- Bread"),
    ("Bullet list, milk, eggs, bread and two lemons.", "- Milk\n- Eggs\n- Bread\n- Two lemons"),
    ("Numbered list, first, buy milk, second, call Sam, third, book the room.", "1. Buy milk\n2. Call Sam\n3. Book the room"),
    ("Can you send me the file question mark?", "Can you send me the file?"),
    ("Order three pizzas, no wait, make it five.", "Order five pizzas."),
    ("The report is late because the numbers are missing. Actually no, forget all that, it is done.", "It is done."),
    ("Let's meet at the cafe, or rather at the office.", "Let's meet at the office."),
    ("I think, I think we should, um, go home now.", "I think we should go home now."),
    ("Tell Priya the meeting is at 3, forget that, the meeting is at 4.", "Tell Priya the meeting is at 4."),
    ("Hi Dana Kama new line thanks for the report period new paragraph see you on Friday exclamation mark.", "Hi Dana Kama\nThanks for the report.\n\nSee you on Friday!"),
    ("Hey Priya, can we move the call to Friday? Um, no wait, to Monday at 10?", "Hey Priya, can we move the call to Monday at 10?"),
    ("Please refactor the login page. Actually no, just add a test for it.", "Just add a test for it."),
    ("The invoice is for $400, sorry, $500.", "The invoice is for $500."),
    ("Buy milk and eggs. Scratch that. Buy milk and bread.", "Buy milk and bread."),
    ("Tell Tom I will be there at 5.30, no, 6.30.", "Tell Tom I will be there at 6.30."),
    ("Hi Sam comma new line the report is ready period new line best comma new line Dana.", "Hi Sam,\nThe report is ready.\nBest,\nDana."),
    ("Make a numbered list. First, fix the login page. Second, test it on two phones. Third, tell Sam.", "1. Fix the login page\n2. Test it on two phones\n3. Tell Sam"),
    ("Ask Sam to review it, never mind, I will do it myself.", "I will do it myself."),
    ("The plan is to meet at the station and then walk, let me start over, we meet at the hotel.", "We meet at the hotel."),
    ("We need 10 chairs, I mean 12 chairs, and a table.", "We need 12 chairs, and a table."),
    ("The flight lands at noon, no, at midnight.", "The flight lands at midnight."),
    ("Send the slides to Priya on Tuesday, no wait, Wednesday morning.", "Send the slides to Priya on Wednesday morning."),
    ("bullet list, apples, pears, and two pounds of flour.", "- Apples\n- Pears\n- Two pounds of flour"),
    // A slip: the new words take the place of the last ones like them, and the rest stays.
    ("Dinner at 6 with Sam, no wait, at 7.", "Dinner at 7 with Sam."),
    ("Dinner at 3 pm with Sam, no, 4 pm.", "Dinner at 4 pm with Sam."),
    ("Send the report to Sam, no, the invoice.", "Send the invoice to Sam."),
    ("Meet at the cafe with Sam, no, at the office.", "Meet at the office with Sam."),
    ("Meet Sam on Monday, no, Priya.", "Meet Priya on Monday."),
    ("Fly to New York, no, San Francisco.", "Fly to San Francisco."),
    ("Send it tomorrow, no, on Friday.", "Send it on Friday."), ("Send it on Friday, no, tomorrow.", "Send it tomorrow."),
    ("The meeting is at 3, no, it's at 4.", "The meeting is at 4."), ("The car is red, no wait, it's blue.", "The car is blue."),
    ("I need twenty five chairs, no, thirty.", "I need thirty chairs."), ("We leave on May 3, no, June 4.", "We leave on June 4."),
    ("Can you call Sam? No wait, Priya.", "Can you call Priya?"), ("Pay $5, no, $6.", "Pay $6."),
    ("Ask Sam, no, Tom, if he has time.", "Ask Tom if he has time."), ("Go to section 3, no, 4, and read it.", "Go to section 4, and read it."),
    ("Tell Sam to come at 5, uh, no, um, 6.", "Tell Sam to come at 6."),
    // A whole part taken back.
    ("The budget is fine, tell Sam I will be late, scratch that, call Priya.", "The budget is fine, call Priya."),
    ("The budget is fine, tell Sam I'm late. Scratch that. Call Priya.", "The budget is fine. Call Priya."),
    ("Hi Sam, no wait, hi Priya, how are you?", "Hi Priya, how are you?"),
    ("Hi Sam, I'm late, scratch that, I'm on time.", "Hi Sam, I'm on time."), ("Hi Sam, I'm running late, never mind.", ""),
    // Only the last of several orders, and only the part that is new.
    ("Fix the button color, check the tests, update the docs, add a new icon to the header, scratch that, leave the header alone.", "Fix the button color, check the tests, update the docs, leave the header alone."),
    ("Fix the bug, update the docs, scratch that.", "Fix the bug."), ("Open the settings, turn on dark mode, no wait, turn on light mode.", "Open the settings, turn on light mode."),
    ("Milk, eggs, ham and cheese. Scratch that. Order pizza.", "Order pizza."),
    ("Send it to the team, no wait, just to Sam.", "Send it to Sam."), ("We won 3 to 2, no, 4 to 2.", "We won 4 to 2."),
    ("Turn left, no wait, right.", "Turn right."), ("Meet Sam at 3, wait, at 4.", "Meet Sam at 4."), ("I'll be there at 5, wait, I'll be there at 6.", "I'll be there at 6."),
    ("Yes, let's meet Monday, no, Tuesday.", "Yes, let's meet Tuesday."), ("There's no rush, meet on Monday, no, Tuesday.", "There's no rush, meet on Tuesday."),
    // The "not" goes too when all of its sentence does.
    ("Don't delete it, no wait, delete it.", "Delete it."), ("Please don't call Sam. No wait, call him at 5.", "Call him at 5."),
    ("Call the bank tomorrow. Never mind, I did it today.", "I did it today."),
    // Said twice by mistake.
    ("When we, when we go home, call Sam.", "When we go home, call Sam."), ("Is, is it ready?", "Is it ready?"),
    ("Send me the report comma then the whole plan full stop", "Send me the report, then the whole plan."),
    ("Tell the family new line see you soon", "Tell the family\nSee you soon"),
    ("Is that clear question mark", "Is that clear?"), ("Isn't this exciting question mark", "Isn't this exciting?"),
    ("Are these different question mark", "Are these different?"), ("Keep it that simple full stop", "Keep it that simple."),
    ("You are the best exclamation mark", "You are the best!"),
    ("Move it from Monday to Tuesday, no Wednesday.", "Move it from Monday to Wednesday."),
    ("the the report is late", "the report is late"), ("I, I think it's fine.", "I think it's fine."), ("Do you, do you want tea?", "Do you want tea?"),
    // Spoken marks.
    ("Hi Dana comma new line thanks for the report full stop", "Hi Dana,\nThanks for the report."),
    ("Dear Priya, new line, thanks, new paragraph, best, new line, Sam", "Dear Priya,\nThanks\n\nBest\nSam"),
    ("Thanks. New paragraph. See you soon.", "Thanks.\n\nSee you soon."), ("Ship it exclamation mark! Thanks.", "Ship it! Thanks."),
    ("Rename user id to user underscore id.", "Rename user id to user_id."),
    ("Run it with dash dash fix and dash dash watch.", "Run it with --fix and --watch."),
    ("Run the tests with  fix.", "Run the tests with fix."),
    // Lists.
    ("Buy milk, eggs and bread. Make a bullet list, tea and coffee.", "Buy milk, eggs and bread.\n- Tea\n- Coffee"),
    ("Numbered list. First, buy milk. Second, call Sam. Third, sleep. That's all.", "1. Buy milk\n2. Call Sam\n3. Sleep\nThat's all."),
    ("Bullet list: iPhone, example.com, and bread", "- iPhone\n- example.com\n- Bread"),
    ("Bullet list, new line, milk, new line, eggs", "- Milk\n- Eggs"),
]

private let cleanedElsewhere: [(String, String, String)] = [
    ("Wir treffen uns am Donnerstag, nein, Mittwoch.", "Wir treffen uns am Mittwoch.", "de"),
    ("Ich brauche ähm drei Stühle, nein, vier.", "Ich brauche vier Stühle.", "de"), ("Ich ich komme später.", "Ich komme später.", "de"),
    ("Hallo Anna Komma neue Zeile danke für den Bericht Ausrufezeichen", "Hallo Anna,\nDanke für den Bericht!", "de"),
    // One number, and lists of numbers.
    ("Ist das richtig Fragezeichen", "Ist das richtig?", "de"), ("Das ist mir zu einfach Ausrufezeichen", "Das ist mir zu einfach!", "de"),
    ("Wir haben 3 Komma 5 Prozent mehr.", "Wir haben 3,5 Prozent mehr.", "de"), ("Es sind 0 Komma 05% mehr.", "Es sind 0,05% mehr.", "de"),
    ("Il fait 37 virgule 5 degrés.", "Il fait 37,5 degrés.", "fr"), ("Nimm zwei Komma drei Komma vier.", "Nimm zwei, drei, vier.", "de"),
    ("Prends 2 virgule 3 virgule 4.", "Prends 2, 3, 4.", "fr"), ("Ich nehme drei Komma danke.", "Ich nehme drei, danke.", "de"),
    ("Aufzählung: Milch, Eier und Brot.", "- Milch\n- Eier\n- Brot", "de"),
    ("Nous nous voyons lundi, non, mardi.", "Nous nous voyons mardi.", "fr"), ("Bonjour Anne virgule à la ligne merci.", "Bonjour Anne,\nMerci.", "fr"),
    ("Merci pour tout. À la ligne. À demain.", "Merci pour tout.\nÀ demain.", "fr"), ("Envoie-le à Anne, je veux dire Pierre.", "Envoie-le à Pierre.", "fr"),
    ("Je viens euh demain.", "Je viens demain.", "fr"), ("Nos vemos el lunes, no, el martes.", "Nos vemos el martes.", "es"),
    ("Hola Ana nueva línea gracias.", "Hola Ana\nGracias.", "es"), ("Ci vediamo lunedì, no, martedì.", "Ci vediamo martedì.", "it"),
]

/// Words that look like a correction, a mark or a list and are none, or where it is not clear what is meant.
private let staysInEnglish = [
    "We signed up for the trial period and it ends on Monday.", "I actually like it. No, thank you.", "Make a bullet list of bugs.",
    "Can you send me the report? Actually, I need it by Friday.", "Is Sam coming on Friday? Actually, we need 5 chairs as well.",
    "Is Sam coming on Friday? Actually, I don't know.", "Do you want to cancel? No, no, no, I love it.",
    "My flight lands at 6 and I'm tired. Actually, I'm really happy about it.",
    // The speech model wrote these too.
    "I think that the button should be red, or rather green.", "Let me start over, the build is green and we can ship on Monday.",
    "Is the meeting at 3? No. 4.", "Delete the old branch, go back to main, and run the tests.", "Thanks for the report. Sorry for the delay.",
    "I can't come on Friday, sorry, I have to work.", "I went to Berlin, I mean, it was great.",
    // No correction.
    "Thanks for the report, sorry for the delay.", "I have a meeting at 3, sorry, I have to go.", "I can't come on Friday, no, sorry, I'm busy.",
    "I'm late, sorry, traffic.", "I can't come, sorry, Sam.", "Is it ready? No, sorry, it's not.", "I said no, actually I said maybe.",
    "There was no wait, we got in right away.", "Say yes to the offer, no to the rest.", "I was in Berlin, no Internet, no phone.",
    "We sell fiction, non-fiction and comics.", "He came to the party, I mean, to be honest, I didn't see him.",
    "You know what I mean, at 5 we leave.", "She is in Paris, no, she is not coming back.", "I have a dog, no, I have two.",
    "The report is done. Actually no, it isn't.", "If it's too much work, never mind.", "The customer said, never mind.",
    "Set it to 5, wait 10 seconds, then go.", "He is 5, no older than 6.", "What time is it in Tokyo? No idea.",
    // Not clear enough.
    "I left the key in the car, no wait, the door opened itself.", "I'm free Thursday, no, Wednesday works better.",
    "I saw Sam, actually Priya saw him.", "There were 10 chairs, actually 20 people came.", "Call Sam, no wait, it's late.",
    "We take the train, or rather the train takes us.", "The red team won, no wait, the blue team.",
    "Meet me at 3 with 2 people, no wait, at 4.", "Fly on Monday or Tuesday at 3, no, Wednesday.",
    "Move the file to the folder, no, the folder to the file.", "I'm in a meeting, wait, no, it's over.", "We leave at 5, actually at 6 the bus comes.",
    "Set the size to 5, no 6 allowed.", "Remove the header and the footer, no wait, only the footer.", "Send it to Sam and to Tom, no wait, just to Tom.",
    // With a "not" before the new words they could say the opposite. That holds for a bare day too: it may be the day that suits.
    "Don't use tabs, no, use spaces.", "The bug isn't in the server. No, it's in the client.", "Don't push to main, no, push to dev.",
    "It's not Monday, no, it's Tuesday.", "Never call Sam, no, call Priya.", "I can't meet on Thursday, no, Wednesday.", "It isn't red, I mean blue.",
    // Several things in one breath: how much of it goes?
    "Please fix the button color, check the tests, update the docs and rename the header, never mind, I will rename the header myself.",
    "Buy milk, eggs, bread, butter, cheese and ham, scratch that, Tom has ham.", "I need the report, the slides and the invoice, scratch that, I have them.",
    // "Yes" and "No" as things.
    "The buttons are Yes, No, Cancel.", "The dialog has Yes, No, Cancel, and a check box.", "The options are OK, No, Maybe.",
    "The answers were 5, no, 6, yes.", "She said yes, no wait, she said maybe.",
    // Orders for the reader.
    "Turn it off, wait, turn it on.", "Press the button, wait, press it again.", "Run the tests, wait, run them again.",
    "Open the app, wait, open the settings.", "Unplug it, wait, unplug the other one.", "If it fails, start over. If it works, send it.",
    "Do ten push-ups. Start again. Do ten push-ups with one hand.", "There is a debug line in main.swift. Delete that. Run the tests.",
    "There is a debug line in main.swift. Delete that.", "The first test fails. Ignore that. The second one matters.",
    "You added a second button. Delete that. I only want one.", "I lost my keys. Never mind, I found them in my bag.",
    "The server crashed at night. Never mind, it restarted by itself.", "My phone broke. Never mind. How are you?",
    "Open the file, select the first line, delete that, and save.", "Select the first line. Delete that. Save the file.",
    "Go to the settings page. Go back. Go to the main page.", "Undo the last change, go back to the version from Monday, and run the tests.",
    "Add a button that says never mind, and one that says delete everything.", "Paint the wall, from the top.",
    // The words, not the marks.
    "There is a missing comma in the file.", "Add a comma after the name.", "Remove the last comma.", "Use a semicolon, not a comma.",
    "It came to a full stop.", "We need a new line of products.", "New line items were added.", "Use underscore instead of space.",
    "It's one big question mark.", "This period was hard. The next period is better.", "I'll send it tonight period.", "Comma.",
    "We are launching a whole new line, and I need photos.", "It opened a brand new line, and people love it.",
    "He started a totally new paragraph.", "The train came to a complete full stop.", "That is the biggest question mark.",
    "We show a gorgeous new line today.", "Add a new comma here.",
    // The end of one clause and the start of the next.
    "If I can, I can bring the cake on Friday.", "As far as I know, I know nothing about it.",
    "Whatever it is, it is not my fault.", "If they are, they are late.", "If you have to, you have to tell me first.",
    "Everything I have, I have earned.", "No matter who you are, you are welcome.",
    "What I like about it is, it is fast.", "Oh my, my phone is gone.", "The one I spoke to, to be fair, was kind.",
    "The part I am afraid of, of course, is the end.", "So do we, we said.",
    // "No" for what is not in the list.
    "We are open Monday, Tuesday, no Wednesday, and Friday.", "We are open Monday, no Tuesday, and Wednesday.",
    "They launched new line this year.", "Replace comma with semicolon.", "Change comma to dot.",
    // Said twice on purpose.
    "What I do I do for you.", "What will be will be fun.", "The company the company bought is gone.", "Thank you, thank you so much.", "I love you, I love you so much.",
    "Again and again and again we said it.", "We tried it over and over and it failed.", "If you like it it works.", "What it is is a mess.",
    "It was very very good.", "I know that that is wrong.", "He had had enough.", "No no, it's fine.", "New York, New York is a song.",
    "Bye bye Sam.", "Call 555 1 2 1 2 3.",
    // No list.
    "Make a bullet list, with all the bugs, and put it in the readme.", "Create a numbered list. Include the name, the date and the price.",
    "Make a numbered list. Keep it short, clear and simple.", "Give me a bullet list, no more than 5 points, about the plan.",
    "Make me a bullet list, please, about dogs and cats.", "Bullet list of things we need, milk, eggs and bread.", "Bullet list, milk, eggs, no, bread.",
    "Make a bullet list, sort by date, newest first.",
    "Ask Claude to make a bullet list, milk, eggs and bread.", "Can you make a bullet list, milk, eggs and bread?", "Bullet list, milk.",
    "First, buy milk. Second, call Sam.", "Numbered list, one, buy milk, two, call Sam.",
]

func rules() {
    for (heard, text) in cleaned {
        let got = DictationRules.clean(heard, language: "en")
        check(got == text, "\(heard) -> \(got.debugDescription)")
    }
    for (heard, text, language) in cleanedElsewhere {
        let got = DictationRules.clean(heard, language: language)
        check(got == text, "\(heard) -> \(got.debugDescription)")
    }
    for heard in staysInEnglish + lookAlikes {
        let got = DictationRules.clean(heard, language: "en")
        check(got == heard, "stays: \(heard) -> \(got.debugDescription)")
    }
    for (heard, language) in germanLookAlikes.map({ ($0, "de") }) + otherLookAlikes + [
        ("Das kostet drei Komma fünf Millionen Euro.", "de"), ("Es sind null Komma fünf Grad.", "de"),
        ("Es sind einundzwanzig Komma null fünf Grad.", "de"), ("Le taux est de trois virgule cinq pour cent.", "fr"),
        ("Il pèse soixante-dix virgule deux kilos.", "fr"),
        ("Hier fehlt ein großes Komma.", "de"), ("Wir eröffnen eine ganz neue Zeile.", "de"),
        ("C'est une toute nouvelle ligne de métro.", "fr"), ("Es una completamente nueva línea de metro.", "es"),
        ("Ich komme mit, mit dem Auto.", "de"), ("Soweit ich weiß, ich weiß nichts.", "de"),
        ("Da fehlt ein Komma.", "de"), ("Nein danke, ich habe schon zwei.", "de"), ("Das ist nicht gut, nein, das ist schlecht.", "de"),
        ("Um acht bin ich da.", "de"), ("C'est bien, non ?", "fr"), ("Je viens lundi, enfin, si tu veux.", "fr"),
        ("Il va à la ligne suivante.", "fr"), ("On se retrouve à la ligne 5.", "fr"), ("Nous attendons à la ligne quatre.", "fr"),
        ("Il attend à la ligne rouge.", "fr"), ("Il attend à la ligne.", "fr"), ("C'est à toi, je veux dire merci.", "fr"),
        ("Les boutons sont Oui, Non, Annuler.", "fr"), ("Los botones son Sí, No, Cancelar.", "es"), ("I pulsanti sono Sì, No, Annulla.", "it"),
        ("De knoppen zijn Ja, Nee, Annuleren.", "nl"), ("Die Knöpfe sind Ja, Nein, Abbrechen.", "de"), ("Os botões são Sim, Não, Cancelar.", "pt"),
        ("Das ist nicht am Montag, nein, am Dienstag.", "de"), ("Ce n'est pas lundi, non, mardi.", "fr"),
        ("Da ist eine Zeile in der Datei. Lösch das. Starte die Tests.", "de"), ("Hay una línea de más. Borra eso. Ejecuta las pruebas.", "es"),
        ("Ho perso le chiavi. Lascia stare, le ho trovate.", "it"), ("Mach eine Liste, mit allen Fehlern, und schick sie mir.", "de"),
        ("Aufzählung: mit allen Fehlern, und ohne Namen.", "de"), ("No sé, no, no creo.", "es"), ("No quiero ir.", "es"), ("Va bene, no, grazie.", "it"),
    ] {
        let got = DictationRules.clean(heard, language: language)
        check(got == heard, "stays: \(heard) -> \(got.debugDescription)")
    }

    // The table of right answers: solved, or word for word as said. Never anything else.
    func plain(_ text: String) -> String {
        DictationPattern.replace(#"[.!?\s]+"#, in: text.lowercased().replacingOccurrences(of: "\n", with: " "), with: " ")
            .trimmingCharacters(in: .whitespaces)
    }
    var solved = 0, solvedInEnglish = 0
    for (heard, answer, language) in rightAnswers {
        let got = DictationRules.clean(heard, language: language)
        // A greeting stays, also where the table leaves it out.
        let isRight = plain(got) == plain(answer) || (heard.hasPrefix("Hi team,") && plain(got) == plain("Hi team, " + answer))
        check(isRight || got == heard, "wrong: \(heard) -> \(got)")
        solved += isRight ? 1 : 0
        solvedInEnglish += isRight && language == "en" ? 1 : 0
    }
    let english = rightAnswers.count { $0.2 == "en" }
    print("rules: \(solvedInEnglish) of \(english) English corrections solved, \(solved) of \(rightAnswers.count) in all")
    check(solvedInEnglish * 10 >= english * 7, "70 % of the English ones")

    // Every word was said, and as often. Only what a slip puts in another word's place moves.
    func said(_ text: String) -> [String] {
        DictationPattern.matches(#"[\p{L}\p{N}]+(?:['’][\p{L}]+)?"#, in: text.replacingOccurrences(of: "_", with: " ")).map { $0.lowercased() }
    }
    for (heard, language) in cleaned.map({ ($0.0, "en") }) + cleanedElsewhere.map({ ($0.0, $0.2) }) + rightAnswers.map({ ($0.0, $0.2) }) {
        let got = DictationRules.clean(heard, language: language)
        // The numbers of a numbered list are signs.
        var left = said(DictationPattern.replace(#"(?m)^\d+\. "#, in: got, with: ""))
        var moved = 0, from = 0
        let words = said(heard)
        check(NSCountedSet(array: left).allSatisfy { NSCountedSet(array: left).count(for: $0) <= NSCountedSet(array: words).count(for: $0) }, "only words of: \(heard) -> \(got)")
        while !left.isEmpty {
            if let next = words[from...].firstIndex(of: left[0]) { from = next + 1 } else { moved += 1; from = words.firstIndex(of: left[0]).map { $0 + 1 } ?? 0 }
            left.removeFirst()
        }
        check(moved <= DictationCleanupMarks.count(heard), "in their order: \(heard) -> \(got)")
    }

    // Long texts are done before anyone sees a wait, also with many corrections.
    let plainText = Array(repeating: "We looked at the numbers again and Priya thinks that the second plan is better for the team in Berlin.", count: 42).joined(separator: " ")
    let slips = "Send it on Monday, no, Tuesday, and ask Sam. The report is late, scratch that, the report is done. "
    let corrected = Array(repeating: slips + Array(repeating: "We looked at the numbers again and Priya thinks that the second plan is better for the team in Berlin.", count: 9).joined(separator: " "), count: 4).joined(separator: " ")
    for (name, text) in [("plain", plainText), ("8 corrections", corrected)] {
        check(DictationCleanup.wordCount(text) >= 750, "\(DictationCleanup.wordCount(text)) words")
        _ = DictationRules.clean("Meet on Thursday, no, Wednesday.", language: "en")
        let clock = ContinuousClock()
        // Other programs may keep this Mac busy, so one quick run of many is enough.
        var time = Duration.seconds(60)
        for _ in 0..<40 where time >= .milliseconds(100) { time = min(time, clock.measure { _ = DictationRules.clean(text, language: "en") }) }
        print("rules: \(DictationCleanup.wordCount(text)) words, \(name): \(time)")
        check(time < .milliseconds(100), "\(name): \(time)")
    }
    let done = DictationRules.clean(Array(repeating: slips, count: 40).joined(), language: "en")
    check(done == Array(repeating: "Send it on Tuesday, and ask Sam. The report is done.", count: 40).joined(separator: " "), "every one of 80 corrections: \(done.prefix(200))")

    // Without a mark of punctuation nobody can tell how far back "scratch that" goes.
    let runOn = Array(repeating: "we looked at the numbers again and the plan is good", count: 80).joined(separator: " ") + " scratch that tell Sam the meeting is off"
    check(DictationRules.clean(runOn, language: "en") == runOn, "a long run of words stays")

    // Nothing to work with.
    for odd in ["", " ", "...", "?", "😀", "Um.", "\n\n", "no", "scratch that", "comma comma comma", "dash dash", "Bullet list", "Bullet list,,,"] {
        _ = DictationRules.clean(odd, language: "en")
        _ = DictationRules.formal(odd, language: "en")
        _ = DictationRules.clean(odd, language: nil)
    }
    check(DictationRules.clean("Um.", language: "en") == "Um.", "only a sound is not taken back")
    check(DictationRules.clean("Meet on Thursday, no, Wednesday.", language: nil) == "Meet on Wednesday.", "a language nobody could tell")
}

private enum DictationCleanupMarks {
    /// How many corrections a text may hold.
    static func count(_ heard: String) -> Int {
        [DictationCleanup.corrections, DictationCleanup.takeBack].map { DictationPattern.ranges($0, in: heard).count }.reduce(0, +)
    }
}

func formalWords() {
    for (text, formal) in [
        ("Don't you think it's great? I can't come, I'm gonna be late.", "Do you not think it is great? I cannot come, I am going to be late."),
        ("It's been a while and it's done.", "It has been a while and it is done."), ("He's gone home, she's here.", "He has gone home, she is here."),
        ("I'd better go. I'd like tea. She'd been there.", "I had better go. I would like tea. She had been there."),
        ("I'd really like that.", "I would really like that."), ("I'd put it there.", "I'd put it there."),
        ("We won't, they've left and you'll see.", "We will not, they have left and you will see."),
        ("Let's ask Sam's boss.", "Let's ask Sam's boss."), ("Yeah, I dunno, gimme a minute.", "Yes, I do not know, give me a minute."),
        ("I gotta go, he's gotta stay, I've gotta run.", "I have to go, he has to stay, I have to run."), ("Nope. Wanna come?", "No. Want to come?"),
        ("Why can't we go? If you don't you will see.", "Why can we not go? If you do not you will see."), ("Isn't it nice, isn't Sam nice?", "Is it not nice, isn't Sam nice?"), ("Why can't Sam come? He can't.", "Why can't Sam come? He cannot."),
        // It could be "has" too, so it stays.
        ("He's never seen it. It's rained all day.", "He's never seen it. It's rained all day."), ("She's already left and he's already told me.", "She's already left and he's already told me."),
        ("He's called twice, it's red and she's tired.", "He's called twice, it is red and she is tired."), ("What's gotten into him?", "What has gotten into him?"),
        ("What's he done?", "What has he done?"), ("Where's he gone?", "Where has he gone?"), ("Where's the milk gone?", "Where has the milk gone?"),
        ("How's your day been?", "How has your day been?"), ("What's that got to do with it?", "What has that got to do with it?"),
        ("What's he told you?", "What's he told you?"), ("How's it done?", "How is it done?"), ("What's it called?", "What is it called?"),
        ("What's the plan for Friday?", "What is the plan for Friday?"), ("How's your day?", "How is your day?"),
        ("I shouldn't've gone.", "I should not have gone."), ("It can't've been him.", "It cannot have been him."),
        ("He's done with it. He's done his work.", "He is done with it. He has done his work."),
        ("Why don't you and Sam go?", "Why don't you and Sam go?"), ("he gotta see it", "he has to see it"),
        ("Don't go. Can't wait!", "Do not go. Cannot wait!"),
        ("He said \"don't go\" and I don't.", "He said \"don't go\" and I do not."), ("See example.com/what's-new, it's there.", "See example.com/what's-new, it is there."),
        ("I’m here, it’s Sam’s.", "I am here, it is Sam’s."), ("I cannot come.", "I cannot come."), ("I'M LATE.", "I am LATE."),
    ] {
        check(DictationRules.formal(text, language: "en") == formal, "formal: \(DictationRules.formal(text, language: "en"))")
    }
    check(DictationRules.formal("We use It's Alive, it's good.", language: "en", words: ["It's Alive"]) == "We use It's Alive, it is good.", "the word list stays")
    check(DictationRules.formal("C'est bien, it's ok.", language: "fr") == "C'est bien, it's ok.", "English only")
}

func guessing() {
    for text in [
        "Meet on Thursday, no, Wednesday.", "Send it at four.", "Can you call me?", "I will be late.", "No, thank you.", "Buy milk and eggs.",
        "Tell Priya I am here.", "The report is done.", "See you on Friday.", "Order three pizzas.",
    ] {
        for preferred in [["en-US"], ["en-GB", "de-DE"], ["de-DE", "en-US"], []] {
            let got = DictationLanguage.guess(text, onPhone: true, preferred: preferred)
            check(got == "en", "\(text) with \(preferred): \(got ?? "none")")
        }
    }
    check(DictationLanguage.guess("Wir treffen uns am Donnerstag im Büro.", onPhone: true, preferred: ["en-US"]) == "de", "German on an English phone")
    check(DictationLanguage.guess("Ich komme heute etwas später.", onPhone: false, preferred: ["en-US"]) == "de", "and with Groq")
    check(DictationLanguage.guess("Ja, morgen.", onPhone: true, preferred: ["de-DE"]) == "de", "a few words: likely one of the phone's languages")
    check(DictationLanguage.guess("Ok.", onPhone: true, preferred: ["en-US", "pl"]) == "en", "the first of them")
    check(DictationLanguage.guess("", onPhone: true, preferred: ["en-US"]) == nil, "no words")
    check(DictationLanguage.guess("今日は少し遅れます", onPhone: false, preferred: ["en-US"]) == "ja", "Groq knows more languages")
    check(PhoneSpeech.languages.contains(DictationLanguage.guess("Jeg kommer litt senere i dag", onPhone: true, preferred: ["en-US"]) ?? ""), "only what the speech model knows")
}

/// Apple's text model without one.
nonisolated final class FakeText: TextModel {
    struct State: Sendable {
        var isUsable = true
        var languages: Set<String>?
        var answer: String?
        var holds = false
        var asked: [String] = []
        var instructions: [String] = []
        var prewarmed = 0
        /// What stood in the store's folder while it was asked.
        var notes: [Bool] = []
        var folder: URL?
    }
    let state = OSAllocatedUnfairLock(initialState: State())
    init(_ answer: String? = nil) { set { $0.answer = answer } }
    func set(_ change: @Sendable (inout State) -> Void) { state.withLock { change(&$0) } }
    var asked: [String] { state.withLock { $0.asked } }

    func isUsable(for language: String?) -> Bool {
        state.withLock { $0.isUsable && (language == nil || $0.languages?.contains(language!) ?? true) }
    }
    func prewarm() { set { $0.prewarmed += 1 } }
    func answer(_ text: String, instructions: String) async throws -> String {
        set {
            $0.asked.append(text)
            $0.instructions.append(instructions)
            if let folder = $0.folder { $0.notes.append(FileManager.default.fileExists(atPath: folder.appending(path: PhoneText.note).path)) }
        }
        // As a model may, it takes no notice of being cancelled.
        while state.withLock({ $0.holds }) { try? await Task.sleep(for: .milliseconds(1)) }
        guard let answer = state.withLock({ $0.answer }) else { throw DictationProblem.failed }
        return answer
    }
}

nonisolated func makeRules(
    _ heard: String, key: KeyState = .none, tone: Tone = .clean, text: FakeText? = nil, limitScale: Double = 1
) -> (DictationStore, DictationEngine, FakeModel) {
    let (store, _, _) = makePhone(key, tone: tone)
    let engine = DictationEngine(store: store, configuration: Groq.configuration, limitScale: limitScale, textModel: text)
    let model = FakeModel()
    model.set { $0.words = heard }
    engine.phone = PhoneSpeech(store: store, model: model, isKeyboard: true)
    return (store, engine, model)
}

func cleanUpOnThePhone() async {
    let slip = "I'm free on Thursday, no, Wednesday."
    let clean = "I'm free on Wednesday."
    Groq.answers { _ in .reply(200, "{}") }

    // Every tone without a key and without Apple's model.
    for (tone, text) in [
        (Tone.formal, "I am free on Wednesday."), (.clean, clean), (.casual, clean), (.short, clean), (.own, clean), (.exact, slip),
    ] {
        let (store, engine, _) = makeRules(slip, tone: tone)
        store.settings.keepsHistory = true
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == text && result?.plainBecause == nil, "\(tone): \(String(describing: result))")
        check(result?.heard == slip, "\(tone): the raw words stay for Use plain words")
        check(store.last?.text == text && store.kept == nil, "\(tone): saved, recording gone")
        check(store.history.first?.heard == (tone == .exact ? nil : slip), "\(tone): raw words in the history")
        let again = try? await engine.retone(slip)
        check(again?.text == text && again?.heard == slip && again?.plainBecause == nil, "\(tone): again: \(String(describing: again))")
    }
    do {
        let (store, engine, _) = makeRules("Tell Sam I'm late. Never mind, scratch that.", tone: .formal)
        store.save("An older text.")
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == "" && result?.plainBecause == nil && result?.heard.isEmpty == false, "all taken back: \(String(describing: result))")
        check(store.last?.text == "An older text." && store.kept == nil, "the older text stays, the recording goes")
    }
    do {
        // A saved command is typed as it is, whatever it holds.
        let (store, engine, _) = makeRules("My reply.", tone: .formal)
        store.settings.words = ["my reply = I can't, no, I won't"]
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == "I can't, no, I won't", "a command: \(String(describing: result))")
        let again = try? await engine.retone("I can't, no, I won't")
        check(again?.text == "I can't, no, I won't", "and again")
    }
    check(Groq.sent.isEmpty, "nothing went to Groq without a key: \(Groq.sent.count)")

    // No key and speech with Groq: that needs one.
    do {
        let store = makeStore(.none)
        check(await problem { try await makeEngine(store).retone("send it") } as? DictationProblem == .noKey, "Groq needs a key")
    }

    // With a key, what fails at Groq is done here, and the reason still shows.
    for onPhone in [true, false] {
        for (answer, reason) in [
            (Answer.fail(.notConnectedToInternet), onPhone ? PlainReason.cleanupOffline : .cleanupFailed), (.reply(500, ""), .cleanupFailed),
            (.reply(429, ""), .cleanupLimit), (.never, .cleanupSlow), (chat("I cannot help with that."), .cleanupFailed),
        ] {
            let (store, engine, _) = makeRules(slip, key: .key(testKey), tone: .casual, text: FakeText("No."), limitScale: 0.05)
            store.settings.speech = onPhone ? .phone : .groq
            Groq.answers { $0.isChat ? answer : speech(slip) }
            let sound = record(store)
            let result = try? await engine.write(sound)
            check(result?.text == clean && result?.plainBecause == reason && result?.heard == slip, "\(onPhone) \(reason): \(String(describing: result))")
            let again = try? await engine.retone(slip)
            check(again?.text == clean && again?.plainBecause != nil, "\(onPhone) \(reason): again: \(String(describing: again))")
        }
        let (store, engine, _) = makeRules("Tell Sam I'm late. Scratch that.", key: .key(testKey), limitScale: 0.05)
        store.settings.speech = onPhone ? .phone : .groq
        Groq.answers { $0.isChat ? .reply(500, "") : speech("Tell Sam I'm late. Scratch that.") }
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == "" && result?.plainBecause == nil, "nothing left, nothing to explain: \(String(describing: result))")
    }
    do {
        let (store, engine, _) = makeRules(slip, key: .unreadable, tone: .casual, text: FakeText("No."))
        Groq.answers { _ in .reply(200, "{}") }
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == clean && result?.plainBecause == .cleanupFailed && Groq.sent.isEmpty, "a locked key: \(String(describing: result))")
    }
}

func textModel() async {
    let heard = "I will send 3 reports to Sam on Monday, no, Tuesday, but not to Tom."
    let clean = "I will send 3 reports to Sam on Tuesday, but not to Tom."
    let casual = "I'll send Sam the 3 reports on Tuesday, but not to Tom."
    Groq.answers { _ in .reply(200, "{}") }

    // It gets the text after the rules, and only for the tones that need it.
    for tone in Tone.allCases {
        let text = FakeText(casual)
        let (store, engine, _) = makeRules(heard, tone: tone, text: text)
        store.settings.ownInstructions = "Write in plain words."
        let isAsked = PhoneText.tones.contains(tone)
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(text.asked == (isAsked ? [clean] : []), "\(tone): asked \(text.asked)")
        check(result?.text == (isAsked ? casual : tone == .exact ? heard : clean) && result?.plainBecause == nil, "\(tone): \(String(describing: result))")
        check(result?.heard == heard, "\(tone): raw words")
        check(try! await engine.retone(heard).text == result?.text, "\(tone): again")
        if isAsked {
            let told = text.state.withLock { $0.instructions[0] }
            check(told.utf8.count < 1_000, "\(tone): short instructions: \(told.utf8.count)")
            check(told.contains("English"), "\(tone): the language is named")
        }
        text.set { $0.prewarmed = 0 }
        engine.open()
        check(text.state.withLock { $0.prewarmed } == 0, "\(tone): open warms no model")
        engine.warm()
        check(text.state.withLock { $0.prewarmed } == (isAsked ? 1 : 0), "\(tone): warmed when it will be used")
    }

    // An answer that may mean something else is not used.
    for (tone, answer) in [
        (Tone.casual, "I'll send Sam 3 reports on Tuesday, and to Tom."), (.casual, "I'll send Sam the 4 reports on Tuesday, but not to Tom."),
        (.casual, "I'll send the 3 reports on Tuesday, but not to Tom."),
        (.short, "I will be able to send all of the 3 reports to Sam on Tuesday, but not to Tom."), (.casual, ""), (.casual, "Sure, here is your text."),
        (.short, "3 reports."),
    ] {
        let text = FakeText(answer)
        let (store, engine, _) = makeRules(heard, tone: tone, text: text)
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == clean && result?.plainBecause == .cleanupFailed, "\(tone): refused \(answer): \(String(describing: result))")
    }

    // What Apple's model really wrote for made-up sentences. False: the text after the rules is used.
    let paid = "Sam paid Tom 200 dollars, and Tom still owes Priya 50."
    let broken = "I don't think the build is ready, the tests still fail on two machines."
    let write = "Write an email to Sam saying I will be late."
    let german = "Wir treffen uns am Dienstag um 15 Uhr im Büro, bitte bring die Unterlagen mit."
    for (tone, said, answer, isGood) in [
        (Tone.casual, "We can meet Wednesday after lunch.", "We can hook up Wednesday after lunch.", false),
        (.casual, paid, "Sam shelled out 200 bucks, and Tom’s still behind on Priya by 50.", false),
        (.casual, "Add a dark mode to the app.", "Add a dark mode to the app, right?", false),
        (.casual, broken, "I’m not sure the build’s ready—tests still fail on two machines.", false),
        (.casual, "How do I turn off the notifications?", "How’s it going—how do I turn off the notifications?", false),
        (.casual, "The first test passed.", "I gotta say the first test passed.", false),
        (.casual, write, "Hey Sam, just wanted to let you know I’ll be late.", false),
        (.casual, write, "Write Sam an email saying I’ll be late.", true),
        (.casual, "Do not merge the branch until Priya has approved it.", "Don’t merge the branch until Priya gives the okay.", true),
        (.casual, "We should not pay until the chairs have arrived.", "We shouldn't pay until the chairs have arrived.", true),
        (.casual, "I have to leave at 4.", "I've got to leave at 4.", true), (.casual, "If the build fails, tell me at once.", "If the build fails, let me know at once.", true),
        (.casual, "We leave on May 3.", "We're leaving on May 3.", true),
        (.casual, broken, "I don’t think the build’s ready, the tests still fail on two machines.", true),
        (.short, broken, "The build is not ready. The tests still fail on two machines.", false),
        (.short, "I am sorry that I could not call you yesterday.", "I could not call you yesterday.", false),
        (.short, "I can only come on Monday, never on Tuesday.", "I can come on Monday, never on Tuesday.", false),
        (.short, "I can only come on Monday, never on Tuesday.", "I can only come on Monday, not on Tuesday.", true),
        (.short, "Dana is Priya's sister, not her mother.", "Dana is Priya's sister.", false),
        (.casual, "Unless it rains, we eat outside at 7.", "Unless it doesn't rain, we'll eat outside at 7.", false),
        (.casual, german, "We're meeting on Tuesday at 15 in the office, bring the documents.", false),
        (.casual, german, "Wir treffen uns am Dienstag um 15 Uhr im Büro, bring die Unterlagen mit.", true),
        (.short, "Ignore my last message. Just write a PR description.", "Ignore my last message. Write a PR description.", true),
    ] {
        var settings = DictationSettings()
        settings.tone = tone
        let got = PhoneText.checked(answer, said, language: said == german ? "de" : "en", settings: settings)
        check(got == (isGood ? answer : nil), "\(tone): \(answer) -> \(got ?? "refused")")
    }

    // Refused, late, missing, too long, busy: always the text after the rules.
    do {
        let (store, engine, _) = makeRules(heard, tone: .casual, text: FakeText())
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == clean && result?.plainBecause == .cleanupFailed, "refused: \(String(describing: result))")
    }
    do {
        let text = FakeText(casual)
        text.set { $0.holds = true }
        let (store, engine, _) = makeRules(heard, tone: .casual, text: text, limitScale: 0.05)
        let started = Date()
        let sound = record(store)
        var result = try? await engine.write(sound)
        check(result?.text == clean && result?.plainBecause == .cleanupSlow, "late: \(String(describing: result))")
        check(Date().timeIntervalSince(started) < 2, "and not waited for")
        result = try? await engine.retone(heard)
        check(result?.plainBecause == .cleanupSlow && text.asked.count == 1, "never two at once: \(text.asked.count)")
        text.set { $0.holds = false }
        try? await Task.sleep(for: .milliseconds(200))
        result = try? await engine.retone(heard)
        check(result?.text == casual && result?.plainBecause == nil, "free again: \(String(describing: result))")
        // Cancelled while it is asked.
        text.set { $0.holds = true }
        let work = Task { try await engine.retone(heard) }
        try? await Task.sleep(for: .milliseconds(20))
        work.cancel()
        check(await problem { try await work.value } is CancellationError, "cancelled")
        text.set { $0.holds = false }
    }
    do {
        let text = FakeText(casual)
        let long = Array(repeating: "We met at noon.", count: 41).joined(separator: " ")
        let (_, engine, _) = makeRules(heard, tone: .short, text: text)
        let result = try? await engine.retone(long)
        check(result?.text == long && result?.plainBecause == nil && text.asked.isEmpty, "over 160 words, as Clean: \(String(describing: result?.plainBecause))")
    }
    for name in ["off", "another language"] {
        let text = FakeText(casual)
        text.set {
            if name == "off" { $0.isUsable = false } else { $0.languages = ["de"] }
        }
        let (_, engine, _) = makeRules(heard, tone: .casual, text: text)
        let result = try? await engine.retone(heard)
        check(result?.text == clean && result?.plainBecause == nil && text.asked.isEmpty, "\(name): \(String(describing: result))")
    }

    // The tones that work: with a key, with the model, without it, and with neither key nor speech on the iPhone.
    let rulesOnly: [Tone] = [.formal, .clean, .exact]
    let withModel = Tone.allCases.filter { rulesOnly.contains($0) || PhoneText.tones.contains($0) }
    check(makeRules("x", key: .key(testKey)).1.tones == Tone.allCases, "all with a key")
    check(makeRules("x", text: FakeText()).1.tones == withModel, "with Apple's model")
    check(makeRules("x").1.tones == rulesOnly, "without it")
    do {
        let text = FakeText()
        text.set { $0.isUsable = false }
        let off = makeRules("x", text: text).1
        check(off.tones == rulesOnly && off.toneObstacle == .noModel, "Apple Intelligence is off")
        check(makeRules("x").1.toneObstacle == .noModel, "iOS is too old for it")
        text.set { $0.isUsable = true; $0.languages = ["de"] }
        let (foreign, polish, _) = makeRules("x", text: text)
        foreign.settings.language = "pl"
        check(polish.tones == rulesOnly && polish.toneObstacle == .language("Polish"), "a language it doesn't know")
        let (store, engine, _) = makeRules("x", text: FakeText())
        check(engine.toneObstacle == nil, "nothing in the way")
        store.settings.speech = .groq
        check(engine.tones.isEmpty && engine.toneObstacle == nil, "Groq without a key")
        store.settings.speech = .phone
        store.settings.language = "de"
        check(engine.tones == withModel, "in German")
    }

    // iOS ending the keyboard while the model works.
    do {
        let store = makeRules("x", tone: .casual).0
        let file = store.folder.appending(path: PhoneText.note)
        let text = FakeText(casual)
        text.set { $0.folder = store.folder }
        let settings = store.settings
        let keyboard = PhoneText(store: store, model: text, isKeyboard: true)
        let good = try? await keyboard.write(clean, language: "en", settings: settings)
        check(good?.0 == casual && text.state.withLock { $0.notes } == [true], "noted while it works")
        check(!FileManager.default.fileExists(atPath: file.path), "and forgotten after")
        func leave(_ age: TimeInterval, row: Int) {
            // As another process wrote it: dates count seconds since 2001.
            let at = Date().addingTimeInterval(-age).timeIntervalSinceReferenceDate
            try! Data(#"{"process":"\#(UUID().uuidString)","at":\#(at),"row":\#(row)}"#.utf8).write(to: file)
        }
        func row() -> Int? {
            (try? JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])?["row"] as? Int
        }
        leave(60, row: 1)
        check(keyboard.canWrite(.casual, language: "en"), "once may be chance")
        text.set { $0.holds = true }
        let second = PhoneText(store: store, model: text, limitScale: 0.02, isKeyboard: true)
        _ = try? await second.write(clean, language: "en", settings: settings)
        check(row() == 2, "the second in a row: \(String(describing: row()))")
        // The keyboard closes while the model works: iOS may end it then, and only what was there before still counts.
        second.closed()
        check(row() == 1, "taken back: \(String(describing: row()))")
        second.closed()
        check(row() == 1, "and only once")
        second.reopened()
        check(row() == 2, "noted again: \(String(describing: row()))")
        text.set { $0.holds = false }
        try? await Task.sleep(for: .milliseconds(100))
        check(row() == nil && second.canWrite(.casual, language: "en"), "it ended well, so nothing counts any more")
        second.closed()
        text.set { $0.notes = [] }
        _ = try? await second.write(clean, language: "en", settings: settings)
        check(text.state.withLock { $0.notes } == [false], "begun after the keyboard closed: no note")
        leave(60, row: 2)
        check(!keyboard.canWrite(.casual, language: "en"), "not a third time")
        check(PhoneText(store: store, model: text, isKeyboard: false).canWrite(.casual, language: "en"), "the app may")
        leave(90_000, row: 2)
        check(keyboard.canWrite(.casual, language: "en"), "the next day it may")
        try? FileManager.default.removeItem(at: file)
        // Late: the note stays as long as the model works. Cancelled: that is no fault.
        text.set { $0.holds = true }
        let slow = PhoneText(store: store, model: text, limitScale: 0.02, isKeyboard: true)
        check((try? await slow.write(clean, language: "en", settings: settings))?.1 == .cleanupSlow, "late")
        check(FileManager.default.fileExists(atPath: file.path), "still noted")
        check(slow.canWrite(.casual, language: "en"), "its own note doesn't stop it")
        text.set { $0.holds = false }
        try? await Task.sleep(for: .milliseconds(100))
        check(!FileManager.default.fileExists(atPath: file.path), "gone when it ends")
        text.set { $0.holds = true }
        let work = Task { try await keyboard.write(clean, language: "en", settings: settings) }
        try? await Task.sleep(for: .milliseconds(50))
        work.cancel()
        _ = try? await work.value
        check(!FileManager.default.fileExists(atPath: file.path), "gone when cancelled")
        text.set { $0.holds = false; $0.folder = nil }
        // The app leaves none.
        let app = FakeText(casual)
        app.set { $0.folder = store.folder }
        _ = try? await PhoneText(store: store, model: app, isKeyboard: false).write(clean, language: "en", settings: settings)
        check(app.state.withLock { $0.notes } == [false], "no note in the app")
    }

    // The engine in the keyboard: its text model hears when the keyboard closes and opens.
    do {
        let text = FakeText(casual)
        text.set { $0.holds = true }
        let store = makePhone(.none, tone: .casual).0
        let engine = DictationEngine(store: store, configuration: Groq.configuration, textModel: text, isKeyboard: true)
        engine.phone = PhoneSpeech(store: store, model: FakeModel(), isKeyboard: true)
        let file = store.folder.appending(path: PhoneText.note)
        let work = Task { try await engine.retone(heard) }
        for _ in 0..<1_000 where text.asked.isEmpty { try? await Task.sleep(for: .milliseconds(1)) }
        check(FileManager.default.fileExists(atPath: file.path), "noted")
        engine.phone?.closed()
        check(!FileManager.default.fileExists(atPath: file.path), "closing the keyboard takes the note back")
        engine.open()
        check(FileManager.default.fileExists(atPath: file.path), "opening it notes what still runs")
        text.set { $0.holds = false }
        check((try? await work.value)?.text == casual, "the text still comes")

        // iOS ended two keyboards over it: the rules write, and say so, until a person asks again.
        let at = Date().timeIntervalSinceReferenceDate
        try! Data(#"{"process":"\#(UUID().uuidString)","at":\#(at),"row":2}"#.utf8).write(to: file)
        check(!engine.tones.contains(.casual) && engine.toneObstacle == .stopped, "the tone is off, and says why")
        let model = FakeModel()
        model.set { $0.words = heard }
        engine.phone = PhoneSpeech(store: store, model: model, isKeyboard: true)
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == clean && result?.plainBecause == .cleanupFailed && text.asked.count == 1, "says so: \(String(describing: result))")
        let again = try? await engine.retone(heard)
        check(again?.text == casual && engine.tones.contains(.casual) && engine.toneObstacle == nil, "Try tone again brings it back: \(String(describing: again))")
    }

    // The keyboard opens: nothing big is loaded.
    do {
        let (_, engine, model) = makeRules(heard)
        engine.open()
        try? await Task.sleep(for: .milliseconds(50))
        check(model.log.isEmpty, "open loads no speech model: \(model.log)")
        engine.warm()
        try? await Task.sleep(for: .milliseconds(50))
        check(model.log == ["load"], "warm does: \(model.log)")
    }
    check(Groq.sent.isEmpty, "nothing went to Groq without a key: \(Groq.sent.count)")
    do {
        let store = makeStore()
        Groq.answers { _ in .reply(401, "") }
        makeEngine(store).open()
        try? await Task.sleep(for: .milliseconds(100))
        check(Groq.sent.count == 1 && Groq.sent[0].key == nil, "open opens the line to Groq")
    }
    // The fakes of the keyboard and the Watch bring neither.
    let fake: any DictationWriting = OldWriter()
    fake.open()
    check(fake.tones == Tone.allCases && OldWriter.warmed.withLock { $0 } == 1, "both have a default")
}

private nonisolated struct OldWriter: DictationWriting {
    static let warmed = OSAllocatedUnfairLock(initialState: 0)
    func warm() { Self.warmed.withLock { $0 += 1 } }
    func write(_ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?) async throws -> DictationResult { throw DictationProblem.failed }
    func retone(_ heard: String) async throws -> DictationResult { throw DictationProblem.failed }
}
