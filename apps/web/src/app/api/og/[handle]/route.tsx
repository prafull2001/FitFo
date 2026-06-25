import { ImageResponse } from "next/og";

import { fetchStorefront } from "@/lib/coachingApi";
import {
  coachingDuoFor,
  communityNameFor,
  normalizeStoredDuo,
} from "@/app/[handle]/coachingDuos";

export const runtime = "nodejs";

const WIDTH = 1200;
const HEIGHT = 630;
const BG = "#0e0e10";
const ORANGE = "#ff5a14";

function Avatar({
  src,
  initial,
  size,
  overlap,
}: {
  src?: string;
  initial: string;
  size: number;
  overlap: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: size,
        overflow: "hidden",
        background: "#1a1208",
        border: "6px solid #0e0e10",
        boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
        marginLeft: overlap ? -size * 0.22 : 0,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          style={{ width: size, height: size, objectFit: "cover" }}
        />
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: size,
            height: size,
            fontSize: size * 0.42,
            fontWeight: 800,
            color: ORANGE,
            background: "linear-gradient(135deg,#241812,#0e0e10)",
          }}
        >
          {initial}
        </div>
      )}
    </div>
  );
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ handle: string }> },
) {
  const { handle } = await params;

  let title = "Coaching";
  let subtitle = "Online coaching in the FitFo app";
  let photos: { src?: string; initial: string }[] = [];

  try {
    const store = await fetchStorefront(handle);
    if (store) {
      const profile = store.public_profile;
      const duo =
        normalizeStoredDuo(store.coaching_duo) ?? coachingDuoFor(store.handle);
      const isEqual = Boolean(
        duo && (duo.layout ?? "equal") === "equal" && duo.coaches.length >= 2,
      );

      if (isEqual && duo) {
        title = communityNameFor(duo);
        subtitle = duo.tagline || "Two coaches, one community, in the FitFo app";
        photos = duo.coaches.slice(0, 3).map((c) => ({
          src: c.photoUrl || undefined,
          initial: (c.name || "?").charAt(0).toUpperCase(),
        }));
      } else {
        title = store.brand_name || "Coaching";
        subtitle =
          profile.one_line_promise ||
          profile.primary_result ||
          "Online coaching in the FitFo app";
        photos = [
          {
            src: profile.profile_photo_url || undefined,
            initial: title.charAt(0).toUpperCase(),
          },
        ];
      }
    }
  } catch {
    // Fall through to the branded default below.
  }

  if (photos.length === 0) {
    photos = [{ initial: "F" }];
  }

  const avatarSize = photos.length > 1 ? 240 : 300;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: `radial-gradient(1100px 600px at 50% -10%, #1a1208, ${BG})`,
          color: "#ffffff",
          padding: 64,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", marginBottom: 48 }}>
          {photos.map((p, i) => (
            <Avatar
              key={i}
              src={p.src}
              initial={p.initial}
              size={avatarSize}
              overlap={i > 0}
            />
          ))}
        </div>

        <div
          style={{
            display: "flex",
            fontSize: 76,
            fontWeight: 800,
            letterSpacing: -2,
            textAlign: "center",
          }}
        >
          {title}
        </div>

        <div
          style={{
            display: "flex",
            marginTop: 20,
            fontSize: 30,
            color: "#b8b8bd",
            textAlign: "center",
            maxWidth: 900,
          }}
        >
          {subtitle}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginTop: 44,
            fontSize: 26,
            fontWeight: 700,
            color: ORANGE,
          }}
        >
          FitFo · fitfo.app
        </div>
      </div>
    ),
    { width: WIDTH, height: HEIGHT },
  );
}
