import Foundation
import WatchConnectivity

@MainActor
final class WatchConnectivityManager: NSObject, ObservableObject {
  @Published private(set) var snapshot: WatchWorkoutSnapshot?
  @Published private(set) var phoneReachable = false
  @Published private(set) var lastError: String?
  /// Set when the phone clears the active snapshot so the Watch can end HK.
  @Published private(set) var clearGeneration = 0
  /// Why the phone cleared: "finished" saves the HealthKit workout, anything
  /// else discards it. Read alongside `clearGeneration`.
  private(set) var lastClearReason: String?
  /// Title of the snapshot that was active when the phone cleared it.
  private(set) var lastClearedTitle: String?

  private let session = WCSession.default
  private let snapshotDefaultsKey = "fitfo.watch.activeSnapshot"
  private var lastMetricsSentAt = Date.distantPast

  override init() {
    super.init()
    restoreSnapshot()
    guard WCSession.isSupported() else { return }
    session.delegate = self
    session.activate()
  }

  func send(_ type: WatchCommandType, payload: [String: Any]) {
    guard let snapshot else { return }
    let command = WatchDictionaryCodec.command(
      type: type,
      snapshot: snapshot,
      payload: payload
    )
    let message: [String: Any] = ["kind": "command", "command": command]

    if session.isReachable {
      session.sendMessage(message, replyHandler: nil) { [weak self] error in
        self?.queueDurable(message, after: error)
      }
    } else {
      session.transferUserInfo(message)
    }
  }

  /// Live HR/calories for the phone UI. Best-effort only — never queued durably.
  func sendMetrics(_ payload: [String: Any], force: Bool = false) {
    guard let snapshot, session.isReachable else { return }
    let now = Date()
    if !force, now.timeIntervalSince(lastMetricsSentAt) < 2 { return }
    lastMetricsSentAt = now
    var body = payload
    body["sessionId"] = snapshot.sessionId
    session.sendMessage(
      ["kind": "metrics", "metrics": body],
      replyHandler: nil,
      errorHandler: { _ in }
    )
  }

  private func queueDurable(_ message: [String: Any], after error: Error) {
    session.transferUserInfo(message)
    Task { @MainActor in
      lastError = error.localizedDescription
    }
  }

  private func accept(_ message: [String: Any]) {
    guard let kind = message["kind"] as? String else { return }
    if kind == "clear" {
      let clearedSessionId = message["sessionId"] as? String
      if clearedSessionId == nil || clearedSessionId == snapshot?.sessionId {
        lastClearReason = message["reason"] as? String
        lastClearedTitle = snapshot?.title
        snapshot = nil
        UserDefaults.standard.removeObject(forKey: snapshotDefaultsKey)
        clearGeneration += 1
      }
      return
    }
    guard kind == "snapshot",
          let rawSnapshot = message["snapshot"],
          let decoded = WatchDictionaryCodec.decodeSnapshot(rawSnapshot),
          decoded.protocolVersion == fitFoWatchProtocolVersion
    else { return }

    if let current = snapshot,
       decoded.sessionId == current.sessionId,
       decoded.revision < current.revision {
      return
    }
    snapshot = decoded
    persistSnapshot(decoded)
  }

  private func persistSnapshot(_ snapshot: WatchWorkoutSnapshot) {
    guard let data = try? JSONEncoder().encode(snapshot) else { return }
    UserDefaults.standard.set(data, forKey: snapshotDefaultsKey)
  }

  private func restoreSnapshot() {
    guard let data = UserDefaults.standard.data(forKey: snapshotDefaultsKey),
          let restored = try? JSONDecoder().decode(WatchWorkoutSnapshot.self, from: data),
          restored.protocolVersion == fitFoWatchProtocolVersion
    else { return }
    snapshot = restored
  }
}

extension WatchConnectivityManager: WCSessionDelegate {
  nonisolated func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    Task { @MainActor in
      phoneReachable = session.isReachable
      lastError = error?.localizedDescription
      accept(session.receivedApplicationContext)
    }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in
      phoneReachable = session.isReachable
      // Catch up on any snapshot the phone pushed while the watch was offline.
      if session.isReachable {
        accept(session.receivedApplicationContext)
      }
    }
  }

  nonisolated func session(
    _ session: WCSession,
    didReceiveApplicationContext applicationContext: [String: Any]
  ) {
    Task { @MainActor in accept(applicationContext) }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    Task { @MainActor in accept(message) }
  }

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    Task { @MainActor in accept(userInfo) }
  }
}
