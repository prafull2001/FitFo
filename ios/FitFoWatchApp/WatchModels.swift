import Foundation

let fitFoWatchProtocolVersion = 1

struct WatchSetSnapshot: Codable, Identifiable {
  let id: String
  let label: String
  let targetReps: Int?
  let targetDurationSec: Int?
  let loggedWeight: String
  let loggedReps: String
  let rir: String?
  let weightUnit: String
  let completed: Bool
  let skipped: Bool
  let side: String?
}

struct WatchExerciseSnapshot: Codable, Identifiable {
  let id: String
  let name: String
  let notes: String?
  let restSeconds: Int?
  let sets: [WatchSetSnapshot]
}

struct WatchWorkoutSnapshot: Codable {
  let protocolVersion: Int
  let sessionId: String
  let revision: Int
  let ownership: String
  let title: String
  let startedAtMs: Double
  let pausedAtMs: Double?
  let pausedAccumulatorMs: Double
  let restEndAtMs: Double?
  let currentExerciseId: String?
  let currentSetId: String?
  let exercises: [WatchExerciseSnapshot]

  var currentExercise: WatchExerciseSnapshot? {
    if let currentExerciseId,
       let match = exercises.first(where: { $0.id == currentExerciseId }) {
      return match
    }
    // A null id from the phone means "all sets complete" — only fall back to
    // an exercise that still has work, never to an already-finished one.
    return exercises.first { exercise in
      exercise.sets.contains { !$0.completed && !$0.skipped }
    }
  }

  var currentSet: WatchSetSnapshot? {
    guard let exercise = currentExercise else { return nil }
    if let currentSetId,
       let match = exercise.sets.first(where: { $0.id == currentSetId }) {
      return match
    }
    return exercise.sets.first { !$0.completed && !$0.skipped }
  }

  var completedSetCount: Int {
    exercises.flatMap(\.sets).filter { $0.completed || $0.skipped }.count
  }

  var totalSetCount: Int {
    exercises.reduce(0) { $0 + $1.sets.count }
  }
}

enum WatchCommandType: String {
  case watchWorkoutStarted = "watch_workout_started"
  case setLogged = "set_logged"
  case setSkipped = "set_skipped"
  case setAdded = "set_added"
  case setRemoved = "set_removed"
  case workoutPaused = "workout_paused"
  case workoutResumed = "workout_resumed"
  case restAdjusted = "rest_adjusted"
  case workoutFinished = "workout_finished"
  case workoutDiscarded = "workout_discarded"
}

enum WatchDictionaryCodec {
  static func decodeSnapshot(_ value: Any) -> WatchWorkoutSnapshot? {
    guard JSONSerialization.isValidJSONObject(value),
          let data = try? JSONSerialization.data(withJSONObject: value)
    else { return nil }
    return try? JSONDecoder().decode(WatchWorkoutSnapshot.self, from: data)
  }

  static func command(
    type: WatchCommandType,
    snapshot: WatchWorkoutSnapshot,
    payload: [String: Any]
  ) -> [String: Any] {
    [
      "protocolVersion": fitFoWatchProtocolVersion,
      "messageId": UUID().uuidString,
      "sessionId": snapshot.sessionId,
      "revision": snapshot.revision,
      "sentAtMs": Date().timeIntervalSince1970 * 1_000,
      "type": type.rawValue,
      "payload": payload,
    ]
  }
}
