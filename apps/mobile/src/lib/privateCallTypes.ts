/** Shared shapes for instant private 1:1 coach↔client Agora calls. */

export type PrivateCallStatus =
  | "none"
  | "ringing"
  | "active"
  | "ended"
  | "declined"
  | "missed"
  | "canceled";

export type PrivateCallMediaMode = "video" | "audio";

export interface PrivateCallJoin {
  call_id: string;
  provider: string;
  app_id: string;
  channel: string;
  token: string;
  uid: number;
  role: string;
  status: string;
  media_mode: PrivateCallMediaMode | string;
  token_expires_at?: string | null;
  coach_id?: string;
  client_id?: string;
  client_profile_id?: string;
}

export interface PrivateCall {
  id: string;
  coach_id: string;
  client_id: string;
  client_profile_id: string;
  status: PrivateCallStatus | string;
  media_mode: PrivateCallMediaMode | string;
  ringing_started_at?: string | null;
  answered_at?: string | null;
  ended_at?: string | null;
  ended_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  join?: PrivateCallJoin | null;
}

export const PRIVATE_CALL_NOTIFICATION_KIND = "private-call";
