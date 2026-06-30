import type { CoachChatRoom } from "@/lib/coachingApi";
import { chatEmptyStateForRoom } from "@/lib/whopChatEmptyState";

/** FitFo-branded chat empty state — Satoshi from the site shell, not Whop's default UI. */
export function FitfoChatEmptyState({ room }: { room: Pick<CoachChatRoom, "room_type" | "name"> }) {
  const copy = chatEmptyStateForRoom(room);
  return (
    <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center px-8 pb-28">
      <div className="max-w-md text-center">
        <h2 className="font-sans text-[22px] font-bold tracking-[-0.03em] text-text-primary">
          {copy.title}
        </h2>
        <p className="mt-2.5 font-sans text-[15px] leading-relaxed tracking-[-0.01em] text-text-secondary">
          {copy.description}
        </p>
      </div>
    </div>
  );
}
