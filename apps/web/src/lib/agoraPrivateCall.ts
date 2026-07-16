type AgoraRtc = typeof import("agora-rtc-sdk-ng").default;
type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraLocalAudio = import("agora-rtc-sdk-ng").IMicrophoneAudioTrack;
type AgoraLocalVideo = import("agora-rtc-sdk-ng").ICameraVideoTrack;

let agoraPreload: Promise<AgoraRtc> | null = null;

export function preloadPrivateCallAgora(): void {
  if (typeof window === "undefined") return;
  agoraPreload ??= import("agora-rtc-sdk-ng").then((m) => m.default);
}

async function loadAgora(): Promise<AgoraRtc> {
  preloadPrivateCallAgora();
  if (!agoraPreload) throw new Error("Agora unavailable");
  return agoraPreload;
}

export type PrivateCallAgoraSession = {
  client: AgoraClient;
  audioTrack: AgoraLocalAudio;
  videoTrack: AgoraLocalVideo | null;
  leave: () => Promise<void>;
};

export async function joinPrivateCallAgora(opts: {
  appId: string;
  channel: string;
  token: string;
  uid: number;
  video: boolean;
  remoteContainer: HTMLElement;
  localContainer: HTMLElement | null;
}): Promise<PrivateCallAgoraSession> {
  const AgoraRTC = await loadAgora();
  if (!AgoraRTC.checkSystemRequirements()) {
    throw new Error("This browser doesn’t support in-app calling.");
  }
  const client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });
  const audioTrack = await AgoraRTC.createMicrophoneAudioTrack();
  let videoTrack: AgoraLocalVideo | null = null;
  if (opts.video) {
    videoTrack = await AgoraRTC.createCameraVideoTrack();
  }

  client.on("user-published", async (user, mediaType) => {
    await client.subscribe(user, mediaType);
    if (mediaType === "video") {
      user.videoTrack?.play(opts.remoteContainer);
    }
    if (mediaType === "audio") {
      user.audioTrack?.play();
    }
  });

  await client.join(opts.appId, opts.channel, opts.token, opts.uid);
  const tracks = videoTrack ? [audioTrack, videoTrack] : [audioTrack];
  await client.publish(tracks);
  if (videoTrack && opts.localContainer) {
    videoTrack.play(opts.localContainer);
  }

  return {
    client,
    audioTrack,
    videoTrack,
    leave: async () => {
      try {
        audioTrack.stop();
        audioTrack.close();
        videoTrack?.stop();
        videoTrack?.close();
        await client.leave();
      } catch {
        // hangup must never throw into UI
      }
    },
  };
}
