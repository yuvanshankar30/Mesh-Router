import ExpoModulesCore
import UIKit

private final class WorkspaceTabBar: UITabBar {
  var onContentLayout: ((CGRect) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    // iOS 26.6 doesn't copy item identifiers onto its tab buttons; the bar holds no other controls.
    let identified = tabButtons(in: self) { $0.accessibilityIdentifier?.hasPrefix("workspace-tab-") == true }
    let candidates = identified.isEmpty ? tabButtons(in: self) { _ in true } : identified
    // Pressing a tab adds a magnified copy of the row for the glass lens, without identifiers.
    // Sizing compose from it leaves compose enlarged until the bar lays out again.
    // The copy is many points larger; the tolerance only absorbs conversion rounding.
    let buttons = candidates.filter {
      let size = convert($0.bounds, from: $0).size
      return abs(size.width - $0.bounds.width) < 1 && abs(size.height - $0.bounds.height) < 1
    }
    let row = buttons.reduce(CGRect.null) { $0.union(convert($1.bounds, from: $1)) }
    if !row.isNull { onContentLayout?(row) }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }

  private func tabButtons(in view: UIView, matching match: (UIView) -> Bool) -> [UIView] {
    view.subviews.filter { !$0.isHidden }.flatMap { subview in
      if subview is UIControl, match(subview) { return [subview] }
      return tabButtons(in: subview, matching: match)
    }
  }
}

/// A tab in the phone's own row: an icon, with a capsule behind it while it is chosen.
private final class PhoneTabButton: UIButton {
  let tab: String
  private let icon: UIImage?
  private let selectedIcon: UIImage?
  private let pill = CALayer()
  var pillWidth: CGFloat = 0 { didSet { setNeedsLayout() } }

  init(tab: String, icon: UIImage?, selectedIcon: UIImage?) {
    self.tab = tab
    self.icon = icon
    self.selectedIcon = selectedIcon
    super.init(frame: .zero)
    accessibilityIdentifier = "workspace-tab-\(tab)"
    showsLargeContentViewer = true
    scalesLargeContentImage = true
    largeContentImage = icon
    // The capsule follows the choice at once, as the icon does.
    pill.actions = [
      "backgroundColor": NSNull(), "bounds": NSNull(), "cornerRadius": NSNull(), "position": NSNull(),
    ]
    // UIButton adds its image view later, at the very back, which would put it under the pill.
    pill.zPosition = -1
    layer.insertSublayer(pill, at: 0)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func setLabel(_ label: String) {
    accessibilityLabel = label
    largeContentTitle = label
  }

  func setChosen(_ chosen: Bool, iconColor: UIColor, pillColor: UIColor) {
    setImage(chosen ? selectedIcon : icon, for: .normal)
    tintColor = iconColor
    pill.backgroundColor = chosen ? pillColor.cgColor : nil
    accessibilityTraits = chosen ? [.button, .selected] : .button
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    pill.frame = CGRect(x: (bounds.width - pillWidth) / 2, y: 0, width: pillWidth, height: bounds.height)
    pill.cornerRadius = bounds.height / 2
  }

  // At accessibility text sizes the system's large content viewer names the tab instead.
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer is UILongPressGestureRecognizer, UILargeContentViewerInteraction.isEnabled {
      return false
    }
    return super.gestureRecognizerShouldBegin(gestureRecognizer)
  }
}

/// Page colour that fades in from the view's top edge and is solid over the last `solidHeight` points.
private final class PhoneTabFade: UIView {
  private let gradient = CAGradientLayer()
  var color: UIColor = .systemBackground { didSet { updateColors() } }
  var solidHeight: CGFloat = 0 { didSet { setNeedsLayout() } }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    gradient.actions = [
      "bounds": NSNull(), "colors": NSNull(), "locations": NSNull(), "position": NSNull(),
    ]
    layer.addSublayer(gradient)
    updateColors()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    gradient.frame = bounds
    guard bounds.height > 0 else { return }
    let solidFrom = max(0, 1 - solidHeight / bounds.height)
    gradient.locations = [0, NSNumber(value: Double(solidFrom)), 1]
  }

  private func updateColors() {
    gradient.colors = [color.withAlphaComponent(0).cgColor, color.cgColor, color.cgColor]
  }
}

