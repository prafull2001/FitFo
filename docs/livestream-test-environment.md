# Livestream test environment

FitFo coach livestreams use **Agora RTC** (not Mux/IVS/RTMP). There is no local
video media server — a test environment is a **separate Agora project** plus your
local/staging API + web/mobile clients.

## 1. Create an Agora test project

1. Open [Agora Console](https://console.agora.io/) → **Project Management** → **Create**.
2. Name it clearly, e.g. `FitFo Livestream Test` (never reuse prod App ID).
3. Enable **App Certificate** / token authentication.
4. Copy **App ID** and **App Certificate**.

Keep this project isolated from production so test channels and usage don’t mix.

## 2. Configure the API

In `apps/api/.env` (local) or your staging secrets:

```bash
COACHING_LIVE_PROVIDER=agora
AGORA_APP_ID=<test-project-app-id>
AGORA_APP_CERTIFICATE=<test-project-certificate>
AGORA_TOKEN_TTL_SECONDS=7200

# Optional defaults for the setup script
COACHING_LIVE_TEST_COACH_HANDLE=arjunkulkarni
COACHING_DEV_ACCESS_ENABLED=1
COACHING_DEV_CLAIM_COACH_HANDLE=arjunkulkarni

# For printed smoke URLs
FITFO_WEB_ORIGIN=http://localhost:3000
```

Restart the API after changing env vars.

## 3. Database

Ensure livestream migrations are applied on the Supabase project your API uses:

- `054_coaching_live_sessions.sql`
- `062_coach_livestream_provider.sql`
- `083_coaching_live_public.sql`
- `116_coaching_live_chat_mutes.sql`

## 4. Verify with the setup script

From `apps/api/`:

```bash
# Mint host + audience tokens (fails fast if Agora is missing)
python -m scripts.setup_livestream_test

# Also mint a Coach Hub claim code for a mobile viewer
python -m scripts.setup_livestream_test --seed-claim

# Optional: create a public live session row for join/chat testing
python -m scripts.setup_livestream_test --start-public

# Cleanup
python -m scripts.setup_livestream_test --end-live
```

## 5. Manual smoke matrix

| Role | Surface | Steps |
|------|---------|--------|
| **Host (web)** | Coach dashboard → **Calls** | Go live (paid or public). Allow camera/mic. |
| **Host (mobile)** | Coach app → Calls | Native/dev build only — Agora is unavailable in Expo Go. |
| **Audience (paid)** | Mobile Coaching hub → Live | Redeem claim code from `--seed-claim`, then join. |
| **Audience (public)** | Browser `/live/{handle}` | Guest join works for `is_public` lives (story links). |
| **Chat / mute** | Host Calls panel | Send chat as audience; mute from coach UI. |
| **End** | Host UI or `--end-live` | Session leaves `live` status; join should fail. |

### Useful URLs (local)

- Coach dashboard: `http://localhost:3000/coaching/dashboard`
- Public watch: `http://localhost:3000/live/<handle>`
- Duo story pages: `/live/jacob`, `/live/nuno`, `/live/jacob-and-nuno`

Point web/mobile at the same API that has the test `AGORA_*` keys
(`NEXT_PUBLIC_API_URL` / Expo `EXPO_PUBLIC_API_URL`).

## 6. Common failures

| Symptom | Cause |
|---------|--------|
| API `503` / `agora_not_configured` | Missing `AGORA_APP_ID` or `AGORA_APP_CERTIFICATE` on API |
| `agora_token_builder_missing` | `pip install agora-token-builder` in API venv |
| Black video as audience | Host never published, or wrong App ID between host/API |
| Mobile join noop | Running Expo Go — need a custom/dev client with `react-native-agora` |
| Can’t join paid live | No active entitlement — run `--seed-claim` and redeem |
| Duo co-host missing | Partner coach not in same community / not invited as co-host |

## 7. Automated tests

Unit tests mock Agora (no real network):

```bash
cd apps/api && python -m pytest tests/test_coaching_live.py -q
```

They do **not** replace a real two-device smoke against the test Agora project.

## 8. Production hygiene

- Never point local/staging clients at **prod** Agora credentials.
- Rotate the test certificate if it was ever committed or shared in chat.
- Prod deploy secrets should use the production Agora project only.
