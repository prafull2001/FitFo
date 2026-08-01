# FitFo marketing campaigns: the operator's guide

Everything that sends marketing email or SMS now lives in one place: **`/admin/campaigns`**. This guide is written for whoever runs campaigns, not for whoever maintains the code. Written 31 July 2026.

The old `/admin/sms` page is gone — it redirects here, and everything it did (channel health, opt-outs, inbound texts, one-off blasts, test sends) is a tab on this page.

---

## 1. The two kinds of thing you can send

| | **Broadcast** | **Campaign** |
|---|---|---|
| What it is | One message, sent once | A sequence of messages over days or weeks |
| Who gets it | Whoever is in the audience at the moment you press send | Everyone on the list, each on their own clock, including people who join tomorrow |
| Where | The **Broadcast** tab | The **Campaigns** tab |
| Example | "Coaching spots opened for August" | The 31-day nurture sequence for Jesse's leads |

Broadcasts are the old blast tool, unchanged. Campaigns are the new thing.

---

## 2. The four community campaigns

There is one campaign per community, each with its own copy, its own lead list, and its own schedule:

| Campaign | Leads come from | Notes |
|---|---|---|
| Jacob & Nuno — 31-day lead nurture | `coaching_2on1_presale_leads` | The 2:1 platform funnel. Promo codes resolve at the 2:1 checkout. |
| Jesse — 31-day lead nurture | `coaching_presale_leads` for Jesse's coach row | |
| Gabe — 31-day lead nurture | `coaching_presale_leads` for Gabe's coach row | |
| Nirv — 31-day lead nurture | `coaching_presale_leads` for Nirv's coach row | Nirv has a creator handle but may not have a coaching storefront row yet. If not, the campaign still sends email normally — it just cannot mint per-coach discount codes until one exists. The seed screen tells you which state it is in. |

They are created by pressing **Seed community campaigns** on the Overview tab. That button is safe to press twice: it skips anything that already exists and never overwrites copy you have edited.

**Everything is created as a draft.** Seeding sends nothing.

---

## 3. Getting a campaign live — the five gates

Nothing sends until *all five* of these are true. This is deliberate; each one is a separate mistake somebody could otherwise make at 2am.

1. **The database migrations are applied.** `apps/api/sql/235_marketing_engine.sql`, then `236_marketing_modes.sql`, run in the Supabase SQL editor in that order. The Overview tab shows a banner until this is done.
2. **The channel is configured.** Email needs `RESEND_API_KEY`. SMS needs `TELNYX_API_KEY` and `TELNYX_FROM_NUMBER`. Shown as dots on the Overview tab.
3. **The campaign passes its readiness check.** Every enabled step needs content and (for email) a subject; a lead list must be attached. Blockers are listed in plain English on the campaign's Settings tab and the Activate button stays disabled until they are cleared.
4. **The campaign is Active.** Press Activate and type the campaign name to confirm.
5. **The engine master switch is on.** Settings tab → *Marketing engine enabled*. One switch stops every campaign at once; it starts off.

The master switch is the emergency brake. If anything looks wrong, turn it off — active campaigns stay configured but nothing sends on the next tick.

---

## 4. Editing a message

Campaigns → pick a campaign → **Steps** → pick a day.

The editor is block-based. Add a heading, some text, a checklist, a promo code, a button; drag to reorder; click any block to change its colour, size, alignment, and spacing on the right. The preview on the right is **rendered by the server using the exact code that sends the email**, so what you see is what goes out.

### Merge tags

Type or insert `{{first_name}}`, `{{coach_name}}`, `{{promo_code}}`, `{{discount}}`, `{{cta_url}}` and so on. Every tag has a fallback, so a contact with no first name reads "Hey there," not "Hey ,".

### The offer

Each step has its own offer settings:

- **Promo mode `derived`** mints a unique, unguessable code for that campaign and percentage. On a coach campaign it creates a real `coaching_promo_codes` row; on the Jacob & Nuno funnel the code is recomputed at checkout instead of stored.
- **Promo mode `fixed`** uses a code you type. The editor checks it against the actual checkout and tells you if it will not redeem.
- **Discount scope** defaults to *first month only*, which is what keeps coach recurring revenue whole.

If a code will not work at checkout, the editor says so in an orange box. Do not ship a step showing that warning — a broken discount code is worse than no discount.

### Advanced

`html_override` replaces the block editor's output entirely with raw HTML you paste. Useful once; a trap afterwards, because the visual editor stops affecting that step. The editor warns you.

---

## 5. Scheduling

On the campaign's Settings tab:

