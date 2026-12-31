import Vision
import XCTest

/// Run by ../../phone-tests.sh, which starts the simulator, the app and a made-up computer.
final class PhoneTests: XCTestCase {
  private let environment = ProcessInfo.processInfo.environment
  private lazy var app = XCUIApplication(bundleIdentifier: environment["APP"]!)

  override func setUp() {
    continueAfterFailure = false
    app.launch()
  }

  /// From the first screen to the chats on the computer, with no website or account.
  func testAddComputer() throws {
    see(app.staticTexts["Welcome to MeshRouter"])
    try read("Welcome to MeshRouter")
    try picture("welcome")
    let address = app.textFields["Address"]
    tap(app.buttons["Add a computer"], until: address)
    type(environment["ADDRESS"]!, into: address)
    try picture("add-computer")
    type(environment["CODE"]!, into: app.textFields["Code"])
    tap(app.navigationBars["Add computer"].buttons["Add computer"])
    see(chat)
  }

  func testChat() throws {
    tap(chat)
    see(app.navigationBars[environment["CHAT"]!])
    see(app.buttons["Copy message"])
    try picture("chat")
    tap(back)
    see(app.navigationBars["Chats"])
  }

  /// The made-up agent answers for minutes, so the answer can be seen arriving and then stopped.
  func testSendMessage() throws {
    tap(text(containing: "Fix the login form"))
    type("Hello from the phone", into: app.textViews["Ask anything"])
    tap(app.buttons["Send"])
    see(text(containing: "Hello from the phone"))
    see(text(containing: "Step 2: the next part"))
    try picture("answer")
    tap(app.buttons["Stop agent"])
    tap(app.alerts["Stop agent?"].buttons["Stop"])
    XCTAssert(app.buttons["Stop agent"].waitForNonExistence(timeout: 30), "The agent did not stop")
  }

