import type { CoachChatRoom } from "@/lib/coachingApi";

export type WhopChatEmptyCopy = {
  title: string;
  description: string;
};

export function chatEmptyStateForRoom(room: Pick<CoachChatRoom, "room_type" | "name">): WhopChatEmptyCopy {
  switch (room.room_type) {
    case "announcement":
      return {
        title: "Broadcast to your community",
        description: "Share updates, wins, and what's coming next. Your members get notified here.",
      };
    case "ask":
      return {
        title: "Open the floor",
        description: "Members post questions here. Answer when you're ready.",
      };
    case "general":
      return {
        title: "Kick things off",
        description: "Start the thread — training talk, wins, and everyday chat live here.",
      };
    case "community":
      return {
        title: room.name ? `${room.name} is ready` : "Your community chat",
        description: "Introduce yourself or share what's on your mind. Be the first to post.",
      };
    case "private":
      return {
        title: "Start a direct thread",
        description: "Send a private message — training updates, questions, and check-ins live here.",
      };
    default:
      return {
        title: "Start the conversation",
        description: "Drop a note, question, or win — your community sees it here.",
      };
  }
}
