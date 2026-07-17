import Foundation
import HealthKit

@MainActor
final class WorkoutManager: NSObject, ObservableObject {
  @Published private(set) var heartRate = 0.0
  @Published private(set) var averageHeartRate = 0.0
  @Published private(set) var maxHeartRate = 0.0
  @Published private(set) var activeCalories = 0.0
  @Published private(set) var isRunning = false
  @Published private(set) var isPaused = false
  @Published private(set) var lastError: String?

  private let healthStore = HKHealthStore()
  private var session: HKWorkoutSession?
  private var builder: HKLiveWorkoutBuilder?
  /// Prevents a phone-side clear from discarding an in-flight HealthKit save.
  private var isFinishing = false

  func requestAuthorizationAndStart(startedAtMs: Double? = nil) async -> Bool {
    guard HKHealthStore.isHealthDataAvailable() else { return false }
    if session != nil { return true }
    let heartRateType = HKQuantityType.quantityType(forIdentifier: .heartRate)!
    let activeEnergyType = HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned)!
    let share: Set<HKSampleType> = [HKObjectType.workoutType(), activeEnergyType]
    let read: Set<HKObjectType> = [heartRateType, activeEnergyType]

    do {
      try await healthStore.requestAuthorization(toShare: share, read: read)
      try startWorkout(startedAtMs: startedAtMs)
      return true
    } catch {
      lastError = error.localizedDescription
      return false
    }
  }

  /// Re-attaches a HealthKit session orphaned by a watch-app kill mid-workout,
  /// so relaunch continues the same recording instead of starting a second one.
  func recoverActiveSessionIfNeeded() {
    guard HKHealthStore.isHealthDataAvailable(), session == nil else { return }
    healthStore.recoverActiveWorkoutSession { [weak self] recovered, _ in
      guard let recovered else { return }
      Task { @MainActor in self?.adoptRecoveredSession(recovered) }
    }
  }

  private func adoptRecoveredSession(_ recovered: HKWorkoutSession) {
    guard session == nil else {
      // A new session already started before recovery landed — end the orphan.
      recovered.end()
      return
    }
    let builder = recovered.associatedWorkoutBuilder()
    if builder.dataSource == nil {
      builder.dataSource = HKLiveWorkoutDataSource(
        healthStore: healthStore,
        workoutConfiguration: recovered.workoutConfiguration
      )
    }
    recovered.delegate = self
    builder.delegate = self
    self.session = recovered
    self.builder = builder
    isRunning = recovered.state == .running || recovered.state == .paused
    isPaused = recovered.state == .paused
  }

  private func startWorkout(startedAtMs: Double? = nil) throws {
    let configuration = HKWorkoutConfiguration()
    configuration.activityType = .traditionalStrengthTraining
    configuration.locationType = .indoor

    let session = try HKWorkoutSession(
      healthStore: healthStore,
      configuration: configuration
    )
    let builder = session.associatedWorkoutBuilder()
    builder.dataSource = HKLiveWorkoutDataSource(
      healthStore: healthStore,
      workoutConfiguration: configuration
    )
    session.delegate = self
    builder.delegate = self
    self.session = session
    self.builder = builder
    averageHeartRate = 0
    maxHeartRate = 0
    heartRate = 0
    activeCalories = 0

    // Credit the workout from when it actually began on the phone (clamped so a
    // bad clock or stale snapshot can't fabricate hours of history).
    let now = Date()
    var start = now
    if let startedAtMs {
      let phoneStart = Date(timeIntervalSince1970: startedAtMs / 1_000)
      start = min(now, max(phoneStart, now.addingTimeInterval(-6 * 3_600)))
    }
    session.startActivity(with: start)
    builder.beginCollection(withStart: start) { [weak self] _, error in
      if let error {
        Task { @MainActor in self?.lastError = error.localizedDescription }
      }
    }
  }

  func pause() {
    session?.pause()
  }

  func resume() {
    session?.resume()
  }

  /// Ends the live session and writes the workout + collected HR/energy into HealthKit.
  func finish(title: String?) {
    guard let session, let builder, !isFinishing else { return }
    isFinishing = true
    let end = Date()
    session.end()
    isRunning = false
    isPaused = false

    var metadata: [String: Any] = [
      HKMetadataKeyWorkoutBrandName: "FitFo",
      HKMetadataKeyIndoorWorkout: true,
    ]
    if let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      metadata["FitfoWorkoutTitle"] = title
    }
    if averageHeartRate > 0 {
      metadata["FitfoAverageHeartRateBpm"] = Int(averageHeartRate.rounded())
    }
    if maxHeartRate > 0 {
      metadata["FitfoMaxHeartRateBpm"] = Int(maxHeartRate.rounded())
    }

    builder.addMetadata(metadata) { [weak self] _, error in
      if let error {
        Task { @MainActor in self?.lastError = error.localizedDescription }
      }
      builder.endCollection(withEnd: end) { [weak self] _, endError in
        if let endError {
          Task { @MainActor in self?.lastError = endError.localizedDescription }
          Task { @MainActor in self?.resetSessionHandles() }
          return
        }
        builder.finishWorkout { [weak self] _, finishError in
          if let finishError {
            Task { @MainActor in self?.lastError = finishError.localizedDescription }
          }
          Task { @MainActor in self?.resetSessionHandles() }
        }
      }
    }
  }

  func discard() {
    if isFinishing { return }
    session?.end()
    builder?.discardWorkout()
    resetSessionHandles()
    isRunning = false
    isPaused = false
  }

  private func resetSessionHandles() {
    session = nil
    builder = nil
    isFinishing = false
  }

  var metricsPayload: [String: Any] {
    // WatchConnectivity payloads must be plist types — NSNull would make every
    // send fail with payloadUnsupportedTypes, so absent metrics omit the key.
    var payload: [String: Any] = [
      "heartRateBpm": heartRate,
      "activeCaloriesKcal": activeCalories,
    ]
    if averageHeartRate > 0 { payload["averageHeartRateBpm"] = averageHeartRate }
    if maxHeartRate > 0 { payload["maxHeartRateBpm"] = maxHeartRate }
    return payload
  }

  private func updateStatistics(_ statistics: HKStatistics) {
    switch statistics.quantityType {
    case HKQuantityType.quantityType(forIdentifier: .heartRate):
      let bpmUnit = HKUnit.count().unitDivided(by: .minute())
      if let recent = statistics.mostRecentQuantity()?.doubleValue(for: bpmUnit) {
        heartRate = recent
      }
      // HealthKit's own statistics are time-weighted — more accurate than
      // averaging delegate callbacks, which over-weights bursts of samples.
      if let avg = statistics.averageQuantity()?.doubleValue(for: bpmUnit), avg > 0 {
        averageHeartRate = avg
      }
      if let peak = statistics.maximumQuantity()?.doubleValue(for: bpmUnit), peak > 0 {
        maxHeartRate = peak
      }
    case HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned):
      activeCalories = statistics.sumQuantity()?.doubleValue(for: .kilocalorie()) ?? activeCalories
    default:
      break
    }
  }
}

extension WorkoutManager: HKWorkoutSessionDelegate {
  nonisolated func workoutSession(
    _ workoutSession: HKWorkoutSession,
    didChangeTo toState: HKWorkoutSessionState,
    from fromState: HKWorkoutSessionState,
    date: Date
  ) {
    Task { @MainActor in
      isRunning = toState == .running || toState == .paused
      isPaused = toState == .paused
    }
  }

  nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
    Task { @MainActor in lastError = error.localizedDescription }
  }
}

extension WorkoutManager: HKLiveWorkoutBuilderDelegate {
  nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}

  nonisolated func workoutBuilder(
    _ workoutBuilder: HKLiveWorkoutBuilder,
    didCollectDataOf collectedTypes: Set<HKSampleType>
  ) {
    Task { @MainActor in
      for type in collectedTypes {
        guard let quantityType = type as? HKQuantityType,
              let statistics = workoutBuilder.statistics(for: quantityType)
        else { continue }
        updateStatistics(statistics)
      }
    }
  }
}
