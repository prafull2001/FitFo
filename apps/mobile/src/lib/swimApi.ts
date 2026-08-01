/**
 * Swim-vertical API client. Kept out of `api.ts` so the lift client surface is
 * untouched; every endpoint here 403s for a non-swim client by design.
 */
import { request } from "./api";
import type { CoachingProgram } from "../types";

export interface SwimIntakeSubmission {
  unit?: "yd" | "m";
  pool_length?: number;
  ability?: string;
  times?: Record<string, string>;
  weakness?: string[];
  goal?: string;
  race_week?: number;
  strokes?: string[];
  sessions_per_week?: number;
  session_minutes?: number;
  /** One or both of pool / open_water. Legacy clients may still send a string. */
  environment?: Array<"pool" | "open_water"> | "pool" | "open_water";
  equipment?: string[];
  strength_opt_in?: boolean;
  completed?: boolean;
}

export interface SwimIntakeRow {
  id?: string;
  client_id?: string;
  payload: SwimIntakeSubmission & { version?: number };
  completed_at?: string | null;
}

export interface SwimSessionLog {
  id: string;
  program_id?: string | null;
  week: number;
  day: number;
  /** completed | modified | partial | skipped. Absent reads as completed. */
  status?: string | null;
  session_name?: string | null;
  recommended_rpe?: number | null;
  actual_rpe?: number | null;
  completed_distance?: number | null;
  distance_unit?: "yd" | "m" | null;
  notes?: string | null;
  completed_at: string;
}

export async function getSwimIntake(
  accessToken: string,
): Promise<{ intake: SwimIntakeRow | null; steps: string[]; completed: boolean }> {
  return request("/coaching/client/swim/intake", { method: "GET", accessToken });
}

export async function submitSwimIntake(
  accessToken: string,
  body: SwimIntakeSubmission,
): Promise<{ ok: boolean; client_id: string; intake: SwimIntakeRow; program_id: string | null }> {
  return request("/coaching/client/swim/intake", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function getSwimProgram(
  accessToken: string,
): Promise<{ program: CoachingProgram | null }> {
  return request("/coaching/client/swim/program", { method: "GET", accessToken });
}

export async function logSwimSession(
  accessToken: string,
  body: {
    week: number;
    day: number;
    status?: string;
    session_name?: string;
    recommended_rpe?: number;
    actual_rpe?: number;
    completed_distance?: number;
    distance_unit?: "yd" | "m";
    notes?: string;
  },
): Promise<{ ok: boolean; log: SwimSessionLog }> {
  return request("/coaching/client/swim/sessions/log", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function listSwimSessionLogs(
  accessToken: string,
): Promise<{ logs: SwimSessionLog[] }> {
  return request("/coaching/client/swim/sessions", { method: "GET", accessToken });
}
