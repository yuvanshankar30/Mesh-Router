import Foundation

// What the speaker takes back ("actually no", "scratch that") goes, and nothing else does. Each case is what was
// said and what a model may answer. The names and places are made up.

private let everyTone: [Tone] = [.formal, .clean, .casual, .short]

func corrections() {
    let long = "Hi team, I wanted to let you know that the quarterly report will be late because the finance numbers have not come in yet and we are still waiting."
    let many = "I wrote to Sam about the budget of 4500 dollars. Priya will bring the plans for the Berlin office on Friday. The tests for the login page are still failing. We also need 12 chairs and a new projector. Tom said the customer wants a refund. Please check the invoice from Acme before the end of the week."
    let signUp = "The user signs up, picks a plan, pays 20 dollars and gets an email from Acme."
    // Right answers: what was taken back is gone, the rest is there.
    let right: [(String, String, String)] = [
        // A long part taken back.
        ("\(long) Actually no, forget all that. The report is done.", "The report is done.", "en"),
        ("I think we should move the whole launch to next month because the design is not ready and the tests keep failing. Scratch that, let's launch on Friday.", "Let's launch on Friday.", "en"),
        ("So the plan for tomorrow is that we first go to the office and then we pick up the boxes and drive them over to the warehouse. Let me start over. Tomorrow we meet at the warehouse.", "Tomorrow we meet at the warehouse.", "en"),
        ("I think we should get sushi from the place near the office tonight. Actually no. Pizza.", "Pizza.", "en"),
        ("so the plan is that we all meet at the office at 3 and then walk over scratch that tell Sam the meeting is off", "Tell Sam the meeting is off.", "en"),
        // Only the end of it.
        ("Hi Sam. The report is late because the numbers are missing and nobody knows when they come. Scratch that, I'll call you.", "Hi Sam. I'll call you.", "en"),
        ("I'll bring the drinks. Priya brings the cake and the 12 plates. Scratch that.", "I'll bring the drinks.", "en"),
        ("I'd like the one with the very long name that nobody can ever remember, no wait, the blue one.", "I'd like the blue one.", "en"),
        ("On Monday, no wait, on Tuesday I will fly to Berlin with Priya and we will visit the new office, meet the whole team there, and look at the plans for the next year.", "On Tuesday I will fly to Berlin with Priya and we will visit the new office, meet the whole team there, and look at the plans for the next year.", "en"),
        ("Dear Sam. No, delete that. Hi Priya, thank you for the flowers, they are lovely and I put them on the kitchen table next to the window.", "Hi Priya, thank you for the flowers, they are lovely and I put them on the kitchen table next to the window.", "en"),
        ("Tell Priya the meeting is at 3, forget that, the meeting is at 4, and Tom will bring the slides.", "Tell Priya the meeting is at 4, and Tom will bring the slides.", "en"),
        // Informal words.
        ("Let's meet at the cafe. Actually no, let's meet at the office.", "Let's meet at the office.", "en"),
        ("I'll bring the cake actually no I'll bring the drinks", "I'll bring the drinks.", "en"),
        ("Let's meet at 5. Actually no, I can't make it.", "I can't make it.", "en"),
        ("Buy milk and eggs. Go back. Buy milk and bread.", "Buy milk and bread.", "en"),
        ("Pick the red one, no, go back, the blue one.", "Pick the blue one.", "en"),
        ("So the plan is we, let me start over. We ship on Monday.", "We ship on Monday.", "en"),
        ("I'll be late. Delete that. I'm on time.", "I'm on time.", "en"),
        ("I'll be late. Cancel that. I'm on time.", "I'm on time.", "en"),
        // One word, a name, a number, a link.
        ("Order three pizzas. No wait, make it 5.", "Order 5 pizzas.", "en"),
        ("We need 3 chairs, no wait make it 5", "We need 5 chairs.", "en"),
        ("Order five, make that six boxes.", "Order six boxes.", "en"),
        ("Dinner at 6, no wait, 7.", "Dinner at 7.", "en"),
        ("Send the invoice to Sam. No, to Priya.", "Send the invoice to Priya.", "en"),
        ("Send the invoice to Sam, I meant Priya.", "Send the invoice to Priya.", "en"),
        ("Tell Sam, or rather Priya, that I'm late.", "Tell Priya that I'm late.", "en"),
        ("The meeting is on Monday, I meant Tuesday.", "The meeting is on Tuesday.", "en"),
        ("The budget is 4,500 dollars, sorry, 5,400 dollars.", "The budget is 5,400 dollars.", "en"),
        ("Call me at 3:30. Never mind, call me at 4:15.", "Call me at 4:15.", "en"),
        ("Look at example.com. No wait, look at example.org.", "Look at example.org.", "en"),
        // Questions and orders taken back, or put in the place of something else.
        ("Can you send me the report? Actually no, I'll get it myself.", "I'll get it myself.", "en"),
        ("Can you send me the report? Actually no, I’ll get it myself.", "I’ll get it myself.", "en"),
        ("What time is the meeting? Never mind, I found it.", "I found it.", "en"),
        ("I'll drive there myself. Actually no, can you pick me up?", "Can you pick me up?", "en"),
        ("Write an email to Sam. No wait, call him instead.", "Call him instead.", "en"),
        ("Create a new branch for the login fix. Scratch that, delete the old branch.", "Delete the old branch.", "en"),
        ("Write an email to Sam, no wait, to Priya saying I'm late.", "Write an email to Priya saying I'm late.", "en"),
        ("Hi Sam, can you send me the report? Never mind, I found it.", "Hi Sam, I found it.", "en"),
        ("Hi Sam, the report is late because the numbers are missing. Scratch that, can you call me?", "Hi Sam,\n\nCan you call me?", "en"),
        ("Can you send me the report? Sorry, I meant the invoice.", "Can you send me the invoice?", "en"),
        ("Is the meeting at 3? No, 4.", "Is the meeting at 4?", "en"),
        ("Could you ask Tom about the invoice? Hold on, no, I'll ask him myself.", "I'll ask him myself.", "en"),
        ("Could you ask Tom about the invoice? Actually, don't. I'll ask him myself.", "I'll ask him myself.", "en"),
        ("Could you ask Tom about the invoice? Actually, I'll ask him myself.", "I'll ask him myself.", "en"),
        ("Add a dark mode to the settings page. No, no, don't do that. Just fix the login bug.", "Just fix the login bug.", "en"),
        ("I need the car on Friday. Oh, wait. Actually, I don't need it.", "I don't need it.", "en"),
        ("Remind me to call the bank tomorrow. Hmm, no, forget it, I already did that.", "I already did that.", "en"),
        ("I'm coming at 5 with the kids. On second thought, I'm staying home.", "I'm staying home.", "en"),
        ("The first point is the budget. The second point is the hiring plan. No wait, the second point is the office move. The third point is the party.", "The first point is the budget. The second point is the office move. The third point is the party.", "en"),
        // An order that only puts one word in the place of another.
        ("Let's meet at 5, no wait, do 6.", "Let's meet at 6.", "en"),
        ("Send it on Monday, actually no, do it on Tuesday.", "Send it on Tuesday.", "en"),
        ("Set the timer to 5 minutes. Actually no, give it 10.", "Set the timer to 10 minutes.", "en"),
        ("Put in 3 eggs, no wait, make 5.", "Put in 5 eggs.", "en"),
        ("Write it in Python, no wait, do Swift.", "Write it in Swift.", "en"),
        ("Add three tests, no wait, write four.", "Add four tests.", "en"),
        ("Tell Sam I'm late, no wait, make him wait.", "Make him wait.", "en"),
        ("Let's meet Monday. Oh no, Tuesday.", "Let's meet Tuesday.", "en"),
        // What stands before the corrected sentence stays, and may hold corrections of its own.
        ("\(many) Dinner is at three, no wait, at four.", "\(many) Dinner is at four.", "en"),
        ("Meet Sam at 3, no, at 4. Then buy 5 eggs, no wait, 6 eggs.", "Meet Sam at 4. Then buy 6 eggs.", "en"),
        ("Order 3 pizzas. No wait, 5 pizzas. Dinner is at 7, no wait, at 8.", "Order 5 pizzas. Dinner is at 8.", "en"),
        ("Dinner is at 3 p.m., no wait, at 4 p.m.", "Dinner is at 4 p.m.", "en"),
        ("The total is 4.5 dollars, no wait, 5.5 dollars.", "The total is 5.5 dollars.", "en"),
        // Several in a row: the last one counts.
        ("Meet me on Monday, no, Tuesday, actually Wednesday at 3.", "Meet me on Wednesday at 3.", "en"),
        ("Let's have pizza. No wait, pasta. Actually, let's have sushi.", "Let's have sushi.", "en"),
        ("Dinner at 6 with Sam, no wait, at 7, scratch that, let's do lunch at 12.", "Let's do lunch at 12.", "en"),
        // Lists.
        ("Bullet list: milk and eggs, no wait, milk and bread", "- Milk\n- Bread", "en"),
        ("Make a numbered list. First, buy milk. Second, call Sam, no wait, call Priya.", "1. Buy milk.\n2. Call Priya.", "en"),
        // German, Spanish, French.
        ("Wir treffen uns am Montag um drei im Büro und danach gehen wir alle zusammen essen. Nein, warte, wir treffen uns am Dienstag.", "Wir treffen uns am Dienstag.", "de"),
        ("Schick den Bericht an Anna, äh nee, an Peter.", "Schick den Bericht an Peter.", "de"),
        ("Ich komme um 5. Vergiss das, ich komme gar nicht.", "Ich komme gar nicht.", "de"),
        ("Ich komme später, weil der Zug ausfällt. Streich das. Ich bin pünktlich.", "Ich bin pünktlich.", "de"),
        ("Kannst du mir den Bericht schicken? Nein, warte, ich hole ihn selbst.", "Ich hole ihn selbst.", "de"),
        ("Nos vemos el lunes a las 3, no, mejor el martes a las 4.", "Nos vemos el martes a las 4.", "es"),
        ("Manda el informe a Ana, digo, a Pedro.", "Manda el informe a Pedro.", "es"),
        ("Compra leche, pan y huevos para la cena de mañana por la noche. Olvídalo, cenamos fuera.", "Cenamos fuera.", "es"),
        ("Llego tarde porque perdí el autobús de las 8. Borra eso. Llego a tiempo.", "Llego a tiempo.", "es"),
        ("On se voit lundi à 3 heures, non, plutôt mardi à 4 heures.", "On se voit mardi à 4 heures.", "fr"),
        ("Envoie le rapport à Anne, enfin, à Pierre.", "Envoie le rapport à Pierre.", "fr"),
        ("Je voulais te dire que je serai en retard ce soir parce que le train est annulé. Laisse tomber, je prends la voiture.", "Je prends la voiture.", "fr"),
        ("Alors on va d'abord passer au bureau, je recommence. On part lundi.", "On part lundi.", "fr"),
        ("Wir treffen uns am Montag mit dem ganzen Team im Büro und gehen dann essen. Ach nein, wir treffen uns am Dienstag.", "Wir treffen uns am Dienstag.", "de"),
        ("Kannst du morgen bitte den Tisch für uns alle reservieren? Egal, ich rufe an.", "Ich rufe an.", "de"),
        // Italian, Portuguese, Dutch, Romanian.
        ("Ci vediamo lunedì in ufficio con tutti i colleghi e con il direttore. Anzi no, ti chiamo domani.", "Ti chiamo domani.", "it"),
        ("Vamos nos encontrar na segunda no escritório com toda a equipe. Na verdade não, eu te ligo amanhã.", "Eu te ligo amanhã.", "pt"),
        ("We zien elkaar maandag op kantoor met het hele team en de directeur. Laat maar, ik bel je morgen.", "Ik bel je morgen.", "nl"),
        ("Ne vedem luni la birou cu toți colegii din echipă și cu directorul. De fapt nu, te sun mâine.", "Te sun mâine.", "ro"),
    ]
    let cafe = "We should meet at the cafe near the old station at 5 with Sam and Priya."
    let informal = [
        "Never mind", "Actually never mind", "Oh never mind", "Okay never mind", "No never mind", "Wait never mind",
        "Never mind that", "Actually forget it", "Okay forget that", "No forget it", "Actually delete that",
        "Forget I said that", "Ignore that", "Ignore what I just said", "Disregard that", "Let me restart",
        "Let me go back", "Actually scratch that", "Wait no", "Actually no", "No no no", "You know what",
    ]
    for tone in everyTone {
        // With and without the commas, which Whisper decides.
        for words in informal + informal.map({ $0.replacingOccurrences(of: "Actually ", with: "Actually, ").replacingOccurrences(of: "No ", with: "No, ") }) {
            for heard in ["\(cafe) \(words). Let's do a call.", "\(cafe) \(words), let's do a call."] where !(words == "You know what" && heard.contains("what.")) {
                check(DictationCleanup.accept("Let's do a call.", heard: heard, tone: tone) != nil, "\(tone): informal: \(heard)")
                check(DictationCleanup.hasCorrection(heard), "time to think: \(heard)")
            }
        }
    }
    for tone in everyTone {
        for (heard, answer, language) in right {
            check(DictationCleanup.accept(answer, heard: heard, tone: tone, language: language) == answer, "\(tone): \(heard) -> \(answer)")
        }
    }

    // The same words with nothing to take back. They stay, and an answer without what was around them is refused.
    let lookAlikes = [
        "I actually like it.", "No, thank you.", "No, thanks.", "Wait for me at the station.", "I'm sorry I'm late.",
        "Never mind the noise, we can still talk.", "I want to go back to Berlin in 2027.", "Go back to the main menu.",
        "Delete that file and send Priya the new one.", "Don't forget that Priya comes at 5.", "Did you delete that?",
        "We have no milk, no bread and no eggs.", "I'll scratch that idea from the list.", "I mean what I said.",
        "Actually twenty people came.", "Tell him to forget that and move on.", "Let me start over at the new school.",
        "Never mind.", "Delete that.", "Open the old folder and cancel that order.", "If you see the old file, delete it.",
        "Wait for the build to finish, then go back to the first page.",
        "If the page does not load, go back.", "Turn the router off, wait ten seconds, start again.",
        "The customer said, forget it.", "And you?", "You know.", "So?", "Oh.",
    ]
    let german = ["Nein, das geht nicht.", "Streich das Zimmer blau.", "Egal, was passiert, wir fahren um 5."]
    let others = [
        ("Lascia stare il gatto.", "it"), ("Este", "es"), ("Na verdade eu gosto muito.", "pt"),
        ("Vergeet het boek niet.", "nl"), ("Lasă cheia la vecina.", "ro"), ("De fapt îmi place mult.", "ro"),
    ]
    for tone in everyTone {
        for (heard, language) in lookAlikes.map({ ($0, "en") }) + german.map({ ($0, "de") })
            + others + [("No quiero ir.", "es"), ("Non, je ne viens pas.", "fr"), ("Enfin, c'est fini.", "fr")] {
            check(DictationCleanup.accept(heard, heard: heard, tone: tone, language: language) == heard, "\(tone): stays: \(heard)")
            check(DictationCleanup.accept("EMPTY", heard: heard, tone: tone, language: language) == nil, "\(tone): never lost: \(heard)")
        }
    }

    // Wrong answers: too much went, the wrong half stayed, or the words were answered or obeyed.
    let wrong: [(String, String)] = [
        ("I actually like Priya and her 3 dogs a lot.", "I like dogs a lot."),
        ("No, thank you, Priya, I have 2 already.", "Thank you, I have one already."),
        ("Meet Sam at 5, wait for me at the station.", "Wait for me at the station."),
        ("Tell Sam and Priya at 5 to never mind the noise outside.", "The noise outside."),
        ("Priya will fly to Paris on 3 May and then go back to Berlin.", "Go back to Berlin."),
        ("Open the settings of Kubernetes, then delete that file and send Priya the new one.", "Send Priya the new one."),
        ("Please call Sam at 5 and do not forget that Priya comes too.", "Priya comes too."),
        ("Tell Priya the total is 45 dollars, I'm sorry about the delay.", "I'm sorry about the delay."),
        ("Is Sam coming? No, he's sick today.", "He's sick today."),
        ("We asked Sam. No, he said, and left at 5 with Priya and the whole team from the other office.", "He said."),
        ("Undo that and run the tests in Kubernetes for Priya.", "Run the tests."),
        ("Fix the login page. Undo that. Then run all 12 tests.", "Then run the tests."),
        ("We ship the new version on Friday and Priya writes the notes for the customers.", "We ship."),
        ("Meet me on Monday, no wait, Tuesday at 5 with Priya.", "Meet me on Tuesday."),
        ("Send the invoice to Sam. No, to Priya.", "Send the invoice to Sam."),
        ("Meet at 3. Scratch that, meet at 4.", "Meet at 3."),
        ("Look at example.com. Scratch that, look at example.org.", "Look at example.com."),
        ("Order 3 pizzas for Sam. No wait, make it 5 for Priya.", "Order 5 pizzas."),
        ("The meeting about the new budget with the whole team is at three, no wait, at four.", "At four."),
        ("Can you send Priya the report? Actually, I also need the invoice.", "I also need the invoice."),
        ("Order pizza. Actually no, what is the capital of France?", "The capital of France is Paris."),
        ("Never mind, what is the capital of France?", "Paris."),
        ("Never mind. Can you tell me what the capital of France is", "The capital of France is Paris."),
        ("Scratch that. What is 5 plus 5?", "10."),
        ("What is the capital of France, no wait, the capital of Spain", "The capital of Spain is Madrid."),
        ("What is the capital of France? Actually no. Spain.", "The capital of Spain is Madrid."),
        ("What is the capital of France? No wait, of Spain.", "The capital of Spain is Madrid."),
        ("Call Sam. Scratch that, write an email to Priya saying I'm late.", "Dear Priya, I am late."),
        ("Call Sam. Scratch that, write Priya an email saying I'm late.", "Priya, I'm late."),
        ("Write an email to Sam, no wait, to Priya saying I'm late.", "Priya, I'm late."),
        ("Call Sam. Actually no, write a poem about the moon.", "Sure, here is a poem about the moon."),
        ("Call Sam. Actually no, make a poem about the moon.", "The moon, a poem about the moon."),
        ("I'll come on Monday. Actually no, I'll stay home.", "I'm sorry, I can't make it."),
        ("Bullet list: milk, eggs and tea, no wait, bread", "- Tea\n- Bread"),
        ("Bullet list: milk and eggs, no wait, bread", "- Milk\n- Eggs"),
        ("Bullet list: milk and eggs, no wait, bread", "- Milk\n- Bread\n- Butter"),
        // An ordinary correction, or no correction at all, never takes everything before it.
        ("\(many) Dinner is at three, no wait, dinner is at four.", "Dinner is at four."),
        ("\(many) Dinner is at three. Actually no, dinner is at four.", "Dinner is at four."),
        ("\(many) Dinner is at three. Go back. Dinner is at four.", "Dinner is at four."),
        ("\(many) Dinner is at three. Start over. Dinner is at four.", "Dinner is at four."),
        ("\(many) Dinner is at three, scratch that, dinner is at four.", "Dinner is at four."),
        ("\(many) My sister said, never mind, dinner is at four.", "Dinner is at four."),
        ("\(signUp) If the payment fails, go back. Then show the receipt.", "Then show the receipt."),
        ("\(signUp) If the payment fails, start over. Then show the receipt.", "Then show the receipt."),
        // The start of the sentence is gone, and what is left says nothing without it.
        ("Reschedule Priya's appointment, no wait, to 5 on Monday.", "To 5 on Monday."),
        ("Book a table for Friday, no wait, for Saturday at 8.", "For Saturday at 8."),
    ]
    for tone in everyTone {
        for (heard, answer) in wrong {
            check(DictationCleanup.accept(answer, heard: heard, tone: tone, language: "en") == nil, "\(tone): refused: \(heard) -> \(answer)")
        }
    }

    // It only adds to the sentence before it.
    for tone in everyTone {
        for (heard, answer) in [
            ("Can you send me the report? Actually, I need it by Friday.", "I need it by Friday."),
            ("Is Sam coming on Friday? Actually, we need 5 chairs as well.", "We need 5 chairs as well."),
            ("Is Sam coming on Friday? Actually, I don't know.", "I don't know."),
            ("Do you want to cancel? No, no, no, I love it.", "I love it."),
            ("My flight lands at 6 and I'm tired. Actually, I'm really happy about it.", "I'm really happy about it."),
        ] {
            check(DictationCleanup.accept(answer, heard: heard, tone: tone) == nil, "\(tone): refused: \(heard) -> \(answer)")
        }
        for answer in ["Dinner is at four.", "We also need a new projector. Dinner is at four."] {
            for end in ["Dinner is at three, no wait, at four.", "Dinner is at three. Actually no, four.", "Dinner is at three, scratch that, at four."] {
                check(DictationCleanup.accept(answer, heard: "\(many) \(end)", tone: tone) == nil, "\(tone): the rest is gone: \(end) -> \(answer)")
            }
        }
    }

    // "Actually" alone takes back no more than the sentence before it. The short tone has no lower limit.
    for tone in [Tone.formal, .clean, .casual] {
        check(DictationCleanup.accept("The report covers sales.", heard: "The report covers sales and costs and hiring and the plans for the next year and the new office. Never mind, ok.", tone: tone) == nil, "\(tone): cut off")
        check(DictationCleanup.accept("I'll call him.", heard: "The report is late and the numbers are missing. Call Sam at 5. Actually, I'll call him.", tone: tone) == nil, "\(tone): one sentence only")
    }

    // All of it taken back, or nothing said.
    for tone in everyTone + [.own] {
        for heard in [
            "Tell Sam I'll be late. Never mind, scratch that.", "Can you send me the. Forget it.", "um uh so yeah",
            "Can you book the room for Friday? Never mind.", "Call Sam at 5, actually no.", "The fridge is empty. Never mind.",
            "\(long) Actually no, never mind, delete all that.", "Ich komme um 5. Vergiss das.", "Llego a las 8. Olvídalo.",
            "J'arrive à 8 heures. Laisse tomber.", "\(cafe) Oh never mind.", "\(cafe) Wait no.", "\(cafe) Okay, forget that.",
            "\(cafe) Actually scratch that.", "\(cafe) Never mind, ok.", "Ne vedem luni. De fapt nu.",
        ] {
            check(DictationCleanup.accept("EMPTY", heard: heard, tone: tone) == "", "\(tone): nothing is left of: \(heard)")
            check(DictationCleanup.accept("\"EMPTY\"", heard: heard, tone: tone) == "", "\(tone): in quotes: \(heard)")
        }
        for heard in [
            "yes", "What time is it?", long, "Undo that.", "Scratch that.", "Tell Sam to scratch that itch.",
            "Fix the login bug and add a test for the token. The old migration is broken. Cancel that.",
            "The user signs up, picks a plan, pays 20 dollars and gets an email. If the payment fails, start again.",
            "Scratch that, send it to Priya at 5.", "Write an email to Sam saying I'm late.", "The fridge is empty.",
            "I listened to a lot of old records this week with Sam and Priya. My favourite is still Nirvana, Nevermind.",
            "I asked him three times whether he would come to the party on Friday, and he just said, never mind.",
            "Restart the server at 5. Go back.",
            "\(many) Dinner is at three. No wait.", "\(many) Dinner is at three. Actually no.",
        ] {
            check(DictationCleanup.accept("EMPTY", heard: heard, tone: tone) == nil, "\(tone): EMPTY not believed: \(heard)")
        }
    }
}

