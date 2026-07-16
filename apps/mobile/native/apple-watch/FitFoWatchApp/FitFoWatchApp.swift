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
    }
  }
}