- **Timezone** — the campaign default. A contact whose own timezone we know gets theirs instead, because quiet hours are a legal constraint in the *recipient's* local time.
- **Send hour** — when a message should land.
- **Quiet hours** — defaults to 8am–9pm, which is the federal rule. A message that comes due outside the window waits; it is never delivered early or at 3am.
- **Days of the week** — a message due on an excluded day moves to the next allowed one.
- **Delay between steps** — the campaign default, overridable per step.
- **Anchor** — *Fixed local time* sends everyone at the same hour. *Recipient's signup hour* keeps each person on the clock they originally signed up at.

A message more than 36 hours late is skipped rather than sent, and the sequence moves on. "Day 4" arriving a week after day 3 reads as a broken system.

---

## 6. Lead lists

Each campaign has at least one list. Lists are **live, not a snapshot**: every 10 minutes the engine pulls newly-arrived leads from the source tables onto the list and enrolls them, so a campaign running for a month still picks up somebody who signed up an hour ago. That is the *Automatically add from* setting.

You can also:

- **Import** — paste a CSV with headers, or one email/phone per line.
- **Add one** by hand.
- **Remove from list** — recorded with a reason and kept, so "why did this person stop getting emails" is answerable a year later.
- **Unsubscribe** — different from removing. This suppresses them across *every* FitFo campaign, permanently, and cannot be undone from the list view.

### Who is automatically excluded

Anyone who has **ever** been a customer is never enrolled — not just current customers. Someone who subscribed and cancelled is not a cold lead, and pitching them "25% off your first month" as if we had never met is the worst thing this system could do. That check reads the coaching entitlements, the coach rosters, and the 2:1 payment markers.

Anyone who converts *mid-sequence* is stopped on the next tick.

---

## 7. What you can measure, and what you cannot

The Analytics tab is honest about this, and so is this guide.

| Metric | How good is it |
|---|---|
| Delivered / bounced / complained | **Solid.** From Resend's webhook. |
| Clicks | **Solid.** Every link is rewritten through a redirect we own. |
| Opens | **Approximate.** A tracking pixel only fires if images load. Apple Mail Privacy Protection and Gmail's image cache fetch it automatically, which inflates opens and hides the reader's device and location. Those are flagged and reported separately as *human opens*. |
| Read time | **Approximate, and only for non-proxied opens.** The pixel is streamed slowly; the client holds the connection while the message is on screen. Below about 20 readers the number means nothing and the UI says so. |
| Geography | **Partial.** Comes from CDN geo headers. An IP lookup only happens if you configure `MARKETING_GEOIP_URL` — sending recipient IP addresses to a third-party service is a decision to make deliberately, not a default. Phone numbers are placed by dial prefix, which is exact. |
| Cost | **Estimated**, from the country rate table. Not an invoice. |

Use *human open rate* when judging copy. Use plain open rate only when comparing against your own history.

---

## 8. Money and limits

The **Pricing** tab has a calculator: paste a message, get the character count, the encoding, the segment count, and the projected cost broken down by recipient country.

### The two rules that cost the most

1. **Stay at one segment.** Plain text gives you 160 characters. A single emoji, smart quote, or curly apostrophe flips the whole message to unicode and the budget drops to 70 — roughly doubling the cost of every message in the campaign. The calculator names the exact offending characters.
2. **Stay under the daily cap.** T-Mobile caps an unvetted 10DLC brand at **2,000 segments a day** and silently drops everything past it — no error, no bounce, just messages that never arrive. The engine stops sending when it reaches the cap rather than trusting the carrier to say so. External brand vetting (~$41.50, one-time) lifts this to 200,000/day; order it before the first big campaign, not after a capped one.

Roughly: **$8.50 per 1,000 single-segment US texts**, and about **$0.40 per 1,000 emails**.

### Country pricing

The country rate table is a maintained snapshot of Telnyx's published rates — Telnyx offers no pricing API, so nothing here updates itself. Every row is editable and stamped with the date it was last verified. Only `+1` is enabled for live sending by default; a country priced in the table but absent from `SMS_MARKETING_ALLOWED_PREFIXES` still will not send.

---

## 9. Replies

Every inbound text lands in the **Inbox** tab and is automatically forwarded to **support@fitfo.app** as an email you can reply to. STOP / START / HELP are logged but not forwarded — they are handled automatically and would bury the real replies.

Each reply is matched to the contact and the campaign it is answering, and can be marked handled.

---

## 10. Testing with your own email or phone

Test sends bypass the opt-out list, so the destination has to be pre-declared:

1. Settings tab → **Test recipients** → add your own email and/or phone.
2. Open any step → **Send test** → pick yourself.

