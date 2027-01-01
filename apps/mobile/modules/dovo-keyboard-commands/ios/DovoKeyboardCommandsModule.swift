import ExpoModulesCore
import UIKit
import WebKit

public final class DovoKeyboardCommandsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DovoKeyboardCommands")
    View(DovoKeyboardCommandsView.self) {
      Prop("enabledCommands") { (view: DovoKeyboardCommandsView, commands: [String]) in
        view.enabledCommands = Set(commands)
      }
      Events("onCommand", "onJump", "onJumpHold")
    }
  }
}

public final class DovoKeyboardCommandsView: ExpoView {
  let onCommand = EventDispatcher()
  let onJump = EventDispatcher()
  let onJumpHold = EventDispatcher()
  var enabledCommands = Set<String>()
  private var heldModifiers = Set<UIKeyboardHIDUsage>()
  private let emptyInputView = UIView(frame: .zero)

  public override var canBecomeFirstResponder: Bool { true }
  // UIKit also queries ancestors for a custom input view. Returning our empty
  // keyboard while a child terminal is focused suppresses its system keyboard.
  public override var inputView: UIView? { isFirstResponder ? emptyInputView : nil }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    inputAssistantItem.leadingBarButtonGroups = []
    inputAssistantItem.trailingBarButtonGroups = []
    for name in [UITextView.textDidEndEditingNotification, UITextField.textDidEndEditingNotification, UIApplication.didBecomeActiveNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(reclaimResponder), name: name, object: nil)
    }
    // Cmd+Tab leaves the app without a key up event.
    NotificationCenter.default.addObserver(self, selector: #selector(releaseModifiers), name: UIApplication.willResignActiveNotification, object: nil)
  }

  deinit { NotificationCenter.default.removeObserver(self) }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    reclaimResponder()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    reclaimResponder()
  }

  @objc private func reclaimResponder() {
    DispatchQueue.main.async { [weak self] in
      guard let self, let window = self.window, window.isKeyWindow,
        window.rootViewController?.presentedViewController == nil,
        window.dovoFirstResponder == nil else { return }
      self.becomeFirstResponder()
    }
  }

  public override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    setModifiers(heldModifiers.union(jumpModifiers(in: presses)))
    super.pressesBegan(presses, with: event)
  }

  public override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    setModifiers(heldModifiers.subtracting(jumpModifiers(in: presses)))
    super.pressesEnded(presses, with: event)
  }

  public override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    setModifiers(heldModifiers.subtracting(jumpModifiers(in: presses)))
    super.pressesCancelled(presses, with: event)
  }

  private func jumpModifiers(in presses: Set<UIPress>) -> Set<UIKeyboardHIDUsage> {
    let modifiers: Set<UIKeyboardHIDUsage> = [.keyboardLeftGUI, .keyboardRightGUI, .keyboardLeftControl, .keyboardRightControl]
    return Set(presses.compactMap { $0.key?.keyCode }).intersection(modifiers)
  }

  private func setModifiers(_ next: Set<UIKeyboardHIDUsage>) {
    let changed = next.isEmpty != heldModifiers.isEmpty
    heldModifiers = next
    if changed && (next.isEmpty || enabledCommands.contains("jump")) {
      onJumpHold(["held": !next.isEmpty])
    }
  }

  @objc private func releaseModifiers() { setModifiers([]) }

  public override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    guard let window, window.isKeyWindow,
      window.rootViewController?.presentedViewController == nil else { return false }
    if let responder = window.dovoFirstResponder, responder !== self {
      // Digits with Cmd or Ctrl type nothing, so they can leave the composer.
      if responder is UITextInput && action != #selector(jump(_:)) { return false }
      if let view = responder as? UIView {
        var ancestor: UIView? = view
        while let current = ancestor {
          if current is WKWebView { return false }
          ancestor = current.superview
        }
      }
    }
    return super.canPerformAction(action, withSender: sender)
  }

  public override var keyCommands: [UIKeyCommand]? {
    [
      command("search", input: "f", action: #selector(search), title: "Search threads"),
      command("newThread", input: "n", action: #selector(newThread), title: "New thread"),
      command("back", input: "[", action: #selector(back), title: "Back"),
    ].compactMap { $0 } + jumpCommands
  }

  private var jumpCommands: [UIKeyCommand] {
    guard enabledCommands.contains("jump") else { return [] }
    return (1...9).flatMap { number in
      [UIKeyModifierFlags.command, .control].map { modifier in
        let jump = UIKeyCommand(input: String(number), modifierFlags: modifier, action: #selector(jump(_:)))
        // iPadOS lists titled commands when Cmd is held. Title one of the two equal shortcuts.
        if modifier == .command { jump.discoverabilityTitle = "Open thread \(number)" }
        return jump
      }
    }
  }

  private func command(_ identifier: String, input: String, action: Selector, title: String) -> UIKeyCommand? {
    guard enabledCommands.contains(identifier) else { return nil }
    let result = UIKeyCommand(input: input, modifierFlags: .command, action: action)
    result.discoverabilityTitle = title
    return result
  }

  @objc private func search() { onCommand(["command": "search"]) }
  @objc private func newThread() { onCommand(["command": "newThread"]) }
  @objc private func back() { onCommand(["command": "back"]) }
  @objc private func jump(_ sender: UIKeyCommand) {
    guard let number = sender.input.flatMap(Int.init) else { return }
    onJump(["number": number])
  }
}

private extension UIView {
  var dovoFirstResponder: UIResponder? {
    if isFirstResponder { return self }
    for subview in subviews {
      if let responder = subview.dovoFirstResponder { return responder }
    }
    return nil
  }
}
