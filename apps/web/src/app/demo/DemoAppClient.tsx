"use client";

import dynamic from "next/dynamic";

import { COLORS } from "@/components/demo/demoTheme";

/**
 * The app runs on the client only.
 *
 * A member who steps out to the add-on page and comes back has their session
 * read out of sessionStorage before the first render, which the server has no
 * way of knowing about. Rendering the app on the server too would mean sending
 * markup for the intake and then replacing it, which is exactly the flash this
 * is meant to avoid. So the server sends the empty phone and the app fills it.
 */
const DemoApp = dynamic(
  () => import("@/components/demo/DemoApp").then((m) => m.DemoApp),
  { ssr: false, loading: () => <EmptyPhone /> },
);

/** The device frame on its own, so nothing moves once the app is in it. */
function EmptyPhone() {
  return (
    <div className="flex w-full flex-col items-center gap-6">
      <div
        className="relative w-full max-w-[390px] rounded-[3rem] p-2.5 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)]"
        style={{ background: "#1c1c1e", border: `1px solid ${COLORS.border}` }}
      >
        <div
          className="flex h-[812px] max-h-[82vh] flex-col overflow-hidden rounded-[2.5rem]"
          style={{ background: COLORS.background }}
        />
      </div>
    </div>
  );
}

export function DemoAppClient() {
  return <DemoApp />;
}
