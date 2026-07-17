import Foundation
import React

@objc(AppleWatchModule)
final class AppleWatchModule: RCTEventEmitter {
  private var hasListeners = false
  private var observer: NSObjectProtocol?

  override init() {
    super.init()
    AppleWatchCoordinator.shared.start()
    observer = NotificationCenter.default.addObserver(
      forName: .fitFoAppleWatchEvent,
      object: nil,
      queue: .main
    ) { [weak self] notification in
      guard let event = notification.userInfo?["event"] as? [String: Any],
            self?.hasListeners == true
      else { return }
      self?.sendEvent(withName: "AppleWatchEvent", body: event)
    }
  }

  deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
  }

  override static func requiresMainQueueSetup() -> Bool { true }

  override func supportedEvents() -> [String]! { ["AppleWatchEvent"] }

  override func startObserving() {
    hasListeners = true
    // Drain any watch commands that arrived before JS attached its listener.
    AppleWatchCoordinator.shared.setDeliveryActive(true)
  }

  override func stopObserving() {
    hasListeners = false
    AppleWatchCoordinator.shared.setDeliveryActive(false)
  }

  @objc(getStatus:rejecter:)
  func getStatus(
    _ resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    AppleWatchCoordinator.shared.start()
    resolve(AppleWatchCoordinator.shared.status)
  }

  @objc(updateSnapshot:resolver:rejecter:)
  func updateSnapshot(
    _ snapshot: [String: Any],
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    do {
      let queued = try AppleWatchCoordinator.shared.updateSnapshot(snapshot)
      resolve(["queued": queued])
    } catch {
      reject("watch_snapshot_failed", error.localizedDescription, error)
    }
  }

  @objc(acknowledgeCommand:revision:resolver:rejecter:)
  func acknowledgeCommand(
    _ messageId: String,
    revision: NSNumber,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    AppleWatchCoordinator.shared.acknowledge(
      messageId: messageId,
      revision: revision.intValue
    )
    resolve(nil)
  }

  @objc(clearWorkout:reason:resolver:rejecter:)
  func clearWorkout(
    _ sessionId: String,
    reason: String?,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    do {
      try AppleWatchCoordinator.shared.clearWorkout(sessionId: sessionId, reason: reason)
      resolve(nil)
    } catch {
      reject("watch_clear_failed", error.localizedDescription, error)
    }
  }
}
