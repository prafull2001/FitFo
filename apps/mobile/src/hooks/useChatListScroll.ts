import { useCallback, useEffect, useRef, useState } from "react";
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const STICK_THRESHOLD_PX = 80;

interface SessionScrollState {
  offset: number;
  stickToBottom: boolean;
  lastReadId: string | null;
}

/** In-memory scroll memory so tab switches don't reset chat position. */
const sessionScroll = new Map<string, SessionScrollState>();

function defaultSession(): SessionScrollState {
  return { offset: 0, stickToBottom: true, lastReadId: null };
}

interface UseChatListScrollOptions<T extends { id: string }> {
  messages: T[];
  /** Stable key per chat surface (e.g. "community-room", "dm:threadId"). */
  surfaceKey: string;
}

export function useChatListScroll<T extends { id: string }>(
  listRef: React.RefObject<FlatList<T> | null>,
  { messages, surfaceKey }: UseChatListScrollOptions<T>,
) {
  const saved = sessionScroll.get(surfaceKey) ?? defaultSession();
  const stickToBottomRef = useRef(saved.stickToBottom);
  const scrollOffsetRef = useRef(saved.offset);
  const lastReadIdRef = useRef<string | null>(saved.lastReadId);
  const didInitialScrollRef = useRef(false);
  const prevMessageCountRef = useRef(0);
  const prevLastMessageIdRef = useRef<string | null>(null);
  const firstUnreadIndexRef = useRef<number | null>(null);

  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const [firstUnreadIndex, setFirstUnreadIndex] = useState<number | null>(null);

  const persistSession = useCallback(() => {
    sessionScroll.set(surfaceKey, {
      offset: scrollOffsetRef.current,
      stickToBottom: stickToBottomRef.current,
      lastReadId: lastReadIdRef.current,
    });
  }, [surfaceKey]);

  const scrollToLatest = useCallback(
    (animated = false) => {
      requestAnimationFrame(() => {
        listRef.current?.scrollToEnd({ animated });
      });
    },
    [listRef],
  );

  const jumpToLatest = useCallback(() => {
    stickToBottomRef.current = true;
    firstUnreadIndexRef.current = null;
    setShowJumpToLatest(false);
    setPendingNewCount(0);
    setFirstUnreadIndex(null);
    if (messages.length > 0) {
      lastReadIdRef.current = messages[messages.length - 1]!.id;
    }
    persistSession();
    scrollToLatest(true);
  }, [messages, persistSession, scrollToLatest]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      scrollOffsetRef.current = contentOffset.y;
      const distanceFromBottom =
        contentSize.height - contentOffset.y - layoutMeasurement.height;
      const atBottom = distanceFromBottom < STICK_THRESHOLD_PX;
      stickToBottomRef.current = atBottom;
      if (atBottom && messages.length > 0) {
        lastReadIdRef.current = messages[messages.length - 1]!.id;
        firstUnreadIndexRef.current = null;
        setShowJumpToLatest(false);
        setPendingNewCount(0);
        setFirstUnreadIndex(null);
      }
      persistSession();
    },
    [messages, persistSession],
  );

  const onContentSizeChange = useCallback(() => {
    if (messages.length === 0 || !didInitialScrollRef.current) return;
    if (stickToBottomRef.current) {
      scrollToLatest(false);
    }
  }, [messages.length, scrollToLatest]);

  useEffect(() => {
    if (messages.length === 0) {
      didInitialScrollRef.current = false;
      prevMessageCountRef.current = 0;
      prevLastMessageIdRef.current = null;
      firstUnreadIndexRef.current = null;
      return;
    }

    const lastMsg = messages[messages.length - 1]!;
    const lastId = lastMsg.id;
    const isNewTail =
      prevLastMessageIdRef.current !== null &&
      prevLastMessageIdRef.current !== lastId;
    prevLastMessageIdRef.current = lastId;

    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      prevMessageCountRef.current = messages.length;

      const session = sessionScroll.get(surfaceKey);
      if (session && !session.stickToBottom && session.offset > 0) {
        requestAnimationFrame(() => {
          listRef.current?.scrollToOffset({
            offset: session.offset,
            animated: false,
          });
        });
        if (session.lastReadId) {
          const readIdx = messages.findIndex((m) => m.id === session.lastReadId);
          if (readIdx >= 0 && readIdx < messages.length - 1) {
            firstUnreadIndexRef.current = readIdx + 1;
            setFirstUnreadIndex(readIdx + 1);
            setPendingNewCount(messages.length - 1 - readIdx);
            setShowJumpToLatest(true);
          }
        }
        stickToBottomRef.current = false;
        lastReadIdRef.current = session.lastReadId;
      } else {
        stickToBottomRef.current = true;
        lastReadIdRef.current = lastId;
        scrollToLatest(false);
        const retry = setTimeout(() => scrollToLatest(false), 120);
        persistSession();
        return () => clearTimeout(retry);
      }
      persistSession();
      return;
    }

    if (stickToBottomRef.current) {
      scrollToLatest(isNewTail);
      lastReadIdRef.current = lastId;
      firstUnreadIndexRef.current = null;
      setShowJumpToLatest(false);
      setPendingNewCount(0);
      setFirstUnreadIndex(null);
    } else if (messages.length > prevMessageCountRef.current) {
      const readIdx = lastReadIdRef.current
        ? messages.findIndex((m) => m.id === lastReadIdRef.current)
        : -1;
      const unreadFrom = readIdx >= 0 ? readIdx + 1 : 0;
      const newCount =
        readIdx >= 0 ? messages.length - 1 - readIdx : messages.length;
      if (
        firstUnreadIndexRef.current === null &&
        readIdx >= 0 &&
        readIdx < messages.length - 1
      ) {
        firstUnreadIndexRef.current = unreadFrom;
        setFirstUnreadIndex(unreadFrom);
      }
      setPendingNewCount(newCount);
      setShowJumpToLatest(newCount > 0);
    }

    prevMessageCountRef.current = messages.length;
    persistSession();
  }, [listRef, messages, persistSession, scrollToLatest, surfaceKey]);

  useEffect(() => () => persistSession(), [persistSession]);

  return {
    onScroll,
    onContentSizeChange,
    scrollEventThrottle: 16 as const,
    showJumpToLatest,
    pendingNewCount,
    firstUnreadIndex,
    jumpToLatest,
    scrollToLatest,
    stickToBottomRef,
  };
}
