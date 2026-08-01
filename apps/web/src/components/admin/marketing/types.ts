/**
 * Shared types for the marketing dashboard.
 *
 * These mirror the FastAPI service layer in apps/api/app/services/marketing_*.
 * They are deliberately permissive about extra keys (the backend adds fields
 * more often than the UI needs them) but strict about the ones the UI reads,
 * so a renamed column fails at build time rather than as an empty cell.
 */

export type Channel = "email" | "sms";
export type CampaignChannel = Channel | "multi";
export type CampaignStatus = "draft" | "active" | "paused" | "archived";
export type StepStatus = "enabled" | "disabled";
export type PromoMode = "none" | "derived" | "fixed";
export type DiscountScope = "first_month" | "forever" | "one_time";
export type ScheduleMode = "sequence" | "event" | "evergreen";
export type AudienceFilter = "all" | "attended" | "no_show" | "not_converted";

export type BlockType =
  | "heading"
  | "text"
  | "image"
  | "button"
  | "divider"
  | "spacer"
  | "list"
  | "quote"
  | "callout"
  | "promo"
  | "columns"
  | "social"
  | "video"
  | "html";

export type Block = {
  type: BlockType;
  hidden?: boolean;
  // heading / text / quote / callout / promo
  text?: string;
  html?: string;
  title?: string;
  headline?: string;
  terms?: string;
  code?: string;
  show_price?: boolean;
  author?: string;
  level?: number;
  size?: number;
  color?: string;
  align?: "left" | "center" | "right";
  accent?: string;
  background?: string;
  border?: string;
  // image / video
  url?: string;
  alt?: string;
  link_url?: string;
  thumbnail_url?: string;
  width_pct?: number;
  radius?: number;
  // button
  label?: string;
  full_width?: boolean;
  // divider / spacer
  thickness?: number;
  height?: number;
  // list
  items?: string[];
  style?: "bullet" | "check" | "cross" | "arrow" | "number";
  marker_color?: string;
  // columns / social
  columns?: Block[][];
  gap?: number;
  links?: { platform?: string; label?: string; url?: string }[];
};

export type Theme = {
  background: string;
  content_background: string;
  text_color: string;
  muted_color: string;
  accent: string;
  button_text_color: string;
  font_family: string;
  content_width: number;
  radius: number;
  padding: number;
};

export type MergeTag = { tag: string; label: string; fallback: string };

export type Campaign = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  funnel_key?: string | null;
  coach_id?: string | null;
  channel: CampaignChannel;
  kind: "journey" | "broadcast";
  status: CampaignStatus;
  timezone: string;
  send_hour_local: number;
  send_minute_local: number;
  quiet_start_hour: number;
  quiet_end_hour: number;
  send_weekdays: number[];
  default_delay_days: number;
  send_anchor: "enrollment" | "local_time";
  scheduled_at?: string | null;
  from_name?: string | null;
  from_email?: string | null;
  reply_to?: string | null;
  sms_from_number?: string | null;
  daily_send_cap: number;
  throttle_per_sec: number;
  auto_enroll: boolean;
  auto_enroll_sources: string[];
  exclude_customers: boolean;
  stop_on_conversion: boolean;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  activated_at?: string | null;
  step_count?: number;
  enrollment_counts?: Record<string, number>;
  // 236 — event-anchored and evergreen modes.
  schedule_mode: ScheduleMode;
  event_at?: string | null;
  event_url?: string | null;
  event_duration_minutes?: number | null;
  event_session_id?: string | null;
  email_gap_hours: number;
  sms_gap_hours: number;
  daily_budget_usd: number;
  max_messages_per_contact: number;
  // 237 — hand a finished contact straight to the next campaign.
  on_complete_campaign_id?: string | null;
  chain_on_statuses: string[];
};

