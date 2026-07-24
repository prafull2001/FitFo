import Foundation

/// Mirrors the phone-side `applyAppleWatchCommand` rules so the watch UI advances
/// immediately while the command is in flight over WatchConnectivity.
enum WatchSnapshotOptimistic {
  static func apply(
    type: WatchCommandType,
    payload: [String: Any],
    to snapshot: WatchWorkoutSnapshot,
    sentAtMs: Double
  ) -> WatchWorkoutSnapshot {
    var exercises = snapshot.exercises
    var restEndAtMs = snapshot.restEndAtMs
    var pausedAtMs = snapshot.pausedAtMs
    var pausedAccumulatorMs = snapshot.pausedAccumulatorMs

    switch type {
    case .setLogged:
      guard
        let exerciseId = payload["exerciseId"] as? String,
        let setId = payload["setId"] as? String,
        let loggedWeight = payload["loggedWeight"] as? String,
        let loggedReps = payload["loggedReps"] as? String
      else { return snapshot }
      let weightUnit = payload["weightUnit"] as? String ?? "lb"
      exercises = mutateSet(
        exercises: exercises,
        exerciseId: exerciseId,
        setId: setId
      ) { set in
        WatchSetSnapshot(
          id: set.id,
          label: set.label,
          targetReps: set.targetReps,
          targetDurationSec: set.targetDurationSec,
          loggedWeight: loggedWeight,
          loggedReps: loggedReps,
          rir: set.rir,
          weightUnit: weightUnit,
          completed: true,
          skipped: false,
          side: set.side
        )
      }
      if let exercise = exercises.first(where: { $0.id == exerciseId }) {
        let restSeconds = max(0, exercise.restSeconds ?? 90)
        restEndAtMs = restSeconds > 0 ? sentAtMs + Double(restSeconds) * 1_000 : nil
      }

    case .setSkipped:
      guard
        let exerciseId = payload["exerciseId"] as? String,
        let setId = payload["setId"] as? String
      else { return snapshot }
      exercises = mutateSet(
        exercises: exercises,
        exerciseId: exerciseId,
        setId: setId
      ) { set in
        WatchSetSnapshot(
          id: set.id,
          label: set.label,
          targetReps: set.targetReps,
          targetDurationSec: set.targetDurationSec,
          loggedWeight: set.loggedWeight,
          loggedReps: set.loggedReps,
          rir: set.rir,
          weightUnit: set.weightUnit,
          completed: false,
          skipped: true,
          side: set.side
        )
      }
      if let exercise = exercises.first(where: { $0.id == exerciseId }) {
        let restSeconds = max(0, exercise.restSeconds ?? 90)
        restEndAtMs = restSeconds > 0 ? sentAtMs + Double(restSeconds) * 1_000 : nil
      }

    case .setAdded:
      guard let exerciseId = payload["exerciseId"] as? String else { return snapshot }
      exercises = exercises.map { exercise in
        guard exercise.id == exerciseId else { return exercise }
        let template = exercise.sets.last
        let next = WatchSetSnapshot(
          id: "s-\(exerciseId)-watch-\(UUID().uuidString)",
          label: "Set \(exercise.sets.count + 1)",
          targetReps: template?.targetReps,
          targetDurationSec: template?.targetDurationSec,
          loggedWeight: "",
          loggedReps: "",
          rir: "",
          weightUnit: template?.weightUnit ?? "lb",
          completed: false,
          skipped: false,
          side: template?.side
        )
        return WatchExerciseSnapshot(
          id: exercise.id,
          name: exercise.name,
          notes: exercise.notes,
          restSeconds: exercise.restSeconds,
          sets: exercise.sets + [next]
        )
      }

    case .setRemoved:
      guard let exerciseId = payload["exerciseId"] as? String else { return snapshot }
      exercises = exercises.map { exercise in
        guard exercise.id == exerciseId, exercise.sets.count > 1 else { return exercise }
        guard let last = exercise.sets.last, !last.completed, !last.skipped else { return exercise }
        return WatchExerciseSnapshot(
          id: exercise.id,
          name: exercise.name,
          notes: exercise.notes,
          restSeconds: exercise.restSeconds,
          sets: Array(exercise.sets.dropLast())
        )
      }

    case .workoutPaused:
      if pausedAtMs == nil, let occurredAtMs = payload["occurredAtMs"] as? Double {
        pausedAtMs = occurredAtMs
      }

    case .workoutResumed:
      if let paused = pausedAtMs, let occurredAtMs = payload["occurredAtMs"] as? Double {
        pausedAccumulatorMs += max(0, occurredAtMs - paused)
        if let currentRestEnd = restEndAtMs {
          restEndAtMs = currentRestEnd + max(0, occurredAtMs - paused)
        }
        pausedAtMs = nil
      }

    case .restAdjusted:
      if let value = payload["restEndAtMs"] as? Double {
        restEndAtMs = value
      } else {
        restEndAtMs = nil
      }

    case .watchWorkoutStarted, .workoutFinished, .workoutDiscarded:
      break
    }

    let cursor = nextCursor(exercises: exercises)
    return WatchWorkoutSnapshot(
      protocolVersion: snapshot.protocolVersion,
      sessionId: snapshot.sessionId,
      revision: snapshot.revision + 1,
      ownership: snapshot.ownership,
      title: snapshot.title,
      startedAtMs: snapshot.startedAtMs,
      pausedAtMs: pausedAtMs,
      pausedAccumulatorMs: pausedAccumulatorMs,
      restEndAtMs: restEndAtMs,
      currentExerciseId: cursor.exerciseId,
      currentSetId: cursor.setId,
      exercises: exercises
    )
  }

  private static func mutateSet(
    exercises: [WatchExerciseSnapshot],
    exerciseId: String,
    setId: String,
    transform: (WatchSetSnapshot) -> WatchSetSnapshot
  ) -> [WatchExerciseSnapshot] {
    exercises.map { exercise in
      guard exercise.id == exerciseId else { return exercise }
      return WatchExerciseSnapshot(
        id: exercise.id,
        name: exercise.name,
        notes: exercise.notes,
        restSeconds: exercise.restSeconds,
        sets: exercise.sets.map { set in
          set.id == setId ? transform(set) : set
        }
      )
    }
  }

  private static func nextCursor(
    exercises: [WatchExerciseSnapshot]
  ) -> (exerciseId: String?, setId: String?) {
    for exercise in exercises {
      if let set = exercise.sets.first(where: { !$0.completed && !$0.skipped }) {
        return (exercise.id, set.id)
      }
    }
    return (nil, nil)
  }
}
