# FitFo Apple Watch companion

Embedded watchOS app that mirrors an active FitFo workout so athletes can log
sets and see live heart rate away from the phone.

## Architecture

- Phone `ActiveSessionPreview` is the durable source of truth (AsyncStorage).
- Watch receives compact snapshots over WatchConnectivity and sends commands
  (`set_logged`, pause/resume, finish, etc.).
- When both apps are reachable (Bluetooth or Wi‑Fi), snapshots and commands use
  `sendMessage` for immediate delivery; `updateApplicationContext` /
  `transferUserInfo` keep the latest state when the link drops.
- The watch applies optimistic local updates when you log a set so the UI
  advances instantly, then reconciles with the phone snapshot echo.
- When the Watch starts its `HKWorkoutSession`, ownership flips to `"watch"` and
  the phone skips writing a duplicate HealthKit workout on finish.
- Live HR/calories stream to the phone for UI; the final HealthKit workout + HR
  samples are written by the Watch builder.

## Setup after Expo prebuild

```bash
pnpm --dir apps/mobile run setup:apple-watch
```

The Expo config plugin `withFitFoAppleWatch` runs the same script during
prebuild. Re-run manually if native Watch sources are missing under `ios/`.

Then open `ios/Fitfo.xcworkspace` in Xcode, select the **FitFoWatchApp** scheme
(or the FitFo scheme that embeds it), and deploy to a paired Watch.
