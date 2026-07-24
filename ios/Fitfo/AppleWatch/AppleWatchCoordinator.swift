import Foundation
import WatchConnectivity

extension Notification.Name {
  static let fitFoAppleWatchEvent = Notification.Name("FitFoAppleWatchEvent")
}

final class AppleWatchCoordinator: NSObject {
  static let shared = AppleWatchCoordinator()

  private let session = WCSession.default
  private(set) var isActivated = false
  /// Latest workout snapshot from JS — kept until the workout clears.
  private var latestSnapshot: [String: Any]?

  /// Commands received before React Native attaches its listener. WCSession
  /// marks queued userInfo transfers as delivered the moment the delegate runs,
  /// so dropping them here would lose watch-side set logs forever.
  private var pendingCommandEvents: [[String: Any]] = []
  private var isDeliveryActive = false
  private static let pendingCommandLimit = 64

  private override init() {
    super.init()
  }

  /// Called by the RN module when JS starts/stops observing. Buffered commands
  /// drain in arrival order once delivery goes active.
  func setDeliveryActive(_ active: Bool) {
    DispatchQueue.main.async {
      self.isDeliveryActive = active
      guard active, !self.pendingCommandEvents.isEmpty else { return }
      let queued = self.pendingCommandEvents
      self.pendingCommandEvents = []
      for event in queued {
        NotificationCenter.default.post(
          name: .fitFoAppleWatchEvent,
          object: nil,
          userInfo: ["event": event]
        )
      }
    }
  }

  /// Emits an event to JS; `durable` events are buffered while JS is detached.
  private func emit(_ event: [String: Any], durable: Bool = false) {
    DispatchQueue.main.async {
      if self.isDeliveryActive || !durable {
        NotificationCenter.default.post(
          name: .fitFoAppleWatchEvent,
          object: nil,
          userInfo: ["event": event]
        )
        return
      }
      self.pendingCommandEvents.append(event)
      if self.pendingCommandEvents.count > Self.pendingCommandLimit {
        self.pendingCommandEvents.removeFirst()
      }
    }
  }

  func start() {
    guard WCSession.isSupported(), session.activationState != .activated else {
      isActivated = session.activationState == .activated
      return
    }
    session.delegate = self
    session.activate()
  }

  var status: [String: Any] {
    let activated = session.activationState == .activated
    return [
      "supported": WCSession.isSupported(),
      "activated": activated,
      "paired": activated ? session.isPaired : false,
      "installed": activated ? session.isWatchAppInstalled : false,
      "reachable": activated ? session.isReachable : false,
    ]
  }

  func updateSnapshot(_ snapshot: [String: Any]) throws -> Bool {
    start()
    latestSnapshot = snapshot
    return try pushLatestSnapshot()
  }

  @discardableResult
  private func pushLatestSnapshot() throws -> Bool {
    guard let snapshot = latestSnapshot else { return true }
    guard session.activationState == .activated,
          session.isPaired,
          session.isWatchAppInstalled
    else { return false }

    let envelope: [String: Any] = [
      "kind": "snapshot",
      "snapshot": snapshot,
    ]
    // Durable latest state for when the watch app launches or reconnects.
    try session.updateApplicationContext(envelope)
    // Immediate delivery over Bluetooth / Wi-Fi when both apps are active.
    if session.isReachable {
      session.sendMessage(
        envelope,
        replyHandler: nil,
        errorHandler: { _ in }
      )
    }
    return true
  }

  func clearWorkout(sessionId: String, reason: String?) throws {
    start()
    latestSnapshot = nil
    guard session.activationState == .activated else { return }
    var context: [String: Any] = [
      "kind": "clear",
      "sessionId": sessionId,
    ]
    if let reason { context["reason"] = reason }
    try session.updateApplicationContext(context)
    if session.isReachable {
      session.sendMessage(
        context,
        replyHandler: nil,
        errorHandler: { _ in }
      )
    }
  }

  func acknowledge(messageId: String, revision: Int) {
    guard session.isReachable else { return }
    session.sendMessage(
      [
        "kind": "acknowledgement",
        "messageId": messageId,
        "revision": revision,
      ],
      replyHandler: nil,
      errorHandler: { _ in }
    )
    // Nudge the watch with the authoritative snapshot right after applying.
    try? pushLatestSnapshot()
  }

  private func receive(_ message: [String: Any]) {
    guard let kind = message["kind"] as? String else { return }
    if kind == "metrics", let metrics = message["metrics"] as? [String: Any] {
      emit(["kind": "metrics", "metrics": metrics])
      return
    }
    guard kind == "command",
          let command = message["command"] as? [String: Any]
    else { return }
    // Durable: a set logged while the phone app was dead must survive until
    // JS attaches its listener.
    emit(["kind": "command", "command": command], durable: true)
  }

  private func postStatusEvent() {
    emit([
      "kind": "activation",
      "activated": session.activationState == .activated,
      "paired": session.activationState == .activated ? session.isPaired : false,
      "installed": session.activationState == .activated ? session.isWatchAppInstalled : false,
    ])
    if session.activationState == .activated {
      try? pushLatestSnapshot()
    }
  }
}

extension AppleWatchCoordinator: WCSessionDelegate {
  func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    isActivated = activationState == .activated
    postStatusEvent()
    if let error {
      emit([
        "kind": "error",
        "code": "activation_failed",
        "message": error.localizedDescription,
      ])
    }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {
    isActivated = false
    postStatusEvent()
  }

  func sessionDidDeactivate(_ session: WCSession) {
    isActivated = false
    session.activate()
    postStatusEvent()
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    emit(["kind": "reachability", "reachable": session.isReachable])
    if session.isReachable {
      try? pushLatestSnapshot()
    }
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    receive(message)
  }

  func session(
    _ session: WCSession,
    didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
    receive(message)
    replyHandler(["accepted": true])
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    receive(userInfo)
  }
}