export type Step = {
  id: string;
  campaign_id: string;
  step_index: number;
  name?: string | null;
  channel: Channel;
  delay_days?: number | null;
  send_hour_local?: number | null;
  send_minute_local?: number | null;
  subject?: string | null;
  preheader?: string | null;
  blocks: Block[];
  html_override?: string | null;
  text_override?: string | null;
  sms_body?: string | null;
  sms_message_type: "auto" | "sms" | "mms" | "rcs";
  sms_media_urls: string[];
  promo_mode: PromoMode;
  promo_code_fixed?: string | null;
  discount_percent?: number | null;
  discount_amount_usd?: number | null;
  trial_days?: number | null;
  discount_scope: DiscountScope;
  promo_expires_days?: number | null;
  cta_label?: string | null;
  cta_url?: string | null;
  status: StepStatus;
  settings: Record<string, unknown>;
  offer?: OfferPreview;
  message?: MessageStats;
  // 236 — event offsets and evergreen rotation.
  // offset_minutes null in event mode means "on registration", not "at the
  // event": a late registrant still needs their confirmation.
  offset_minutes?: number | null;
  audience_filter: AudienceFilter;
  weight: number;
  angle?: string | null;
  cooldown_days: number;
};

export type OfferPreview = {
  code: string | null;
  discount_percent: number;
  trial_days: number;
  discount_scope: DiscountScope;
  summary: string;
  terms: string;
  redeemable?: boolean;
  warning?: string | null;
};

export type MessageStats = {
  characters: number;
  encoding: string;
  segments: number;
  chars_per_segment: number;
  non_gsm_characters: string[];
  chars_until_next_segment: number;
};

export type Contact = {
  id: string;
  email?: string | null;
  phone?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  country?: string | null;
  city?: string | null;
  timezone?: string | null;
  source: string;
  source_detail?: string | null;
  // 238 — a nullable creator reference denormalized onto the contact itself
  // (previously coach-scoping only existed transiently, via list membership).
  // Null is a real value here, not "unknown": it means FitFo-wide (an app
  // signup, or a non-coach-scoped lead source), not "missing attribution."
  coach_id?: string | null;
  coach_source?: string | null;
  attributes: Record<string, unknown>;
  tags: string[];
  email_status: "subscribed" | "unsubscribed" | "bounced" | "complained" | "invalid";
  sms_status: "subscribed" | "unsubscribed" | "undeliverable" | "unknown" | "no_consent";
  converted_at?: string | null;
  created_at: string;
};

export type LeadList = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  campaign_id?: string | null;
  funnel_key?: string | null;
  auto_sources: string[];
  member_count?: number;
  created_at: string;
  // 238 — a list can instead be backed by a legacy blast-service segment
  // (paid, power_users, coach_clients, ...), materialised into real contact
  // rows on sync. This is a snapshot, refreshed on a tick, never a live view
  // — segment_synced_at / segment_last_count are what let the UI say so
  // honestly rather than imply the count is current.
  segment_key?: string | null;
  segment_spec?: Record<string, unknown>;
  segment_channel?: "email" | "sms";
  segment_synced_at?: string | null;
  segment_last_count?: number | null;
};

/** The keyword arguments `list_contacts` / `GET /contacts` actually understand — see marketing_segments.py's `_FILTER_KEYS`. */
export type ContactFilters = {
  list_id?: string;
  campaign_id?: string;
  search?: string;
  email_status?: string;
  sms_status?: string;
  tags?: string[];
  country?: string;
  source?: string;
  coach_id?: string;
  attributes?: Record<string, string>;
};

/** A named, reusable `ContactFilters` (migration 238, `marketing_saved_segments`). */
export type SavedSegment = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  filters: ContactFilters;
  // Cached from the last `runSegment` call — stale-but-labelled, same trade
  // as LeadList.segment_last_count.
  last_count?: number | null;
  last_run_at?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
};