Email test sends arrive with `[TEST]` in the subject. Test sends never touch analytics, never advance anybody's position in a sequence, and never consume an idempotency slot — but they **do** count against the daily carrier cap, because the carrier counts them.

---

## 11. The SMS template

There is a 31-step SMS sequence sitting in draft called *SMS nurture template (31 days)*. It is deliberately not active.

A daily text to ~400 leads is roughly **$100 a month** before opt-outs, and a daily cadence is far above the one-to-four marketing texts a month that keeps opt-out rates healthy. When you want an SMS sequence: duplicate the template, cut it to the days that earn their place, then activate.

Every one of the 31 messages is written to stay inside a single segment *after* the link expands — including the longest link the system produces.

---

## 11b. The three campaign shapes

A campaign's **schedule mode** decides what its steps hang off. All three use the same editor, the same analytics, the same suppression, and the same duplicate-send lock.

| Mode | Steps are… | Use it for |
|---|---|---|
| **Sequence** | `delay_days` forward from the moment somebody enrolls | The 31-day community nurture |
| **Webinar event** | offsets in minutes around a fixed `event_at` | A webinar or live session |
| **Evergreen** | a rotating pool with no order and no end | The never-converted lead engine |

### The webinar funnel

Ships as a draft called **Webinar funnel — reminders + replay**, with sixteen steps:

| When | Channel | What |
|---|---|---|
| On registration | SMS + email | Confirmation and join link |
| 24 hours before | SMS + email | Reminder. **Sells nothing** — it re-states the problem they registered to solve. Pitching here suppresses show-up. |
| 6 hours before | email | Morning-of, while the day is still being planned |
| 1 hour / 15 min before | SMS | The countdown |
| Live | SMS + email | "We're live" |
| +15 / +20 min | SMS + email | The recovery touch, **no-shows only** |
| +1 / +2 / +3 days | SMS + email | The replay sequence, **no-shows only** |

Three things about it are worth knowing before you use it:

- **The confirmation is anchored to registration, not to the event.** Somebody who registers twenty minutes before you go live still gets their join link. Everything else is relative to the event time.
- **A late registrant does not get the backlog.** Each reminder has a usefulness window — 20 minutes for the countdown texts, 12 hours for the 24-hour email. Anything whose moment has passed is skipped for good rather than delivered late.
- **Event reminders ignore quiet hours on purpose.** A "15 minutes to go" text delivered an hour later is worse than not sending it. Before you activate, the readiness panel names every reminder that would land outside 8am–9pm local so you can move the event time if that is not what you want.

The **no-show branch** is where most of the revenue is. It only fires once the event has actually started — nobody has failed to attend a webinar that has not happened. Attendance comes from the linked live session if you set `event_session_id`; otherwise mark attendance yourself.

**Running one per creator.** Different coaches run webinars at different times, so each gets its own copy:

1. Duplicate the webinar campaign and name it for the creator. Duplicating also creates a fresh, empty registrant list with the same source settings — it never copies the other creator's registrants across.
2. Set the **Creator** on the copy. That controls both whose name and brand appear in the copy, and — because the RSVP lead source is coach-scoped — which registrants get pulled in. With no creator set, it pulls RSVPs across every coach, which is only right for a platform-wide session.
3. Set the **event date and time**.
4. Optionally set **event_session_id** to a live session so attendance (and therefore the no-show replay branch) resolves automatically from who actually turned up.
5. Activate.

Readiness blocks activation until the event date is set, because every offset is meaningless without it.

**Where registrants come from.** The registrant list pulls from *Webinar / live RSVPs* by default — presale-lead rows carrying a live-stream source or `live_rsvp` kind, filtered to the campaign's creator. You can add any other source, import a CSV, or add phone numbers and emails by hand; all three feed the same list.

### The evergreen nurture

Ships as a draft called **Evergreen nurture — never-converted leads**: 12 email angles and 5 SMS angles that rotate indefinitely until the lead buys or opts out.

- **Email daily, SMS every ~2.5 days.** Separate per-channel gaps, because email is effectively free (~$0.0004) and a text is 20× the price and 100× the irritation.
- **Rotation is deterministic, not random.** The message someone has seen least often wins, then the heaviest weight, then step order. The same inputs always pick the same next message — which is what makes a bad send reproducible instead of a ghost.
- **Cooldown per message.** 45 days for email, 60 for SMS, so nobody gets the same argument twice in a season.
- **A daily budget, defaulted to $30.** An evergreen campaign has no natural end, so without a budget it has no ceiling on spend either. When the campaign hits it, it stops for the day and resumes tomorrow — prioritising whoever has gone longest without hearing from us.
- **A 200-message ceiling per contact**, as a backstop against a rotation bug becoming a decade of email.
- **Anyone who converts drops out on the next tick**, and past customers are never enrolled at all.

