# Coach Tab Design

**Date:** 2026-06-18  
**Status:** Approved

## Overview

Add a fifth "Coach" tab to the bottom nav (between Recovery and Profile) that surfaces a ChatGPT/Claude-style conversation hub backed by the existing AI coach. Users can start new chats, resume past ones, and access the live in-workout coach chat — all from one place.

## Context

- `BottomNav.tsx` currently renders 4 tabs: Workouts · Progress · Recovery · Profile
- The "Recovery" tab internally uses tab key `"coach"` (historical naming quirk)
- `CoachSheet.tsx` (1,200 lines) is an AI chat Modal used during active workouts
- `coachMessagesByStartedAt` in `App.tsx` holds live per-workout coach messages keyed by `startedAt`

## Data Model

```ts
// src/types/index.ts (new)
interface CoachConversation {
  id: string;               // UUID for general chats; startedAt for workout-linked
  title: string;            // auto-generated from first user message, or workout name
  lastMessagePreview: string;
  updatedAt: string;        // ISO timestamp, used for sort order
  messages: CoachChatMessage[];
  type: "workout" | "general";
  workoutTitle?: string;    // set for workout-linked conversations
}
```

## Storage

- Key: `@fitfo:coach-conversations:${userId}`
- Value: `CoachConversation[]` serialized as JSON in AsyncStorage
- Written on: new message sent, workout complete (saves workout coach messages)
- Read on: Coach tab mount (and at sign-in alongside other data hydration)
- Helper: `src/lib/coachConversationStorage.ts` exports `readCoachConversations(userId)` and `writeCoachConversations(userId, conversations)` — thin AsyncStorage wrappers, same pattern as `activeSessionStorage.ts`

## Component Architecture (Option A — shared core)

### `CoachChatView.tsx` (new, extracted from CoachSheet)

Shared chat UI and logic used by both CoachSheet (Modal) and CoachScreen (full-screen tab).

**Props:**
```ts
interface CoachChatViewProps {
  workout: WorkoutContext | null;
  messages: CoachChatMessage[];
  setMessages: Dispatch<SetStateAction<CoachChatMessage[]>>;
  isActive: boolean;           // replaces `visible` for scroll behaviour
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
  onOpenSuggestFeatures?: () => void;
}
```

**Contains (extracted from CoachSheet):**
- State: `input`, `pending`, `error`
- Logic: `send()`, `renderMarkdown()`, `renderInline()`, scroll effects, blink animation
- UI: message list, pending indicator, error banner, quick prompts row, input/send row

**Does NOT contain:** Modal wrapper, backdrop, drag handle, header title row, close button

### `CoachSheet.tsx` (refactored — thin Modal wrapper)

```
<Modal visible={visible}>
  backdrop + KeyboardAvoidingView
    <View sheet>
      drag handle
      header (status dot + "Coach" title + close button)
      <CoachChatView isActive={visible} {...sharedProps} />
```

Logic that was in CoachSheet moves to CoachChatView. CoachSheet keeps only the Modal shell and header.

### `CoachScreen.tsx` (new screen)

Full-screen tab. Has two sub-views managed by local state:

**List view:**
- Pinned "Active Workout" row at top (only rendered when a workout is in progress)
  - Reads live messages from `coachMessagesByStartedAt` passed as prop
- Past conversations list, sorted newest-first, each row shows title + date + last message preview
- "New Chat" button in the header

**Detail view:**
- Back button → returns to list
- `CoachChatView` with `isActive={true}` and the selected conversation's messages
- On every new message: persist updated conversation to AsyncStorage

**Props:**
```ts
interface CoachScreenProps {
  conversations: CoachConversation[];
  onConversationsChange: (next: CoachConversation[]) => void;
  activeWorkoutMessages: CoachChatMessage[] | null; // null when no workout in progress
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
  onOpenSuggestFeatures?: () => void;
}
```

## Navigation Changes

### `src/types/index.ts`
```ts
// Before
export type AppTab = "saved" | "logs" | "coach" | "profile" | "charts";
// After
export type AppTab = "saved" | "logs" | "coach" | "profile" | "charts" | "ai_coach";
```

### `BottomNav.tsx`

Insert between the `"coach"` (Recovery) and `"profile"` tabs:
```ts
{
  key: "ai_coach",
  label: "Coach",
  icon: "chatbubbles-outline",
  activeIcon: "chatbubbles",
}
```

Tab order: **Workouts · Progress · Recovery · Coach · Profile**

## App.tsx Changes

### New state
```ts
const [coachConversations, setCoachConversations] = useState<CoachConversation[]>([]);
```

### Hydration
On sign-in (alongside other data loads): read `@fitfo:coach-conversations:${userId}` from AsyncStorage and set state.

On sign-out: clear `coachConversations` to `[]`.

### Active workout messages for Coach tab
Derive the current workout's live messages:
```ts
const activeWorkoutCoachMessages = activeSession?.startedAt
  ? (coachMessagesByStartedAt[activeSession.startedAt] ?? null)
  : null;
```

### On workout complete
After a workout finishes and coach messages exist for that session, append a new `CoachConversation` entry:
```ts
// type: "workout", id: startedAt, workoutTitle: session title, messages: final messages
```
Persist the updated list to AsyncStorage.

### New render branch
```ts
if (activeTab === "ai_coach") {
  return (
    <CoachScreen
      conversations={coachConversations}
      onConversationsChange={(next) => {
        setCoachConversations(next);
        void persistCoachConversations(currentUser.id, next);
      }}
      activeWorkoutMessages={activeWorkoutCoachMessages}
      themeMode={themeMode}
      userId={currentUser?.id}
      accessToken={accessToken}
      onOpenSuggestFeatures={openFeatureSuggestion}
    />
  );
}
```

## Conversation Auto-title Logic

- General chat: use the first ~40 chars of the first user message
- Workout chat: use `workoutTitle` (e.g. "Push Day") if available, otherwise `"Workout – Jun 18"`

## Out of Scope

- Backend sync of coach conversations (AsyncStorage only for now)
- Search/filter within conversation list
- Deleting individual conversations
- Conversation export