export type Enrollment = {
  id: string;
  contact_id: string;
  status: string;
  step_cursor: number;
  next_due_at?: string | null;
  enrolled_at: string;
  last_sent_at?: string | null;
  stop_reason?: string | null;
  source?: string | null;
  contact?: Contact;
  registered_at?: string | null;
  attended_at?: string | null;
  last_email_at?: string | null;
  last_sms_at?: string | null;
  messages_sent?: number;
};

export type Readiness = {
  campaign_id: string;
  ready: boolean;
  blockers: string[];
  warnings: string[];
  enabled_steps: number;
  total_steps: number;
  audience_size: number;
  channels: string[];
};

export type CampaignSummary = {
  campaign: Campaign;
  steps: Step[];
  lists: LeadList[];
  enrollment_counts: Record<string, number>;
  readiness: Readiness;
  recent_changes: AuditRow[];
};

export type AuditRow = {
  id: string;
  actor?: string | null;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  summary?: string | null;
  created_at: string;
};

export type CapStatus = {
  channel: Channel;
  date: string;
  cap: number | null;
  used: number;
  remaining: number | null;
  messages_sent: number;
  cost_usd: number;
  unit: "segments" | "messages";
  exhausted: boolean;
  carrier_verified: boolean;
};

export type MarketingSettings = {
  engine_enabled: boolean;
  sms_daily_segment_cap: number;
  email_daily_cap: number;
  sms_carrier_verified: boolean;
  inbound_forward_email: string;
  inbound_forward_enabled: boolean;
  read_time_tracking_enabled: boolean;
  read_time_max_seconds: number;
  open_tracking_enabled: boolean;
  click_tracking_enabled: boolean;
  geo_tracking_enabled: boolean;
  default_from_name: string;
  default_from_email: string;
  default_reply_to: string;
};

export type Overview = {
  tables_ready: boolean;
  migration_file: string;
  channels: { email: { configured: boolean }; sms: { configured: boolean } };
  caps: { sms: CapStatus; email: CapStatus };
  allowed_prefixes: string[];
  settings: MarketingSettings;
  summary?: {
    campaigns: { total: number; active: number; paused: number; draft: number };
    today: {
      sends: number;
      email: number;
      sms: number;
      segments: number;
      cost_usd: number;
      failed: number;
    };
  };
  inbox?: InboxSummary;
};

export type InboxSummary = {
  total: number;
  open: number;
  pending_forward: number;
  failed_forward: number;
  by_channel: Record<string, number>;
  by_keyword: Record<string, number>;
};

export type InboundMessage = {
  id: string;
  channel: Channel;
  from_address: string;
  to_address?: string | null;
  subject?: string | null;
  body?: string | null;
  keyword?: string | null;
  contact_id?: string | null;
  campaign_id?: string | null;
  forward_status: "pending" | "forwarded" | "failed" | "skipped";
  forwarded_to?: string | null;
  forwarded_at?: string | null;
  forward_error?: string | null;
  handled_status: "open" | "closed";
  received_at: string;
  contact?: Contact | null;
};

export type CountryRate = {
  country_code: string;
  country_name: string;
  dial_prefix?: string | null;
  sms_usd?: number | null;
  mms_usd?: number | null;
  rcs_usd?: number | null;
  carrier_fee_usd: number;
  enabled: boolean;
  notes?: string | null;
  source?: string | null;
  verified_on?: string | null;
  unsaved?: boolean;
};

export type CostEstimate = {
  channel: Channel;
  recipients: number;
  steps: number;
  segments_per_message: number | null;
  cost_per_message_usd: number;
  total_usd: number;
  by_country: {
    country_code: string;
    country_name: string;
    recipients: number;
    rate_usd: number;
    enabled: boolean;
    segments: number;
    cost_usd: number;
  }[];
  unknown_country_recipients: number;
  blocked_countries?: string[];
  assumed_country?: string;
};