Set `weight` to 0 on any message to pull it out of rotation without deleting it.

### How the two connect

Each community's 31-day drip is wired to hand its finishers to the evergreen rotation (`on_complete_campaign_id`). A lead who reaches day 31 without buying is the warmest lead you have; without the hand-off they simply stop hearing from you.

Only a clean **completion** chains. Somebody who converted, unsubscribed, or hard-failed is never handed into a nurture rotation — that is `chain_on_statuses`, and it defaults to `['completed']` for exactly this reason. A chained enrollment records `chained_from_campaign_id`, so you can always see where somebody came from.

---

## 12. Unsubscribes and the law

- Every marketing email carries a working unsubscribe link and an RFC 8058 one-click header, so mail clients show a native Unsubscribe button. Offering it measurably reduces spam complaints, which is what protects deliverability for every other campaign.
- One unsubscribe stops **every** sequence, not just the one they clicked. Somebody who says "stop emailing me" from Jesse's campaign has not opted into Gabe's the next morning.
- A hard bounce or a spam complaint suppresses the address permanently.
- SMS marketing requires prior express written consent, captured at signup (`profiles.sms_opt_in_at`). Never import a purchased list. TCPA exposure is $500–$1,500 **per message**.
- The unsubscribe page never confirms whether an address is on the list, so it cannot be used to test who is a customer.

---

## 12a. "Is anything actually sending?" — the Systems tab

Open **Campaigns → Systems**. It lists every automated sender FitFo has and gives each a hard verdict: **Sending**, **Blocked**, or **Not probed** — with the specific reasons spelled out.

This tab exists because of a real failure. The 31-day coaching lead drip was built, its scheduler job was registered, and everyone believed it had been emailing 459 leads for weeks. It had sent nothing. Three things stopped it silently:

1. Its migration (`232_coaching_lead_drip.sql`) was never applied, so its tables did not exist.
2. The job returns immediately when `RESEND_API_KEY` is unset.
3. **It had no UI at all** — the backend endpoints existed but no web proxy did, so `/api/admin/lead-drip/status` 404'd. "Is the drip running?" was unanswerable without SSH.

Zero opt-outs across 459 leads was the giveaway: send fourteen thousand emails and somebody unsubscribes. Nobody had.

The single loudest thing on that tab is `scheduler_running`. Only one replica runs the scheduler behind HAProxy, so a "no" can be normal — but it is also the most common reason an operator swears a campaign is on and nothing arrives.

**Never trust "the campaign says active".** Active means configured. Sending means this tab says Sending.

---

## 12b. Deploying this — the runbook

Do these in order. Steps 1–3 change nothing a customer can see; nothing sends until step 6.

**1. Apply the migrations, in this order.** In the Supabase SQL editor:

```
apps/api/sql/235_marketing_engine.sql
apps/api/sql/236_marketing_modes.sql
apps/api/sql/237_marketing_chaining.sql
apps/api/sql/238_marketing_workspace.sql
```

There is a second, unrelated file also numbered 235 (`235_swim_vertical.sql`, the swim vertical). Run it too if it has not been run — duplicate numbers are already normal in this repo. All four marketing migrations are idempotent: re-running one is safe and does nothing.

**2. Set the environment variables on the droplet.** These matter most:

| Var | Why it matters |
|---|---|
| `PUBLIC_API_URL` | Tracking links inside emails are built from it. **Wrong or unset and every open and click is silently lost.** |
| `DRIP_PROMO_SECRET` | Derives every promo code. Set it explicitly — the fallback is the Supabase service key, so rotating that key would invalidate every live discount link. |
| `MARKETING_IP_SALT` | Salt for hashing recipient IPs. |
| `RESEND_WEBHOOK_SECRET` | Delivery, bounce and complaint events. |
| `MARKETING_GEOIP_URL` | Optional. Unset means geography comes from CDN headers only and no recipient IP leaves our infrastructure. |
| `DISABLE_MARKETING_ENGINE` | Kill switch for the scheduler job. |

`ADMIN_USERS_ENABLED`, `RESEND_API_KEY`, `TELNYX_API_KEY`, `TELNYX_FROM_NUMBER` are already set in production.

