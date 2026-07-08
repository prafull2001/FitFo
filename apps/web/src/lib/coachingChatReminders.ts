"use client";

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "fitfo:coach-dm-reminders";

function readReminderIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string" && id.length > 0));
  } catch {
    return new Set();
  }
}

function writeReminderIds(ids: Set<string>): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
}

export function useCoachingChatReminders() {
  const [reminderIds, setReminderIds] = useState<Set<string>>(() => readReminderIds());

  useEffect(() => {
    const sync = () => setReminderIds(readReminderIds());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const hasReminder = useCallback((clientId: string) => reminderIds.has(clientId), [reminderIds]);

  const setReminder = useCallback((clientId: string, active: boolean) => {
    setReminderIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(clientId);
      else next.delete(clientId);
      writeReminderIds(next);
      return next;
    });
  }, []);

  const toggleReminder = useCallback((clientId: string) => {
    setReminderIds((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      writeReminderIds(next);
      return next;
    });
    return !reminderIds.has(clientId);
  }, [reminderIds]);

  return { reminderIds, hasReminder, setReminder, toggleReminder };
}
