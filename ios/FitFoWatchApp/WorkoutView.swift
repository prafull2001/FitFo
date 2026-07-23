import SwiftUI
import WatchKit

struct WorkoutView: View {
  @ObservedObject var connectivity: WatchConnectivityManager
  @ObservedObject var workout: WorkoutManager
  @State private var reps = 0
  @State private var weight = 0.0
  @State private var restEndAt: Date?
  @State private var showingEndConfirmation = false

  private var snapshot: WatchWorkoutSnapshot? { connectivity.snapshot }
  private var exercise: WatchExerciseSnapshot? { snapshot?.currentExercise }
  private var set: WatchSetSnapshot? { snapshot?.currentSet }

  var body: some View {
    Group {
      if let restEndAt, restEndAt > Date() {
        restPage(endAt: restEndAt)
      } else {
        TabView {
          currentSetPage
          metricsPage
          controlsPage
        }
        .tabViewStyle(.verticalPage)
      }
    }
    .task(id: snapshot?.sessionId) {
      seedInputs()
      // A session restored/joined mid-rest should show the countdown right away.
      syncRest(fromMs: snapshot?.restEndAtMs)
      if snapshot != nil && !workout.isRunning {
        let started = await workout.requestAuthorizationAndStart(
          startedAtMs: snapshot?.startedAtMs
        )
        if started {
          connectivity.send(.watchWorkoutStarted, payload: [
            "occurredAtMs": Date().timeIntervalSince1970 * 1_000,
          ])
        }
      }
    }
    .onChange(of: snapshot?.currentSetId) { _, _ in seedInputs() }
    // The phone is authoritative for rest timing: sets logged or rests
    // adjusted/skipped on the iPhone must drive this screen too.
    .onChange(of: snapshot?.restEndAtMs) { _, next in
      syncRest(fromMs: next)
    }
    // Mirror phone pause/resume into the HealthKit session so both clocks and
    // activity credit stay aligned with the workout the athlete actually did.
    .onChange(of: snapshot?.pausedAtMs) { _, next in
      if next != nil {
        if !workout.isPaused { workout.pause() }
      } else if workout.isPaused {
        workout.resume()
      }
    }
    .onChange(of: workout.heartRate) { _, _ in
      connectivity.sendMetrics(workout.metricsPayload)
    }
    .onChange(of: workout.activeCalories) { _, _ in
      connectivity.sendMetrics(workout.metricsPayload)
    }
    .confirmationDialog("End this workout?", isPresented: $showingEndConfirmation) {
      Button("Finish workout") { finishWorkout() }
      Button("Discard workout", role: .destructive) { discardWorkout() }
    }
    .task(id: restEndAt) {
      guard let restEndAt else { return }
      let delay = restEndAt.timeIntervalSinceNow
      if delay > 0 {
        try? await Task.sleep(for: .seconds(delay))
      }
      guard !Task.isCancelled else { return }
      self.restEndAt = nil
      WKInterfaceDevice.current().play(.notification)
    }
  }