**3. Deploy `apps/api`.** This is the step everything else waits on. Until the droplet ships this code, the dashboard's Campaigns, Inbox, Pricing, Reports and Settings tabs all return 404 and running the SQL accomplishes nothing — no deployed code reads those tables. You can confirm it worked with:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://api.fitfo.app/m/u/probe
```

**200** means the marketing routes are live (that endpoint deliberately returns a page for any token, so it cannot be used to test whether an address is on the list). **404** means the deploy has not taken.

**4. Deploy `apps/web`** if it is not already current.

**5. Seed the campaigns.** Overview tab → *Seed community campaigns*. Safe to press twice; it skips anything that exists and never overwrites edited copy. Everything is created as a **draft**.

**6. Send yourself a test before anything else.** Settings → Test recipients → add your own email and phone. Then open any step → Send test. Test sends bypass the suppression list, which is exactly why the destination has to be on that allowlist first.

**7. Activate.** Two switches, both yours:
   - Each campaign individually (type the campaign name to confirm).
   - The engine master switch, under Settings. This is the emergency brake — one click stops every campaign at once.

**8. Turn off the old drip.** Set `DISABLE_LEAD_DRIP=1` once the Jacob & Nuno campaign is active, or `coaching_lead_drip` and this engine will both enroll the same leads.

### What to watch in the first 24 hours

- **Inbox tab** — replies arrive there and forward to support@fitfo.app.
- **Pricing tab** — the daily carrier cap. T-Mobile drops silently past 2,000 segments/day for an unvetted brand; the engine stops before that rather than trusting the carrier to say so.
- **Suppression tab** — if a send produces more than ~2% opt-outs, the message or the frequency is wrong.
- **Reports** — use *human open rate*, not the raw one. The raw number includes Apple and Gmail privacy proxies opening mail nobody read.

---

## 13. Where things are, for engineers

| Piece | File |
|---|---|
| Schema | `apps/api/sql/235_marketing_engine.sql`, `236_marketing_modes.sql` |
| Data access, settings, audit | `app/services/marketing_db.py` |
| Block → email HTML renderer | `app/services/marketing_blocks.py` |
| Campaign + step CRUD, readiness | `app/services/marketing_campaigns.py` |
| Contacts, lists, lead sync | `app/services/marketing_contacts.py` |
| Scheduling, claiming, sending | `app/services/marketing_engine.py` |
| Open/click/read-time tracking | `app/services/marketing_tracking.py` |
| Segments, country rates, caps | `app/services/marketing_pricing.py` |
| Promo codes → checkout | `app/services/marketing_promo.py` |
| Inbound capture + forwarding | `app/services/marketing_inbound.py` |
| Reporting | `app/services/marketing_analytics.py` |
| Seed content (31-day arc) | `app/services/marketing_templates.py`, `marketing_seed.py` |
| Admin API | `app/routers/admin_marketing.py` |
| Public tracking endpoints | `app/routers/marketing_public.py` (`/m/o`, `/m/c`, `/m/u`) |
| Dashboard | `apps/web/src/app/admin/campaigns/page.tsx` + `components/admin/marketing/` |
| Tests | `apps/api/tests/test_marketing_engine.py` |

Scheduler jobs (APScheduler, `notification_scheduler.py`): `marketing_engine` every 10 min, `marketing_inbound` every 5 min, `marketing_suppression` every 6 hours. `DISABLE_MARKETING_ENGINE=1` turns the send job off entirely.

### Environment variables

| Var | Purpose |
|---|---|
| `RESEND_API_KEY`, `RESEND_FROM` | Email sending |
| `RESEND_WEBHOOK_SECRET` | Delivery/bounce/complaint events |
| `TELNYX_API_KEY`, `TELNYX_FROM_NUMBER`, `TELNYX_MESSAGING_PROFILE_ID`, `TELNYX_PUBLIC_KEY` | SMS |
| `SMS_MARKETING_ALLOWED_PREFIXES` | Country allowlist for live sends (default `+1`) |
| `PUBLIC_API_URL` | Base for tracking links inside emails — **must be set correctly or opens and clicks are lost** |
| `DRIP_PROMO_SECRET` | Derives every promo code. Rotating it invalidates all outstanding codes. Set it explicitly; the fallback is the Supabase service key. |
| `MARKETING_IP_SALT` | Salt for hashing recipient IPs |
| `MARKETING_GEOIP_URL` | Optional IP → location lookup. Unset means header-based geo only. |
| `DISABLE_MARKETING_ENGINE` | Kill switch for the scheduler job |

The old `coaching_lead_drip` (`app/services/drip_days/`) still exists and still runs on its own 20-minute tick. It shares the same suppression lists and the same "never cold-pitch a past customer" gate, so the two cannot contradict each other — but once the Jacob & Nuno campaign here is active, set `DISABLE_LEAD_DRIP=1` so the same leads are not enrolled in both.
