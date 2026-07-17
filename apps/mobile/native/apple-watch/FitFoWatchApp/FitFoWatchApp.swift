import SwiftUI

@main
struct FitFoWatchApp: App {
  @StateObject private var connectivity = WatchConnectivityManager()
  @StateObject private var workout = WorkoutManager()

  var body: some Scene {
    WindowGroup {
      Group {
        if connectivity.snapshot != nil {
          WorkoutView(connectivity: connectivity, workout: workout)
        } else {
          VStack(spacing: 10) {
            Image(systemName: "figure.strengthtraining.traditional")
              .font(.largeTitle)
              .foregroundStyle(.green)
            Text("FitFo")
              .font(.headline)
            Text("Start a workout on your iPhone to send it here.")
              .font(.caption)
              .multilineTextAlignment(.center)
              .foregroundStyle(.secondary)
          }
          .padding()
        }
      }
      .task {
        // Re-attach a HealthKit session orphaned by a watch-app kill so the
        // relaunch continues the same recording instead of starting a second.
        workout.recoverActiveSessionIfNeeded()
      }
      .onChange(of: connectivity.clearGeneration) { _, _ in
        // Phone finished/discarded while Watch UI may already have unmounted.
        handlePhoneClear()
      }
      .onChange(of: connectivity.snapshot?.sessionId) { previous, next in
        if previous != nil, next == nil {
          handlePhoneClear()
        } else if let previous, let next, previous != next {
          // Session swap (phone replaced workout A with B): end A's HealthKit
          // recording so B starts fresh instead of blending into A.
          workout.discard()
        }
      }
    }
  }

  /// A phone-side finish must SAVE the HealthKit workout the watch recorded —
  /// only an explicit discard (or unknown reason) throws the recording away.
  private func handlePhoneClear() {
    guard connectivity.snapshot == nil else { return }
    if connectivity.lastClearReason == "finished" {
      workout.finish(title: connectivity.lastClearedTitle)
    } else {
      workout.discard()
    }
  }
}