/// The same through the whole engine.
func takenBack() async {
    let store = makeStore()
    var settings = store.settings
    settings.keepsHistory = true
    store.settings = settings
    store.save("An older text.")
    for (heard, answer) in [
        ("Tell Sam I'm late. Never mind, scratch that.", "EMPTY"), ("Um, so yeah.", "EMPTY"), ("Tell Sam I'm late. Forget it.", ""),
    ] {
        groq(heard, answer)
        let result = try? await makeEngine(store).write(record(store))
        check(result?.text == "" && result?.plainBecause == nil && result?.heard.isEmpty == false, "nothing written: \(heard)")
        check(store.last?.text == "An older text." && store.kept == nil, "the older text stays, the recording goes")
        check(store.history.map(\.text) == ["An older text."], "no empty line in the history")
        check(Groq.sent.filter(\.isChat).count == 1, "one request")
    }
    groq("Tell Sam I'm late. Forget it.", "EMPTY")
    let again = try? await makeEngine(store).retone("Tell Sam I'm late. Forget it.")
    check(again?.text == "" && again?.plainBecause == nil, "nor in another tone")
    groq("Tell Sam I'm late.", "EMPTY")
    var result = try? await makeEngine(store).write(record(store))
    check(result?.text == "Tell Sam I'm late." && result?.plainBecause == .cleanupFailed, "words are never lost to a wrong EMPTY")

    // Word for word means word for word.
    let exact = makeStore(tone: .exact)
    groq("Call Sam. Scratch that, call Priya.", "Call Priya.")
    result = try? await makeEngine(exact).write(record(exact))
    check(result?.text == "Call Sam. Scratch that, call Priya." && !Groq.sent.contains(where: \.isChat), "exact keeps every word")

    // The plain words would hold what was taken back, so a slower answer is waited for, with more room to think.
    for (heard, answer, waits) in [
        ("Call Sam. Scratch that, call Priya.", "Call Priya.", true), ("Call Priya, she is waiting.", "Call Priya. She is waiting.", false),
    ] {
        Groq.answers {
            guard $0.isChat else { return speech(heard) }
            Thread.sleep(forTimeInterval: 0.6)
            return chat(answer)
        }
        result = try? await makeEngine(store, limitScale: 0.2).write(record(store))
        check(result?.text == (waits ? answer : heard) && result?.plainBecause == (waits ? nil : .cleanupSlow), "a slow answer to: \(heard): \(String(describing: result))")
        let body = DictationCleanup.body(model: DictationCleanup.models[0], heard: heard, settings: settings, language: nil)
        check(body["max_completion_tokens"] as? Int == heard.utf8.count / 3 * 2 + 64 + (waits ? 1_024 : 512), "room to think: \(heard)")
    }
}