export type Analytics = {
  overview: {
    campaign_id: string;
    campaign: { key: string; name: string; status: string; channel: string };
    enrollments: Record<string, number>;
    totals: Record<string, number>;
    rates: Record<string, number>;
    read_time: { median_ms: number | null; sample: number; note: string };
    cost_note: string;
  };
  steps: StepPerformance[];
  links: { link_id: string; url: string; label?: string | null; step_id?: string | null; clicks: number; unique_clicks: number }[];
  geography: {
    countries: { country: string; events: number }[];
    cities: { city: string; events: number }[];
    unknown_events: number;
    note: string;
  };
  devices: {
    devices: { name: string; events: number }[];
    operating_systems: { name: string; events: number }[];
    clients: { name: string; events: number }[];
    proxied_events: number;
  };
  timeline: { date: string; sent: number; opens: number; clicks: number; unsubscribes: number }[];
};

export type StepPerformance = {
  step_id: string;
  step_index: number;
  name: string;
  channel: Channel;
  status: StepStatus;
  subject?: string | null;
  sent: number;
  delivered: number;
  bounced: number;
  failed: number;
  opens: number;
  human_opens: number;
  clicks: number;
  unsubscribes: number;
  open_pct: number;
  human_open_pct: number;
  click_pct: number;
  click_to_open_pct: number;
  unsubscribe_pct: number;
  median_read_ms: number | null;
  read_sample: number;
  cost_usd: number;
};

export type TestRecipient = {
  id: string;
  label: string;
  email?: string | null;
  phone?: string | null;
  added_by?: string | null;
  created_at: string;
};

export type EmailPreviewResult = {
  channel: "email";
  subject: string;
  html: string;
  text: string;
  offer: OfferPreview;
  links: string[];
};

export type SmsPreviewResult = {
  channel: "sms";
  body: string;
  message: MessageStats;
  offer: OfferPreview;
};

export type PreviewResult = EmailPreviewResult | SmsPreviewResult;

export type BlocksMeta = {
  block_types: BlockType[];
  merge_tags: MergeTag[];
  default_theme: Theme;
  lead_sources: { key: string; label: string }[];
};

// ---------------------------------------------------------------------------
// Template library (§6-G4) — apps/api/app/services/marketing_template_library.py
// ---------------------------------------------------------------------------

export type TemplateSource = "builtin" | "custom";

export type MarketingTemplate = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  channel: Channel;
  blocks: Block[];
  theme?: Theme | null;
  subject?: string | null;
  preheader?: string | null;
  sms_body?: string | null;
  // A 'builtin' template ships with the product and cannot be deleted — the
  // API refuses (marketing_template_library._assert_deletable); the gallery
  // must not offer a delete action for one.
  source: TemplateSource;
  category?: string | null;
  coach_id?: string | null;
  usage_count: number;
  created_by?: string | null;
  created_at: string;
  updated_at?: string | null;
};

// ---------------------------------------------------------------------------
// Cross-campaign, cross-creator reports (§6-G2) — GET /admin/marketing/reports
// ---------------------------------------------------------------------------

export type CampaignReportRow = {
  campaign_id: string;
  key: string;
  name: string;
  channel: CampaignChannel;
  schedule_mode: ScheduleMode;
  coach_id: string | null;
  status: CampaignStatus;
  sent: number;
  delivered: number;
  opens: number;
  human_opens: number;
  clicks: number;
  unsubscribes: number;
  open_pct: number;
  human_open_pct: number;
  click_pct: number;
  unsubscribe_pct: number;
  cost_usd: number;
};

/** One row per coach_id (null = the FitFo platform-wide bucket) — same shape as
 * CampaignReportRow's rate columns, summed across that creator's campaigns. */
export type CreatorReportRow = {
  coach_id: string | null;
  campaigns: number;
  sent: number;
  delivered: number;
  opens: number;
  human_opens: number;
  clicks: number;
  unsubscribes: number;
  cost_usd: number;
  open_pct: number;
  human_open_pct: number;
  click_pct: number;
  unsubscribe_pct: number;
};

