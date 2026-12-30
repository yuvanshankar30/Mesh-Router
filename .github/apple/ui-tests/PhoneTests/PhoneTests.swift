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
    try picture("welcome")
    tap(app.buttons["Add a computer"])
    type(environment["ADDRESS"]!, into: app.textFields["Address"])
    try picture("add-computer")
    type(environment["CODE"]!, into: app.textFields["Code"])
    tap(app.navigationBars["Add environment"].buttons["Add environment"])
    see(chat)
  }

  func testChat() throws {
    tap(chat)
    see(app.navigationBars[environment["CHAT"]!])
    see(app.buttons["Copy message"])
    try picture("chat")
    tap(app.buttons["Back"])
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
    tap(app.buttons["Terminal"])
    tap(text(containing: "Open new terminal"))
    see(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 't3-terminal-'")).firstMatch)
    // The terminal has no text field that a test can find, so press the keys.
    for key in "uname" { tap(app.keyboards.keys[String(key)]) }
    tap(app.keyboards.buttons["Send"])
    var words = ""
    for _ in 1...20 where !words.contains("Darwin") {
      sleep(1)
      words = try wordsOnScreen()
    }
    try picture("terminal")
    XCTAssert(words.contains("Darwin"), "The terminal shows: \(words)")
  }

  /// The main screens, to look at. iOS itself checks for what a person would miss: cut-off words,
  /// buttons that VoiceOver can't name, and buttons too small to tap.
  func testLooks() throws {
    see(chat)
    try look("chats")
    tap(chat)
    see(app.buttons["Open localhost:\(environment["PAGE_PORT"]!)"])
    try look("chat")
    tap(app.buttons["Back"])
    tap(app.buttons["New chat"])
    see(app.textViews["Ask anything"])
    try look("new-chat")
    app.terminate()
    app.launch()
    for (tab, name) in [("PRs", "pull-requests"), ("Usage", "usage"), ("Dictation", "dictation"), ("Settings", "settings")] {
      tap(app.tabBars.buttons[tab])
      sleep(1)
      try look(name)
    }
    for row in ["Environments", "Appearance"] {
      tap(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", row)).firstMatch)
      see(app.navigationBars[row])
      sleep(1)
      try look(row.lowercased())
      tap(app.buttons["Back"])
    }
  }

  private func look(_ name: String) throws {
    try picture(name)
    var problems: [String] = []
    try app.performAccessibilityAudit(for: [.textClipped, .sufficientElementDescription, .hitRegion]) { issue in
      problems.append("\(issue.compactDescription): \(issue.element?.label ?? "?") \(issue.element?.frame ?? .zero)")
      return true
    }
    print("AUDIT", name, problems)
  }

  /// A page that runs on the computer opens here, and its button works.
  func testLocalhostPage() throws {
    tap(chat)
    tap(app.buttons["Open localhost:\(environment["PAGE_PORT"]!)"])
    tap(app.webViews.buttons["Tap me"])
    see(app.webViews.staticTexts["Button works"])
    try picture("localhost")
    tap(app.buttons["Close browser"])
    see(app.navigationBars[environment["CHAT"]!])
  }

  // MARK: - Steps

  private var chat: XCUIElement { text(containing: environment["CHAT"]!) }

  private func text(containing words: String) -> XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  private func see(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssert(element.waitForExistence(timeout: 60), "\(element) is not there", file: file, line: line)
  }

  private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    see(element, file: file, line: line)
    element.tap()
  }

  private func type(_ words: String, into field: XCUIElement) {
    tap(field)
    field.typeText(words)
  }

  /// Reads the screen as a person does, for the terminal, which draws its own letters.
  private func wordsOnScreen() throws -> String {
    let request = VNRecognizeTextRequest()
    try VNImageRequestHandler(cgImage: XCUIScreen.main.screenshot().image.cgImage!).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
  }

  private func picture(_ name: String) throws {
    let file = "\(environment["SHOTS"]!)/\(environment["LOOK"]!)-\(name).png"
    try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: file))
  }
}