  /// "uname" is answered with "Darwin", so the word on the screen shows that the command ran.
  func testTerminal() throws {
    tap(chat)
    tap(app.buttons["More actions"])
    // The menu changes when the computer answers, and a tap at that moment opens nothing.
    tap(app.buttons["Terminal"], until: text(containing: "Open new terminal"))
    tap(text(containing: "Open new terminal"))
    see(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'mesh-terminal-'")).firstMatch)
    // The terminal has no text field that a test can find, so press the keys.
    for key in "uname" { tap(app.keyboards.keys[String(key)]) }
    tap(app.keyboards.buttons["Send"])
    try read("Darwin")
    try picture("terminal")
  }

  /// A row says in words what its colours and marks show.
  func testChatRows() throws {
    see(row(environment["CHANGED_CHAT"]!, saying: "31 lines added, 4 removed by this chat"))
    see(row(environment["FAILED_CHAT"]!, saying: "Failed"))
    see(chat)
    XCTAssertFalse(chat.label.contains("lines added"), chat.label)
  }

  func testListControls() throws {
    let changed = environment["CHANGED_CHAT"]!
    see(row(changed))
    tap(app.buttons["workspace-more"])
    for title in ["Projects", "Group by project"] { see(app.buttons[title]) }
    // On a busy Mac the menu can close when the bar behind it changes. Like a person, open it again.
    if !app.buttons["Select chats"].exists { tap(app.buttons["workspace-more"], until: app.buttons["Select chats"]) }
    tap(app.buttons["Select chats"])
    wait(for: row(changed), until: "value CONTAINS ', unchecked'")
    tap(row(changed))
    wait(for: row(changed), until: "value CONTAINS ', checked'")
    tap(app.buttons["Done"])
    see(app.buttons["start-session"])

    // Not app.buttons: iOS files whatever opens a menu under "other".
    tap(app.descendants(matching: .any)[environment["COMPUTER"]!].firstMatch)
    tap(app.buttons["Manage computers"])
    see(app.navigationBars["Computers"])
    tap(back)

    tap(tab("threads"))
    tap(app.buttons["workspace-search"])
    type(changed, into: app.searchFields.firstMatch)
    see(row(changed))
    XCTAssert(chat.waitForNonExistence(timeout: 120), "The search still shows another chat")
    // The button that opened the search closes it. The start field and the tabs come back with it.
    tap(app.buttons["workspace-search"])
    see(app.buttons["start-session"])
    see(tab("threads"))
    see(chat)
  }

  func testEveryTab() throws {
    see(chat)
    for (id, title, large) in [
      ("pullRequests", "PRs", "Pull requests"), ("dictation", "Dictation", "Dictation"),
      ("usage", "Usage", "Usage"), ("settings", "Settings", "Settings"), ("threads", "Chats", "Chats"),
    ] {
      tap(tab(id))
      wait(for: tab(id), until: "selected == true")
      see(app.navigationBars[title])
      // The large title at the top of the page, not the small one in the bar.
      see(app.scrollViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", large)).firstMatch)
      see(id == "threads" ? app.buttons["start-session"] : app.navigationBars[title].buttons["New chat"])
    }
  }

  /// The main screens, to look at. iOS itself checks for what a person would miss: cut-off words,
  /// buttons that VoiceOver can't name, and buttons too small to tap.
  func testLooks() throws {
    see(chat)
    try look("chats")
    tap(chat)
    see(app.buttons["Open localhost:\(environment["PAGE_PORT"]!)"])
    try look("chat")
    tap(back)
    tap(app.buttons["start-session"])
    see(app.textViews["Ask anything"])
    try look("new-chat")
    tap(back)
    tap(tab("usage"))
    // Asked once: the computer remembers the answer for the next looks.
    let refuse = app.buttons["Don't allow"]
    if refuse.waitForExistence(timeout: 15) {
      try look("usage-access")
      tap(refuse)
    }
    see(text(containing: "5-hour"))
    try look("usage")
    for (id, words, name) in [
      ("pullRequests", "No matching pull requests", "pull-requests"), ("dictation", "Groq key", "dictation"),
      ("settings", "Notifications", "settings"),
    ] {
      tap(tab(id))
      see(text(containing: words))
      try look(name)
    }
    for row in ["Computers", "Appearance"] {
      tap(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", row)).firstMatch)
      see(app.navigationBars[row])
      try look(row.lowercased())
      tap(back)
    }
    tap(tab("threads"))
    see(app.buttons["start-session"])
    app.swipeUp()
    try look("chats-scrolled")
    tap(app.buttons["workspace-search"])
    type(environment["CHANGED_CHAT"]!, into: app.searchFields.firstMatch)
    app.searchFields.firstMatch.typeText("\n")  // Puts the keyboard away.
    see(row(environment["CHANGED_CHAT"]!))
    try look("search")
  }

  private func look(_ name: String) throws {
    sleep(1)  // Until the screen has stopped moving.
    try picture(name)
    var problems = try audit()
    // Something may still have been arriving. What is wrong with the finished screen stays wrong.
    if !problems.isEmpty {
      sleep(3)
      problems = try audit()
    }
    XCTAssertEqual(problems, [], "on \(name)")
  }

  private func audit() throws -> [String] {
    var problems: [String] = []
    try app.performAccessibilityAudit(for: [.textClipped, .sufficientElementDescription, .hitRegion]) { issue in
      // One without a place on the screen is already gone. A row that only holds buttons needs no
      // name: VoiceOver goes to the buttons.
      if let element = issue.element, !element.frame.isEmpty,
        issue.auditType != .sufficientElementDescription || element.buttons.count == 0
      {
        problems.append("\(issue.compactDescription): \(element.label) \(element.frame)")
      }
      return true
    }
    return problems
  }

  /// A page that runs on the computer opens here, and its button works.
  func testLocalhostPage() throws {
    tap(chat)
    tap(app.buttons["Open localhost:\(environment["PAGE_PORT"]!)"])
    // A computer too busy to list its pages at that moment makes the app ask first.
    let ask = app.buttons["Open port \(environment["PAGE_PORT"]!)"]
    if ask.waitForExistence(timeout: 10) { tap(ask) }
    tap(app.webViews.buttons["Tap me"])
    see(app.webViews.staticTexts["Button works"])
    try picture("localhost")
    tap(app.buttons["Close browser"])
    see(app.navigationBars[environment["CHAT"]!])
  }

  // MARK: - Steps

  private var chat: XCUIElement { text(containing: environment["CHAT"]!) }

  /// iOS 26 names it after the screen it goes to, iOS 27 calls it Back.
  private var back: XCUIElement {
    app.buttons.matching(NSPredicate(format: "identifier == 'BackButton' OR label == 'Back'")).firstMatch
  }

  private func text(containing words: String) -> XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  /// A chat in the list. Its label starts with its title and goes on with its state.
  private func row(_ title: String, saying words: String = "") -> XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", title, words.isEmpty ? title : words))
      .firstMatch
  }

  private func tab(_ id: String) -> XCUIElement {
    app.descendants(matching: .any)["workspace-tab-\(id)"].firstMatch
  }

  private func wait(
    for element: XCUIElement, until condition: String, file: StaticString = #filePath, line: UInt = #line
  ) {
    see(element, file: file, line: line)
    let met = expectation(for: NSPredicate(format: condition), evaluatedWith: element)
    XCTAssertEqual(
      XCTWaiter.wait(for: [met], timeout: 120), .completed, "\(element) is not: \(condition)", file: file, line: line)
  }

  /// Long, because GitHub's small Macs can take a minute for what takes a second here.
  private func see(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssert(element.waitForExistence(timeout: 180), "\(element) is not there", file: file, line: line)
  }

  private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    see(element, file: file, line: line)
    // Until it has stopped moving. One that is further down is never hittable: tap() scrolls to it.
    let ready = expectation(for: NSPredicate(format: "hittable == true AND enabled == true"), evaluatedWith: element)
    _ = XCTWaiter.wait(for: [ready], timeout: 5)
    element.tap()
  }

  /// A busy Mac can lose a tap while the app is still starting. Like a person, tap again.
  private func tap(_ element: XCUIElement, until next: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    for _ in 1...3 {
      tap(element, file: file, line: line)
      if next.waitForExistence(timeout: 15) { return }
    }
    see(next, file: file, line: line)
  }

  /// On a busy Mac the first letters can get lost while the keyboard comes up, so look and type again.
  private func type(_ words: String, into field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    tap(field, file: file, line: line)
    see(app.keyboards.firstMatch, file: file, line: line)
    for _ in 1...3 {
      field.typeText(words)
      let typed = field.value as? String ?? ""
      if typed == words { return }
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed.count))
    }
    XCTFail("\(field) does not take \"\(words)\"", file: file, line: line)
  }

  /// Reads the screen as a person does. For the terminal, which draws its own letters, and to know
  /// that words are really on the screen.
  private func read(_ words: String, file: StaticString = #filePath, line: UInt = #line) throws {
    var found = ""
    for _ in 1...20 {
      let request = VNRecognizeTextRequest()
      try VNImageRequestHandler(cgImage: XCUIScreen.main.screenshot().image.cgImage!).perform([request])
      found = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
      if found.contains(words) { return }
      sleep(1)
    }
    XCTFail("\"\(words)\" is not on the screen, which says: \(found)", file: file, line: line)
  }

  private func picture(_ name: String) throws {
    let file = "\(environment["SHOTS"]!)/\(environment["LOOK"]!)-\(name).png"
    try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: file))
  }
}
