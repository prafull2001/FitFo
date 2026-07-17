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
  private var heartRateSum = 0.0
  private var heartRateSamples = 0
  /// Prevents a phone-side clear from discarding an in-flight HealthKit save.
  private var isFinishing = false

  func requestAuthorizationAndStart() async -> Bool {
    guard HKHealthStore.isHealthDataAvailable() else { return false }
    if session != nil { return true }
    let heartRateType = HKQuantityType.quantityType(forIdentifier: .heartRate)!
    let activeEnergyType = HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned)!
    let share: Set<HKSampleType> = [HKObjectType.workoutType(), activeEnergyType]
    let read: Set<HKObjectType> = [heartRateType, activeEnergyType]

    do {
      try await healthStore.requestAuthorization(toShare: share, read: read)
      try startWorkout()
      return true
    } catch {
      lastError = error.localizedDescription
      return false
    }
  }

  private func startWorkout() throws {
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
    heartRateSum = 0
    heartRateSamples = 0
    averageHeartRate = 0
    maxHeartRate = 0
    heartRate = 0
    activeCalories = 0

    let start = Date()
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
    [
      "heartRateBpm": heartRate,
      "averageHeartRateBpm": averageHeartRate > 0 ? averageHeartRate : NSNull(),
      "maxHeartRateBpm": maxHeartRate > 0 ? maxHeartRate : NSNull(),
      "activeCaloriesKcal": activeCalories,
    ]
  }

  private func updateStatistics(_ statistics: HKStatistics) {
    switch statistics.quantityType {
    case HKQuantityType.quantityType(forIdentifier: .heartRate):
      let bpm = statistics.mostRecentQuantity()?.doubleValue(
        for: HKUnit.count().unitDivided(by: .minute())
      ) ?? heartRate
      heartRate = bpm
      if bpm > 0 {
        heartRateSum += bpm
        heartRateSamples += 1
        averageHeartRate = heartRateSum / Double(heartRateSamples)
        maxHeartRate = max(maxHeartRate, bpm)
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
