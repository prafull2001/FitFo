import Foundation
import HealthKit

@MainActor
final class WorkoutManager: NSObject, ObservableObject {
  @Published private(set) var heartRate = 0.0
  @Published private(set) var activeCalories = 0.0
  @Published private(set) var isRunning = false
  @Published private(set) var isPaused = false
  @Published private(set) var lastError: String?

  private let healthStore = HKHealthStore()
  private var session: HKWorkoutSession?
  private var builder: HKLiveWorkoutBuilder?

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

  func finish() {
    guard let session, let builder else { return }
    let end = Date()
    session.end()
    self.session = nil
    self.builder = nil
    isRunning = false
    isPaused = false
    builder.endCollection(withEnd: end) { _, error in
      guard error == nil else { return }
      builder.finishWorkout { _, _ in }
    }
  }

  func discard() {
    session?.end()
    builder?.discardWorkout()
    session = nil
    builder = nil
    isRunning = false
    isPaused = false
  }

  private func updateStatistics(_ statistics: HKStatistics) {
    switch statistics.quantityType {
    case HKQuantityType.quantityType(forIdentifier: .heartRate):
      heartRate = statistics.mostRecentQuantity()?.doubleValue(
        for: HKUnit.count().unitDivided(by: .minute())
      ) ?? heartRate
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
