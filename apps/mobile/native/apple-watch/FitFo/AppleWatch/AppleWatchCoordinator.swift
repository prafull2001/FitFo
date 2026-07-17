import Foundation
import WatchConnectivity

extension Notification.Name {
  static let fitFoAppleWatchEvent = Notification.Name("FitFoAppleWatchEvent")
}

final class AppleWatchCoordinator: NSObject {
  static let shared = AppleWatchCoordinator()

  private let session = WCSession.default
  private(set) var isActivated = false

  private override init() {
    super.init()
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
    guard session.activationState == .activated,
          session.isPaired,
          session.isWatchAppInstalled
    else { return false }
    try session.updateApplicationContext([
      "kind": "snapshot",
      "snapshot": snapshot,
    ])
    return true
  }

  func clearWorkout(sessionId: String) throws {
    start()
    guard session.activationState == .activated else { return }
    try session.updateApplicationContext([
      "kind": "clear",
      "sessionId": sessionId,
    ])
  }

  func acknowledge(messageId: String, revision: Int) {
    let message: [String: Any] = [
      "kind": "acknowledgement",
      "messageId": messageId,
      "revision": revision,
    ]
    if session.isReachable {
      session.sendMessage(message, replyHandler: nil) { [weak self] _ in
        self?.session.transferUserInfo(message)
      }
    } else if session.activationState == .activated {
      session.transferUserInfo(message)
    }
  }

  private func receive(_ message: [String: Any]) {
    guard let kind = message["kind"] as? String else { return }
    if kind == "metrics", let metrics = message["metrics"] as? [String: Any] {
      NotificationCenter.default.post(
        name: .fitFoAppleWatchEvent,
        object: nil,
        userInfo: ["event": ["kind": "metrics", "metrics": metrics]]
      )
      return
    }
    guard kind == "command",
          let command = message["command"] as? [String: Any]
    else { return }
    NotificationCenter.default.post(
      name: .fitFoAppleWatchEvent,
      object: nil,
      userInfo: ["event": ["kind": "command", "command": command]]
    )
  }

  private func postStatusEvent() {
    NotificationCenter.default.post(
      name: .fitFoAppleWatchEvent,
      object: nil,
      userInfo: [
        "event": [
          "kind": "activation",
          "activated": session.activationState == .activated,
          "paired": session.activationState == .activated ? session.isPaired : false,
          "installed": session.activationState == .activated ? session.isWatchAppInstalled : false,
        ],
      ]
    )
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
      NotificationCenter.default.post(
        name: .fitFoAppleWatchEvent,
        object: nil,
        userInfo: [
          "event": [
            "kind": "error",
            "code": "activation_failed",
            "message": error.localizedDescription,
          ],
        ]
      )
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
    NotificationCenter.default.post(
      name: .fitFoAppleWatchEvent,
      object: nil,
      userInfo: [
        "event": ["kind": "reachability", "reachable": session.isReachable],
      ]
    )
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