/// The tab's name, shown above it while a finger rests on it.
private final class PhoneTabBubble: UIView {
  let label = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    alpha = 0
    layer.cornerRadius = 12
    label.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .systemFont(ofSize: 13))
    label.adjustsFontForContentSizeCategory = true
    addSubview(label)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func sizeThatFits(_ size: CGSize) -> CGSize {
    let text = label.sizeThatFits(size)
    return CGSize(width: ceil(text.width) + 24, height: ceil(text.height) + 16)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    label.frame = bounds.insetBy(dx: 12, dy: 8)
  }
}

private let phoneTabRowHeight: CGFloat = 44

final class MeshSidebarTabBarView: ExpoView, UITabBarDelegate, UILargeContentViewerInteractionDelegate {
  let onSelectionChange = EventDispatcher()
  let onCompose = EventDispatcher()
  private let tabBar = WorkspaceTabBar()
  private let composeButton = UIButton(type: .system)
  private lazy var tabBarTrailing = tabBar.trailingAnchor.constraint(equalTo: trailingAnchor)
  private var itemsByTab: [String: UITabBarItem] = [:]
  private let phoneRow = UIStackView()
  private let phoneFade = PhoneTabFade()
  private let phoneBubble = PhoneTabBubble()
  private var phoneButtons: [PhoneTabButton] = []
  private lazy var phoneRowWidth = phoneRow.widthAnchor.constraint(equalToConstant: 0)
  private lazy var phoneRowBottom = phoneRow.bottomAnchor.constraint(equalTo: bottomAnchor)
  var tabs = ["threads", "pullRequests", "issues", "usage", "settings"] {
    didSet { if tabs != oldValue { updateItems() } }
  }
  var selectedTab = "threads" { didSet { updateSelection() } }
  var tabLabels: [String: String] = [:] {
    didSet {
      itemsByTab.forEach { tab, item in item.accessibilityLabel = tabLabels[tab] }
      phoneButtons.forEach { $0.setLabel(label(for: $0.tab)) }
    }
  }
  var selectedColor: UIColor = .label {
    didSet {
      tabBar.tintColor = selectedColor
      phoneBubble.label.textColor = selectedColor
      updateSelection()
    }
  }
  /// The phone draws its own row of icons without a plate; every other layout keeps the tab bar.
  var compact = false { didSet { if compact != oldValue { updateItems() } } }
  var idleColor: UIColor = .secondaryLabel { didSet { updateSelection() } }
  var pillColor: UIColor = .secondarySystemFill {
    didSet {
      phoneBubble.backgroundColor = pillColor
      updateSelection()
    }
  }
  var fadeColor: UIColor = .systemBackground { didSet { phoneFade.color = fadeColor } }
  var fades = false { didSet { phoneFade.isHidden = !(compact && fades) } }
  var tabPitch: CGFloat = 0 { didSet { layoutPhoneRow() } }
  var pillWidth: CGFloat = 0 { didSet { phoneButtons.forEach { $0.pillWidth = pillWidth } } }
  var tabBottom: CGFloat = 0 { didSet { layoutPhoneRow() } }
  var floating = false {
    didSet {
      tabBarTrailing.constant = showsCompose ? (floating ? -64 : -74) : 0
      tabBar.setNeedsLayout()
    }
  }
  var showsCompose = false {
    didSet {
      composeButton.isHidden = !showsCompose
      tabBarTrailing.constant = showsCompose ? (floating ? -64 : -74) : 0
      setNeedsLayout()
      // JS moves this view's edge by the same amount, so the bar keeps its frame and won't lay
      // itself out; compose is placed only from that layout.
      tabBar.setNeedsLayout()
    }
  }
  var composeLabel = "" {
    didSet { composeButton.accessibilityLabel = composeLabel }
  }
  var appearance = "light" {
    didSet { overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tabBar.itemPositioning = .fill
    // iPad's regular bar uses a compressed inline row even with fill positioning.
    // This floating sidebar control needs the same full-size items as a phone bar.
    if #available(iOS 17.0, *) {
      tabBar.traitOverrides.horizontalSizeClass = .compact
    }
    tabBar.delegate = self
    tabBar.tintColor = selectedColor
    tabBar.translatesAutoresizingMaskIntoConstraints = false
    phoneFade.translatesAutoresizingMaskIntoConstraints = false
    addSubview(phoneFade)
    addSubview(tabBar)
    NSLayoutConstraint.activate([
      tabBar.leadingAnchor.constraint(equalTo: leadingAnchor),
      tabBarTrailing,
      tabBar.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    // UIKit's floating row changes with window geometry. Follow its laid-out items
    // instead of estimating their position from a second set of safe-area updates.
    tabBar.onContentLayout = { [weak self] frame in self?.layoutCompose(alongside: frame) }
    composeButton.addAction(UIAction { [weak self] _ in self?.onCompose() }, for: .touchUpInside)
    composeButton.isHidden = true
    addSubview(composeButton)
    configureCompose()
    configurePhoneRow()
    updateItems()
  }

  private func configurePhoneRow() {
    phoneRow.axis = .horizontal
    phoneRow.distribution = .fillEqually
    phoneRow.accessibilityTraits = .tabBar
    phoneRow.addInteraction(UILargeContentViewerInteraction(delegate: self))
    phoneRow.translatesAutoresizingMaskIntoConstraints = false
    addSubview(phoneRow)
    phoneBubble.label.textColor = selectedColor
    phoneBubble.backgroundColor = pillColor
    addSubview(phoneBubble)
    NSLayoutConstraint.activate([
      phoneFade.leadingAnchor.constraint(equalTo: leadingAnchor),
      phoneFade.trailingAnchor.constraint(equalTo: trailingAnchor),
      phoneFade.topAnchor.constraint(equalTo: topAnchor),
      phoneFade.bottomAnchor.constraint(equalTo: bottomAnchor),
      phoneRow.centerXAnchor.constraint(equalTo: centerXAnchor),
      phoneRow.heightAnchor.constraint(equalToConstant: phoneTabRowHeight),
      phoneRowWidth,
      phoneRowBottom,
    ])
  }

  private func configureCompose() {
    var configuration: UIButton.Configuration
    if #available(iOS 26.0, *) {
      configuration = .glass()
    } else {
      configuration = .gray()
    }
    configuration.cornerStyle = .capsule
    configuration.baseForegroundColor = .label
    configuration.image = tabIcon(UIImage(systemName: "square.and.pencil"))
    composeButton.configuration = configuration
  }

  private static let symbols = [
    "threads": "text.bubble", "dictation": "waveform", "workflows": "point.3.connected.trianglepath.dotted",
    "usage": "chart.bar.xaxis", "settings": "gearshape",
  ]
  private static let bundledIcons = ["pullRequests": "pull-request", "issues": "issue"]

  /// A tab this view does not know still gets an icon: leaving it out would lose its screen.
  private func icon(for tab: String) -> UIImage? {
    if let name = Self.bundledIcons[tab],
      let url = Bundle(for: Self.self).url(forResource: "MeshNativeControlIcons", withExtension: "bundle"),
      let image = UIImage(named: name, in: Bundle(url: url), compatibleWith: nil)
    {
      return image.withRenderingMode(.alwaysTemplate)
    }
    return UIImage(systemName: Self.symbols[tab] ?? "circle")
  }

  private func selectedIcon(for tab: String) -> UIImage? {
    tab == "threads" ? UIImage(systemName: "text.bubble.fill") : icon(for: tab)
  }

  private func label(for tab: String) -> String {
    tabLabels[tab] ?? tab
  }

  private func barItem(for tab: String) -> UITabBarItem {
    if let item = itemsByTab[tab] { return item }
    let item = UITabBarItem(title: nil, image: tabIcon(icon(for: tab)), tag: 0)
    item.accessibilityIdentifier = "workspace-tab-\(tab)"
    item.accessibilityLabel = tabLabels[tab]
    item.selectedImage = tabIcon(selectedIcon(for: tab))
    itemsByTab[tab] = item
    return item
  }

  private func phoneButton(for tab: String) -> PhoneTabButton {
    let button = PhoneTabButton(
      tab: tab,
      icon: tabIcon(icon(for: tab), box: 20, glyph: 20),
      selectedIcon: tabIcon(selectedIcon(for: tab), box: 20, glyph: 20))
    button.setLabel(label(for: tab))
    button.pillWidth = pillWidth
    button.addAction(UIAction { [weak self] _ in self?.choose(tab) }, for: .touchUpInside)
    button.addGestureRecognizer(
      UILongPressGestureRecognizer(target: self, action: #selector(showPhoneTabName(_:))))
    return button
  }

  private func updateItems() {
    tabBar.isHidden = compact
    phoneRow.isHidden = !compact
    phoneFade.isHidden = !(compact && fades)
    phoneBubble.alpha = 0
    phoneButtons.forEach { $0.removeFromSuperview() }
    phoneButtons = compact ? tabs.map { phoneButton(for: $0) } : []
    phoneButtons.forEach { phoneRow.addArrangedSubview($0) }
    tabBar.items = compact ? [] : tabs.enumerated().map { index, tab in
      let item = barItem(for: tab)
      item.tag = index
      return item
    }
    layoutPhoneRow()
    updateSelection()
  }

  private func layoutPhoneRow() {
    phoneRowWidth.constant = tabPitch * CGFloat(phoneButtons.count)
    phoneRowBottom.constant = -tabBottom
    phoneFade.solidHeight = tabBottom + phoneTabRowHeight
  }

  private func choose(_ tab: String) {
    selectedTab = tab
    onSelectionChange(["tab": tab])
  }

  @objc private func showPhoneTabName(_ press: UILongPressGestureRecognizer) {
    guard let button = press.view as? PhoneTabButton else { return }
    switch press.state {
    case .began:
      phoneBubble.label.text = label(for: button.tab)
      let size = phoneBubble.sizeThatFits(bounds.size)
      let top = convert(CGPoint(x: button.bounds.midX, y: button.bounds.minY), from: button)
      let x = max(8, min(top.x - size.width / 2, bounds.width - size.width - 8))
      phoneBubble.frame = CGRect(x: x, y: top.y - 8 - size.height, width: size.width, height: size.height)
      UIView.animate(withDuration: 0.15) { self.phoneBubble.alpha = 1 }
    case .ended, .cancelled, .failed:
      UIView.animate(withDuration: 0.15) { self.phoneBubble.alpha = 0 }
    default:
      break
    }
  }

  func largeContentViewerInteraction(
    _ interaction: UILargeContentViewerInteraction, didEndOn item: UILargeContentViewerItem?, at point: CGPoint
  ) {
    if let button = item as? PhoneTabButton { choose(button.tab) }
  }

  private func layoutCompose(alongside frame: CGRect) {
    guard showsCompose, frame.height > 0 else { return }
    let row = convert(frame, from: tabBar)
    let size = row.height + 8
    composeButton.frame = CGRect(x: row.maxX + 16, y: row.midY - size / 2, width: size, height: size)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if compact {
      // The fade and the empty sides of the row let touches through to the page.
      return phoneRow.hitTest(convert(point, to: phoneRow), with: event) as? PhoneTabButton
    }
    if showsCompose, let target = composeButton.hitTest(convert(point, to: composeButton), with: event) {
      return target
    }
    return tabBar.hitTest(convert(point, to: tabBar), with: event)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateSelection()
  }

  // Give symbols and bitmap assets the same image box; UIKit otherwise scales symbols independently.
  private func tabIcon(_ image: UIImage?, box: CGFloat = 28, glyph: CGFloat = 24) -> UIImage? {
    guard let image else { return nil }
    let canvas = CGSize(width: box, height: box)
    let scale = min(glyph / image.size.width, glyph / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return UIGraphicsImageRenderer(size: canvas).image { _ in
      image.draw(in: CGRect(x: (canvas.width - size.width) / 2, y: (canvas.height - size.height) / 2, width: size.width, height: size.height))
    }.withRenderingMode(.alwaysTemplate)
  }

  private func updateSelection() {
    phoneButtons.forEach {
      let chosen = $0.tab == selectedTab
      $0.setChosen(chosen, iconColor: chosen ? selectedColor : idleColor, pillColor: pillColor)
    }
    guard let item = itemsByTab[selectedTab], tabBar.items?.contains(item) == true else { return }
    guard tabBar.selectedItem !== item else { return }
    tabBar.selectedItem = item
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard tabs.indices.contains(item.tag) else { return }
    onSelectionChange(["tab": tabs[item.tag]])
  }
}