  private var currentSetPage: some View {
    VStack(spacing: 7) {
      HStack {
        Text(exercise?.name ?? "Workout")
          .font(.headline)
          .lineLimit(2)
        Spacer()
        Circle()
          .fill(connectivity.phoneReachable ? .green : .orange)
          .frame(width: 7, height: 7)
      }

      Text(set?.label ?? "All sets complete")
        .font(.caption)
        .foregroundStyle(.secondary)

      if set != nil {
        HStack {
          Stepper(value: $weight, in: 0...1_500, step: 2.5) {
            VStack(alignment: .leading) {
              Text("WEIGHT").font(.caption2).foregroundStyle(.secondary)
              Text(weight.formatted(.number.precision(.fractionLength(0...1))))
                .font(.title3.bold())
            }
          }
          Stepper(value: $reps, in: 0...100) {
            VStack(alignment: .leading) {
              Text("REPS").font(.caption2).foregroundStyle(.secondary)
              Text("\(reps)").font(.title3.bold())
            }
          }
        }

        Button(action: logSet) {
          Label("Log set", systemImage: "checkmark.circle.fill")
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .tint(.green)

        HStack {
          Button("− Set") { removeSet() }
            .buttonStyle(.plain)
          Button("Skip", action: skipSet)
            .buttonStyle(.plain)
          Button("+ Set") { addSet() }
            .buttonStyle(.plain)
        }
        .font(.caption)
      }
    }
    .padding(.horizontal, 2)
  }

  private var metricsPage: some View {
    VStack(spacing: 12) {
      Label("\(Int(workout.heartRate.rounded())) BPM", systemImage: "heart.fill")
        .foregroundStyle(.red)
        .font(.title3.bold())
      Label("\(Int(workout.activeCalories.rounded())) CAL", systemImage: "flame.fill")
        .foregroundStyle(.orange)
      if let snapshot {
        Text("\(snapshot.completedSetCount) of \(snapshot.totalSetCount) sets")
          .foregroundStyle(.secondary)
      }
    }
  }

  private var controlsPage: some View {
    VStack(spacing: 10) {
      Button {
        togglePause()
      } label: {
        Label(workout.isPaused ? "Resume" : "Pause", systemImage: workout.isPaused ? "play.fill" : "pause.fill")
      }
      .buttonStyle(.bordered)

      Button {
        showingEndConfirmation = true
      } label: {
        Label("End workout", systemImage: "xmark.circle")
      }
      .foregroundStyle(.red)
    }
  }

  private func restPage(endAt: Date) -> some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      let remaining = max(0, Int(ceil(endAt.timeIntervalSince(context.date))))
      VStack(spacing: 9) {
        Text("REST").font(.caption).foregroundStyle(.secondary)
        Text(Duration.seconds(remaining).formatted(.time(pattern: .minuteSecond)))
          .font(.system(size: 38, weight: .bold, design: .rounded))
          .monospacedDigit()
        Text(exercise?.name ?? "Next set")
          .font(.caption)
          .lineLimit(1)
        HStack {
          Button("−15") { adjustRest(by: -15) }
            .buttonStyle(.bordered)
          Button("Skip") { skipRest() }
            .buttonStyle(.borderedProminent)
            .tint(.green)
          Button("+15") { adjustRest(by: 15) }
            .buttonStyle(.bordered)
        }
        .font(.caption2)
      }
    }
  }

  private func seedInputs() {
    reps = Int(set?.loggedReps ?? "") ?? set?.targetReps ?? 0
    weight = Double(set?.loggedWeight ?? "") ?? 0
  }

  /// Adopts the phone's rest deadline. `nil` means rest skipped/finished.
  private func syncRest(fromMs value: Double?) {
    guard let value else {
      if restEndAt != nil { restEndAt = nil }
      return
    }
    let target = Date(timeIntervalSince1970: value / 1_000)
    // Stale past deadlines (e.g. context replayed after the rest elapsed)
    // must not re-open the rest screen.
    guard target > Date() else { return }
    // Keep the optimistic local value when it already agrees with the phone —
    // avoids a visible jitter each time the echo lands.
    if let current = restEndAt, abs(current.timeIntervalSince(target)) < 1 { return }
    restEndAt = target
  }

  private func logSet() {
    guard let exercise, let set else { return }
    connectivity.send(.setLogged, payload: [
      "exerciseId": exercise.id,
      "setId": set.id,
      "loggedWeight": weight.formatted(.number.precision(.fractionLength(0...1))),
      "loggedReps": String(reps),
      "weightUnit": set.weightUnit,
    ])
    let restSeconds = max(0, exercise.restSeconds ?? 90)
    if restSeconds > 0 {
      restEndAt = Date().addingTimeInterval(TimeInterval(restSeconds))
    }
    WKInterfaceDevice.current().play(.success)
  }

  private func adjustRest(by seconds: Int) {
    let next = max(Date(), (restEndAt ?? Date()).addingTimeInterval(TimeInterval(seconds)))
    restEndAt = next
    connectivity.send(.restAdjusted, payload: [
      "restEndAtMs": next.timeIntervalSince1970 * 1_000,
    ])
  }

  private func skipRest() {
    restEndAt = nil
    // WatchConnectivity rejects NSNull (non-plist type) — an omitted key is the
    // protocol's "rest cleared" signal.
    connectivity.send(.restAdjusted, payload: [:])
    WKInterfaceDevice.current().play(.click)
  }

  private func skipSet() {
    guard let exercise, let set else { return }
    connectivity.send(.setSkipped, payload: ["exerciseId": exercise.id, "setId": set.id])
    WKInterfaceDevice.current().play(.click)
  }

  private func addSet() {
    guard let exercise else { return }
    connectivity.send(.setAdded, payload: ["exerciseId": exercise.id])
    WKInterfaceDevice.current().play(.click)
  }

  private func removeSet() {
    guard let exercise else { return }
    connectivity.send(.setRemoved, payload: ["exerciseId": exercise.id])
    WKInterfaceDevice.current().play(.click)
  }

  private func togglePause() {
    guard let snapshot else { return }
    let now = Date().timeIntervalSince1970 * 1_000
    if workout.isPaused || snapshot.pausedAtMs != nil {
      workout.resume()
      connectivity.send(.workoutResumed, payload: ["occurredAtMs": now])
    } else {
      workout.pause()
      connectivity.send(.workoutPaused, payload: ["occurredAtMs": now])
    }
  }

  private func finishWorkout() {
    guard let snapshot else { return }
    connectivity.sendMetrics(workout.metricsPayload, force: true)
    var payload: [String: Any] = [
      "occurredAtMs": Date().timeIntervalSince1970 * 1_000,
    ]
    if workout.averageHeartRate > 0 {
      payload["averageHeartRateBpm"] = workout.averageHeartRate
    }
    if workout.maxHeartRate > 0 {
      payload["maxHeartRateBpm"] = workout.maxHeartRate
    }
    if workout.activeCalories > 0 {
      payload["activeCaloriesKcal"] = workout.activeCalories
    }
    // Send the finish command before ending HK so the phone can react even if
    // the subsequent save takes a moment.
    connectivity.send(.workoutFinished, payload: payload)
    workout.finish(title: snapshot.title)
  }

  private func discardWorkout() {
    guard snapshot != nil else { return }
    workout.discard()
    connectivity.send(.workoutDiscarded, payload: [
      "occurredAtMs": Date().timeIntervalSince1970 * 1_000,
    ])
  }
}