export type ReportsOverview = {
  days: number;
  rows: CampaignReportRow[];
  by_creator: CreatorReportRow[];
};

// ---------------------------------------------------------------------------
// Systems panel — GET /admin/marketing/systems
// apps/api/app/services/marketing_systems.py
// ---------------------------------------------------------------------------

/** Free-text per system ("email", "sms", "email + sms", "dm", "push", ...) —
 * not a closed union, since declared-but-unprobed systems can add new ones
 * without a matching frontend change. */
export type MarketingSystemChannel = string;

/**
 * Every field here is deliberate (see marketing_systems.py's module
 * docstring). `enabled` is the tri-state the whole panel is built around:
 * `true` = confirmed sending, `false` = confirmed blocked (see `blocked_by`
 * for why), `null` = declared but not probed here — its real status only
 * lives on its own page. `stats` values are `null` rather than `0`
 * specifically to distinguish "confirmed zero" from "unknown, tables not
 * deployed" — a null stat must never render as 0.
 */
export type MarketingSystem = {
  key: string;
  name: string;
  what: string;
  channel: MarketingSystemChannel;
  scheduler_job: string;
  interval: string;
  kill_switch: string;
  migration?: string;
  tables_deployed: boolean | null;
  enabled: boolean | null;
  blocked_by: string[];
  /** Per-system shape — the drip's `enrolled_total` / `by_status` /
   * `emails_sent`, the engine's `active_campaigns` / `sends_total`, or `{}`
   * for a declared-but-unprobed system. Not a fixed shape across systems, so
   * read defensively and treat `null` as "unknown", never as zero. */
  stats: Record<string, unknown>;
  admin_path: string | null;
  superseded_by?: string | null;
  note?: string | null;
};

export type MarketingSystemsOverview = {
  systems: MarketingSystem[];
  scheduler_running: boolean;
  summary: { total: number; confirmed_sending: number; confirmed_blocked: number };
  note: string;
};

// ---------------------------------------------------------------------------
// 31-day coaching lead drip proxy — /api/admin/lead-drip/* (admin_lead_drip.py)
// A separate FastAPI router with its own tables and provider, reached through
// its own proxy rather than /admin/marketing/* — see marketing_systems.py's
// `superseded_by` note on why this and the campaigns engine must not both run
// unattended against the same leads.
// ---------------------------------------------------------------------------

/** GET /status with no `email` — per-status counts across every enrolled lead. */
export type LeadDripStatus = {
  total: number;
  by_status: Record<string, number>;
  /** False when migration 232 has not been applied, so nothing can run yet. */
  deployed?: boolean;
  /** Human-readable reason when `deployed` is false. */
  detail?: string | null;
};

/** POST /enroll — a scan of the lead tables for new, qualifying addresses. */
export type LeadDripEnrollResult = {
  candidates: number;
  enrolled: number;
  skipped_existing: number;
  skipped_suppressed: number;
  skipped_purchased: number;
  skipped_invalid: number;
  errors: number;
};

/** POST /tick — `dry_run: true` resolves what would send without writing or
 * sending anything; `dry_run: false` is a real send. */
/**
 * Result of sending the drip to one address for approval.
 *
 * Not a dry run: these are real emails, just all aimed at one inbox and with
 * nobody enrolled. It is how the sequence gets read end to end before any lead
 * receives it, and it runs on the server, so it needs no local Resend key.
 */
export type LeadDripTestSendResult = {
  to: string;
  days: number[];
  sent: number;
  failed: number;
  results: {
    day: number;
    status: "sent" | "failed";
    provider_message_id?: string | null;
    error?: string | null;
  }[];
};

export type LeadDripTickResult = {
  considered: number;
  sent: number;
  failed: number;
  would_send: number;
  skipped_not_due: number;
  skipped_claimed_elsewhere: number;
  unsubscribed: number;
  converted: number;
  completed: number;
  state_failed: number;
  errors: number;
  dry_run: boolean;
};
