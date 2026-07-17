import { Platform } from "react-native";
import type { IRtcEngine } from "react-native-agora";

import type { AgoraNativeModule } from "./agoraNative";

/**
 * Configure Agora Picture-in-Picture so a live audience can keep watching
 * after leaving FitFo (home screen / other apps). Best-effort: older builds
 * without the 4.6.2 PiP APIs no-op quietly.
 */
export function setupLiveAudiencePip(input: {
  engine: IRtcEngine;
  agora: AgoraNativeModule;
  channel: string;
  localUid: number;
  remoteUids: number[];
}): boolean {
  const { engine, agora, channel, localUid, remoteUids } = input;
  if (remoteUids.length === 0) return false;

  try {
    const pip = engine.getAgoraPip?.();
    if (!pip?.pipIsSupported?.()) return false;

    const autoEnter =
      typeof pip.pipIsAutoEnterSupported === "function"
        ? Boolean(pip.pipIsAutoEnterSupported())
        : true;

    const options: Record<string, unknown> = {
      autoEnterEnabled: autoEnter,
    };

    if (Platform.OS === "android") {
      Object.assign(options, {
        aspectRatioX: 9,
        aspectRatioY: 16,
        seamlessResizeEnabled: true,
        useExternalStateMonitor: true,
        externalStateMonitorInterval: 100,
      });
    } else {
      Object.assign(options, {
        preferredContentWidth: 360,
        preferredContentHeight: 640,
        sourceContentView: 0,
        contentView: 0,
        contentViewLayout: {
          padding: 0,
          spacing: 2,
          row: Math.min(remoteUids.length, 2),
          column: 1,
        },
        // Close + restore only — playback controls don't apply to live.
        controlStyle: 2,
        videoStreams: remoteUids.map((uid) => ({
          connection: { channelId: channel, localUid },
          canvas: {
            uid,
            sourceType: agora.VideoSourceType.VideoSourceRemote,
            setupMode: agora.VideoViewSetupMode.VideoViewSetupAdd,
            renderMode: agora.RenderModeType.RenderModeHidden,
          },
        })),
      });
    }

    pip.pipSetup(options as never);
    return true;
  } catch {
    return false;
  }
}

export function startLiveAudiencePip(engine: IRtcEngine | null): boolean {
  try {
    const pip = engine?.getAgoraPip?.();
    if (!pip?.pipIsSupported?.()) return false;
    pip.pipStart();
    return true;
  } catch {
    return false;
  }
}

export function disposeLiveAudiencePip(engine: IRtcEngine | null): void {
  try {
    const pip = engine?.getAgoraPip?.();
    pip?.pipStop?.();
    pip?.pipDispose?.();
  } catch {
    // Leaving the viewer must never throw on native PiP teardown.
  }
}
