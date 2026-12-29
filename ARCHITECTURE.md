# Purple Voice — Architecture

**Status:** living document. When you change how a system works, change the section
that describes it in the same commit. A stale map is worse than none.

Companion documents: [DEPLOYMENT.md](DEPLOYMENT.md) (servers, providers, updates) ·
[BRAND.md](BRAND.md) (design system) · [.env.example](.env.example) (configuration).

---

## 1. What this is

Purple Voice is a platform for creating, managing and running **AI voice agents that
handle sales conversations over the phone**. Customers connect their own carrier
numbers (Twilio, Plivo, SuperPhone). Purple Voice staff choose and key each
customer's AI layer (OpenAI Realtime, Gemini Live, or Claude / OpenAI / Gemini with
Deepgram speech), and Purple Voice runs the calls on its VPS.

One product, five faces:

| Face | Who | Where |
|---|---|---|
| **Public website** | visitors | `apps/web/src/app/(site)` — home, pricing, FAQ, blog, contact, CMS pages |
| **Subscriber dashboard** | subscribers | `apps/web/src/app/dashboard` |
| **Admin panel (CMS + CRM)** | admins, super admins | `apps/web/src/app/admin` |
| **API** | all of the above, carriers, developers | `apps/api/src` (Express) |
| **Voice runtime** | live calls | `apps/api/src/voice` (WebSocket media bridge) + `apps/api/src/worker.ts` (dialer) |

---

## 2. Roles and permissions

| | Visitor | Subscriber | Admin | Super admin |
|---|:-:|:-:|:-:|:-:|
| Website, pricing, blog, contact | ✓ | ✓ | ✓ | ✓ |
| Sign up, own workspace & billing | ✓ (sign-up) | ✓ | | |
| Connect numbers, create agents, run campaigns | | ✓ *paid plan only, within plan limits* | ✓ *inside a customer's workspace* | ✓ *also in the platform's own workspace* |
| All subscriber workspaces, help set up ("Open their dashboard") | | | ✓ | ✓ |
| Manage subscriptions (plan, status, dates, overrides) | | | ✓ | ✓ |
| Website pages, blog, FAQs, media, SEO & analytics settings | | | ✓ | ✓ |
| Leads (CRM) and support queue | | | ✓ | ✓ |
| Revenue, MRR, churn & usage insights | | | | ✓ |
| Plans & pricing, staff, security (captcha), website theme, audit log | | | | ✓ |

Enforcement lives in the API, never the UI:

- `middleware/auth.ts` — `authenticate`, `requireStaff`, `requireSuperAdmin`. The user
  row is re-read on every request, so suspensions and role changes apply instantly.
- `middleware/workspace.ts` — every dashboard request resolves **one** workspace.
  Subscribers always get their own (any header is ignored). Staff name a workspace
  with `X-Workspace-Id`; that is how "Open their dashboard" works, and every write
  made that way is audited with the staff member as actor.
- `middleware/entitlements.ts` — `requireActiveSubscription` and `requireFeature(key)`.
  Reading history never needs a subscription; connecting numbers, creating agents
  and placing calls do.
- The Next.js middleware (`apps/web/src/middleware.ts`) only redirects for comfort; it
  is not a security boundary.

**Our workspace.** Super admin → *Our workspace* opens the platform's own workspace
(`Workspace.internal`, created on first use by `services/internal-workspace.ts`) in
the regular dashboard, the same way staff open a customer's. It is on the Enterprise
plan with a manual subscription that never lapses, uses the platform's AI keys, and is
left out of the subscriber list and revenue insights.

---

## 3. Plans and entitlements

Defaults live in `packages/shared/src/plans.ts` and are seeded into the `Plan` table;
super admins edit prices, minutes and limits from **Admin → Plans & pricing**
without a deploy. `null` means unlimited, `0` means the feature is off.

| | Free | Basic $19/mo | Pro $299/mo | Enterprise |
|---|---|---|---|---|
| Call minutes / month | 100 | 1,000 | 20,000 | custom |
| AI agents | 1 | 1 | unlimited | unlimited |
| Phone numbers | 1 | 1 | unlimited | unlimited |
| Campaigns | 1 | 1 | unlimited | unlimited |
| Contacts per campaign | 100 | 100 | unlimited | unlimited |
| App integrations | 1 | 2 (Google Calendar + 1) | unlimited | unlimited |
| Concurrent calls | 1 | 2 | 10 | 50 |
| Prompts, booking, summaries, Google Calendar | ✓ | ✓ | ✓ | ✓ |
| Live call transfer | | ✓ | ✓ | ✓ |
| Webhooks, developer API, detailed insights, AI support assistant, priority support, advanced automations | | | ✓ | ✓ |

**Free** is not a subscription row: `getEntitlements` returns the Free plan for any workspace
without a live paid subscription (never subscribed, a checkout not finished, or a paid plan
that ended), with minutes counted per calendar month. Free has no checkout and no MRR;
switching the Free plan off in Admin → Plans takes it away.

Phone-number rental and AI usage are billed by those providers on the customer's own
accounts and are never part of a plan.

`services/entitlements.ts` merges the plan with per-workspace overrides
(`Subscription.customLimits`, `customMinutes`, `customPriceCents` — how Enterprise is
modelled) into an `Entitlements` object. `assertWithinLimit()` throws
`403 plan_limit`; a missing subscription throws `402 subscription_required`. The
dashboard receives the same object to grey out what the plan lacks.

**Concurrent calls** is not a marketing limit: it protects the shared 2-core VPS.

---

## 4. Stack and why

| Layer | Choice | Why |
|---|---|---|
| Web | Next.js 15 (App Router), React 19, TypeScript | Server-rendered, statically generated public pages (SEO, 90+ PageSpeed), one app for site + dashboard + admin |
| Styling | Tailwind 3 over CSS variables | Every colour, font, radius, shadow and spacing value is a token in `apps/web/src/styles/tokens.css`; change it once, it changes everywhere |
| API | Node 20, Express 5, TypeScript | As specified. Express 5 propagates async errors, so routes stay flat |
| Database | PostgreSQL 16 via Prisma 6 | As specified. Parameterised queries only |
| Validation | Zod schemas in `packages/shared` | One schema for the form, the API contract and the DB write |
| Realtime | `ws` WebSocket server inside the API process | Carrier audio streams; no extra service |
| Jobs | A separate worker process with `FOR UPDATE SKIP LOCKED` | No Redis needed on a 4 GB box |
| Images | sharp (WebP), local disk or any S3-compatible bucket | See §13 |
| Billing | Stripe, Razorpay and PayPal over their REST APIs | Hosted checkout, signed/verified webhooks; no SDK version churn |

**Why this fits a KVM 2 (4 GB RAM, 2 vCPU):** three Node processes (web ≈ 500 MB,
api ≈ 300 MB, worker ≈ 150 MB) plus Postgres tuned to 1 GB of shared buffers. Live
calls pass μ-law audio straight through — the server never transcodes audio — so a
call costs a WebSocket pair and a little JSON, not CPU. See DEPLOYMENT.md § Capacity.

---

## 5. Repository layout

```
packages/shared/         plans, roles, enums, zod schemas, model lists (@pv/shared)
apps/api/
  prisma/schema.prisma   the whole data model;  prisma/seed.ts
  src/
    config/env.ts        every env var, parsed once; bad config stops boot
    lib/                 prisma, logger, crypto (AES-GCM, hashing), password (scrypt),
                         jwt, signed URLs, SSRF guard, CSV, mailer, audit
    middleware/          auth, workspace, entitlements, origin (CSRF), rate limits, errors
    services/            entitlements, subscriptions, billing-sync, payment-gateways, stripe, razorpay, paypal, calls, media, storage,
                         settings, captcha, revalidate, google-calendar, ai-settings,
                         ai-keys, ai/*
    modules/             HTTP routers: auth, public, billing, workspace/*, admin/*,
                         super, developer-api
    telephony/           carrier adapters (twilio, plivo, superphone) + webhook routes
    voice/               media server, transports, call session, prompt, tools,
                         audio (μ-law codec, resamplers), engines/ (openai-realtime,
                         gemini-live, cascaded, deepgram), llm/ (claude, openai, gemini)
    events/              emitEvent → webhooks, Zapier, automations
    jobs/                dialer, webhook delivery, maintenance
    server.ts            HTTP + WebSocket process
    worker.ts            background process
  test/                  vitest unit tests
apps/web/
  src/app/(site)/        public website          src/app/(auth)/  sign-in / sign-up
  src/app/dashboard/     subscriber dashboard    src/app/admin/   admin + super admin
  src/components/        brand/, site/<page>/, dashboard/, admin/, charts/, forms/, ui/
  src/lib/               api client, session, workspace context, server-side readers
  src/styles/            tokens.css (design tokens), globals.css
  public/images/<page>/  static images, one folder per page (WebP only)
deploy/                  nginx, PM2, Postgres tuning, server setup, deploy, backup,
                         remote-deploy.sh (CI forced command), cloudpanel/ (setup.sh,
                         vhost.conf, enable-auto-deploy.sh)
.github/workflows/       ci.yml (checks), deploy.yml (green main → production)
```

---

## 6. Runtime topology

```
                         ┌──────────────── VPS (Ubuntu 24.04, 4 GB / 2 vCPU) ────────────────┐
 Browser ──HTTPS──▶ nginx ─┬─ /            ─▶ pv-web    Next.js :3000                        │
                           ├─ /api/*       ─▶ pv-api    Express :4000 ──┐                    │
 Twilio / Plivo ─webhooks─▶├─ /api/telephony/*                          ├──▶ PostgreSQL 16   │
 Twilio / Plivo ═audio WS═▶├─ /ws/<carrier>/<call>/<sig> ─▶ pv-api      │                    │
                           └─ /uploads/*   ─▶ disk (storage/uploads)    │                    │
                                              pv-worker (dialer, webhooks, maintenance) ─────┘
                         └────────────────────────────────────────────────────────────────────┘
 pv-api ⇄ OpenAI Realtime / Gemini Live / Deepgram (WebSocket) · Claude / OpenAI / Gemini (HTTPS streaming)
 pv-api / pv-worker ──▶ Twilio / Plivo REST · Stripe · Google Calendar · SMTP · customer webhooks
```

---

## 7. Data model (apps/api/prisma/schema.prisma)

Tenancy: every customer-owned row carries `workspaceId`; every query filters on it.
A subscriber `User` belongs to one `Workspace`; staff belong to none.

| Area | Models |
|---|---|
| Identity | `User`, `Session` (rotating refresh tokens), `PasswordReset` |
| Billing | `Workspace`, `Plan`, `Subscription`, `SubscriptionEvent` (append-only history with MRR deltas), `Payment`, `UsagePeriod` |
| AI layer | `WorkspaceAiSettings` (engine, LLM vendor, model; chosen by staff), `PlatformCredential` (platform-wide AI keys), `AiCredential` (a subscriber's own AI keys, added by staff), SiteSetting `ai` (platform default) |
| Setup | `TelephonyAccount` (encrypted carrier credentials), `PhoneNumber` |
| Calling | `Agent`, `Campaign`, `CampaignContact`, `Call` (transcript JSON, summary, outcome, sentiment), `Appointment` |
| Developer | `Integration`, `WebhookEndpoint`, `WebhookDelivery`, `ApiKey` (hashed), `Automation` |
| Support & CRM | `Ticket`, `TicketMessage`, `Lead` |
| Website | `Page`, `Post`, `Faq`, `SiteSetting` (seo, security, analytics), `MediaAsset` |
| Audit | `AuditLog` |

Secrets are stored only in `*Enc` columns (AES-256-GCM, `lib/crypto.ts`). API keys
and refresh tokens are stored as SHA-256 hashes.

---

## 8. Authentication

- Passwords: scrypt (N=2¹⁵) from Node's standard library — memory-hard, no native addon.
- Sessions: a 15-minute JWT access token in an HTTP-only `pv_at` cookie, and a 30-day
  refresh token in an HTTP-only `pv_rt` cookie scoped to `/api/auth`. Refresh rotates
  the token; presenting an already-rotated token revokes the whole family
  (stolen-token detection). Cookies are `SameSite=Lax` and `Secure` in production.
- `pv_role` (readable by JS) only drives Next.js redirects.
- Password reset: single-use, hashed, one-hour tokens; resetting signs out everywhere.
- Login timing is equalised for unknown emails; responses never reveal which emails exist.
- Email verification: sign-up creates the account and emails a 24-hour, single-use,
  hashed confirmation link (`EmailVerification`); nothing is signed in until it is
  opened (`POST /api/auth/verify-email`, which signs in and sends the welcome). Signing
  in unconfirmed returns `email_unverified` and resends the link. Sign-up answers the
  same for an existing email (whose owner is emailed instead), so it can't be used to
  find customers. Unconfirmed sign-ups are removed after 14 days. Google accounts and
  staff created by a super admin count as verified.
- Throwaway addresses are refused at sign-up (`services/email-guard.ts`): the community
  disposable-domain list (vendored in `src/data/disposable-domains.json`, parent domains
  included), extra domains from Admin → Email automations, and domains with no MX/A record.
- "Continue with Google" (`services/google-auth.ts`): OpenID Connect with the Calendar
  OAuth client, scopes `openid email profile`. The signed state carries the intent, a
  same-site `next` path and a nonce that is also kept in a 10-minute HTTP-only cookie,
  so the callback only completes in the browser that started it. The id_token comes
  straight from Google's token endpoint; its audience, issuer, expiry and
  `email_verified` are checked. The account is found by `googleId`, else by email
  (linked), else created with its own workspace and an unusable password (`google$…`)
  until the user sets one; an email already linked to another Google account is refused.

---

## 9. API surface

| Prefix | Auth | Purpose |
|---|---|---|
| `/api/auth/*` | public / session | register, login, refresh, logout, me, profile, password |
| `/api/public/*` | public | plans, FAQs, posts, pages, settings, sitemap, contact form |
| `/api/billing/*` | session (+ gateway signature for `/webhook`, `/webhook/razorpay`, `/webhook/paypal`) | plan, checkout, confirm, portal, cancel |
| `/api/app/*` | session; staff via `X-Workspace-Id` | context, overview, ai (voices + readiness only), telephony, agents, campaigns, calls, appointments, insights, integrations, developers, support |
| `/api/integrations/google/callback` | signed OAuth state | Google Calendar connection |
| `/api/admin/*` | staff | overview, staff list, leads, tickets, subscribers (incl. `/:id/ai` settings and keys), cms (pages, posts, faqs, settings, media, AI SEO) |
| `/api/admin/super/*` | super admin | insights, plans, staff, security and appearance (website theme) settings, audit, ai (platform keys + default AI) |
| `/api/telephony/:carrier/*` | signed URL | inbound, voice (answered), status, leg-voice and leg-status (the call to a transfer number) |
| `/api/v1/*` | `Bearer pv_live_…` (Pro) | agents, calls, place a call, campaigns, add contacts |
| `ws /ws/:carrier/:call/:sig` | signed path | live call audio |
| `ws /ws/leg/:carrier/:call/:sig` | signed path | audio of the person a call is transferred to |

Errors are always `{ error: { code, message, details? } }`. Codes the UI relies on:
`validation_error`, `subscription_required` (402), `plan_limit` (403), `unauthorized`.

---

## 10. Telephony and the real-time voice runtime

### Connecting a number
1. The subscriber saves carrier credentials (verified with one API call, then encrypted).
2. They pick a number; `configureInbound` points its voice webhook at
   `/api/telephony/<carrier>/inbound?numberId=…&sig=…` (Twilio: `VoiceUrl`; Plivo: one
   Application per number). Rental stays on their carrier bill.
3. A number answers through one agent (`PhoneNumber.inboundAgentId`). Giving it to
   another agent while an **active** agent answers there is refused, and a number
   already connected in another workspace can't be connected again (the carrier has
   one webhook per number, so the second would silently take the first's calls).

### Numbers issued by the platform
Customers without a carrier account request a number instead (`NumberRequest`). The request
opens a support ticket and moves through stages worked out in one place
(`numberRequestStage` in `packages/shared/src/onboarding.ts`): KYC sent, fee paid, KYC
approved, assigned. A super admin assigns a number from a carrier account in the platform's
own workspace: the customer's `PhoneNumber` points at that `TelephonyAccount` with
`managed: true`, so calls use our credentials while the customer never sees them and can't
remove the number. `openKey` is unique, so a workspace has at most one open request, and an
open request holds a place in the plan's number limit.

The one-time fee (`services/number-fee.ts`) goes through any enabled gateway. The page the
customer returns to and the gateway's webhook both report the payment; `settleNumberFee`
counts it once and flags a second, different payment for a refund.

### Setup wizard
`Workspace.onboardedAt` is null until the wizard (`/dashboard/setup`) is finished or its
optional steps are skipped; until then the dashboard redirects there. The current step is
worked out from the profile, the request and the KYC status, so it resumes after a reload,
a payment redirect or on another device.

### Call lifecycle
```
Outbound: dialer/test call ─▶ Call row (QUEUED) ─▶ carrier REST "place call"
          carrier ─POST /voice─▶ answer document: stream audio to wss://…/ws/<carrier>/<callId>/<sig>
Inbound:  carrier ─POST /inbound─▶ call-back? (an agent called this caller from this number
          in the last 30 days and is active → that agent) else the number's agent
          ─▶ plan & concurrency check ─▶ Call row ─▶ same stream document
Media:    WebSocket ─▶ CallSession ─▶ voice engine ─▶ audio back to the carrier
Status:   carrier ─POST /status─▶ applyCallStatus ─▶ (terminal) finalizeCall after 5 s
Finalize: duration → billed minutes → UsagePeriod, AI summary/outcome/sentiment,
          contact + campaign progress, events (webhooks, Zapier, automations)
```
`finalizeCall` is claimed with a conditional update, so the status callback, the
stream closing and the maintenance sweep can all call it; it runs exactly once.

Every URL handed to a carrier carries an HMAC signature over its purpose and
subject (`lib/signed-url.ts`), so callbacks are authenticated without depending on
each carrier's signature scheme. Twilio drops query strings on stream URLs, so the
media URL carries its signature in the path.

### Browser dialer (`voice/dialer-bridge.ts`, `/dashboard/dialer`)
People can call from their computer through a connected Twilio or Plivo number, with
no AI on the line. It reuses the AI call path end to end:
```
POST /api/app/dialer/calls {phoneNumberId, to} ─▶ startOutboundCall (minutes, concurrency;
     Call.placedById = the person) ─▶ returns /ws/dialer/<callId>/<sig>
browser ─WS /ws/dialer/…─▶ DialerBridge (needs the signature, the placer's session
     cookie and our Origin; one socket per call; pinged every 10 s)
carrier answers ─POST /voice─▶ stream document ─▶ /ws/<carrier>/<callId> ─▶ the same
     bridge (calls with placedById) instead of a CallSession
```
Binary frames carry μ-law 8 kHz both ways untouched; JSON frames carry status
(`ringing`/`answered`/`ended`) and `hangup`. All resampling and μ-law coding runs
in the browser (`public/dialer-worklet.js`: anti-alias filter, 20 ms frames, 80 ms
jitter buffer; keypad digits are sent as in-band DTMF tones). The bridge ends the call
when either side leaves, after 90 s unanswered, or at 60 minutes, and closes the Call
row itself if the carrier's status callback never comes. Dialer calls are billed in
minutes like AI calls and count toward concurrent calls; they have no transcript or
summary. The registry is in memory, so pv-api must stay a single process.

### Background noise (`voice/noise-gate.ts` + engine settings)
Each agent has a noise filter: Off, Standard (default) or Strong. Before any engine
hears the caller, a gate on the line learns the background level and the caller's own
speaking level and replaces everything that is only background with silence; it needs
40–60 ms of real speech to open (with that much look-ahead, so word starts aren't
clipped), holds open through short pauses, and wants louder speech while the agent is
talking (echo, murmurs). The engines' own detection is tuned to match: Gemini Live
uses low start-of-speech sensitivity and 200–400 ms of required speech (its default is
the most sensitive setting); OpenAI Realtime adds near-field noise reduction and a
0.6–0.75 VAD threshold; Cascaded needs two or three words before it stops talking.

### Voice engines (`voice/engines`)
- **Realtime** — OpenAI Realtime speech-to-speech. Carrier μ-law goes in and out
  untouched (`audio/pcmu`). Server VAD detects barge-in; we clear the carrier queue
  and truncate the assistant item to what was actually heard.
- **Gemini Live** — Gemini speech-to-speech (`gemini-3.8-live` by default) over the
  Live API; one Gemini key, no Deepgram. Caller μ-law is decoded and upsampled to
  16 kHz PCM; the model's 24 kHz PCM goes through an anti-aliasing filter down to
  8 kHz μ-law (`voice/audio.ts`, streaming, about 1.6 ms of CPU per second of call).
  Tools are declared BLOCKING so the model waits for availability and booking
  results. The Live API closes connections after about 10 minutes: the engine keeps
  the latest resumption handle, reconnects on `goAway` or a drop without re-greeting,
  and sliding-window context compression lifts the 15-minute session cap.
- **Cascaded** — Deepgram streaming STT → Claude, OpenAI or Gemini (streamed) →
  Deepgram TTS in μ-law. Replies are spoken sentence by sentence as they stream, so
  the agent starts talking after the first sentence. Two words (one or three, by noise
  filter) over the agent's voice
  aborts the LLM turn and clears playback.

- **ElevenLabs** (`engines/elevenlabs-speech.ts`) — the Cascaded pipeline with ElevenLabs
  instead of Deepgram: Scribe v2 Realtime hears the caller (μ-law 8 kHz in, VAD ends the
  turn) and streaming TTS (`eleven_flash_v2_5`, `ulaw_8000`) speaks. The agent is still the
  subscriber's own Purple Voice agent: its prompt, tools, noise filter and LLM (OpenAI,
  Claude or Gemini) are ours; nothing is created in ElevenLabs. Needs the LLM vendor's key
  plus an ElevenLabs key; the agent's voice is an ElevenLabs voice id.

- **Sarvam AI** (`engines/sarvam-speech.ts`) — the same pipeline with Sarvam for Indian
  languages: Saaras v3 streaming speech-to-text (caller μ-law upsampled to 16 kHz PCM; its
  VAD ends the turn) and Bulbul text-to-speech at 8 kHz (v3 voices, or v4-flash persona
  voices named `name_lang_style`), one sentence per request. Needs the LLM vendor's key
  plus a Sarvam key.

Each speech engine ignores phrases that are mostly the agent's own recent words heard
while it speaks (line echo), so an agent never answers itself.

LLM adapters (`voice/llm`) each keep their vendor's native history. For Claude this
matters: responses are appended exactly as returned (thinking blocks included),
nothing earlier is edited, effort is `low` for latency, tool inputs stream eagerly
and are validated before use, and server-side fallback is on (`fallbacks: "default"`,
not for Haiku) so a policy decline is retried on Anthropic's recommended model
instead of leaving the caller in silence.

### Call recording (`voice/recorder.ts`, `services/recordings.ts`)
Plans with the `callRecording` feature (Pro and Enterprise by default) record every call:
AI calls and browser-dialer calls. Both sides already pass through the server as μ-law, so
the recorder lays them on one timeline (the agent's queued audio from where the last chunk
ends; what a barge-in cleared is dropped) and mixes a mono 8 kHz WAV when the call ends.
Recordings are private: local disk under `RECORDINGS_LOCAL_PATH` (not served by nginx) or
`recordings/` in the S3 bucket, read back only by `GET /api/app/calls/:id/recording` for
people in the call's workspace. `Call.recordingUrl` holds the storage key. Deleting an
account deletes its recordings. Agents say the call is recorded when asked.

### Standalone calendar (`services/calendar.ts`, `modules/workspace/calendar.ts`, `/dashboard/calendar`)
Every workspace has its own calendar in our database; Google is optional. `Appointment`
(bookings, with `source` AI / MANUAL / API), `CalendarBlock` (time off, or read-only copies
of busy Google events) and `CalendarSettings` (time zone, opening windows per weekday, slot
length and spacing, gap between meetings, minimum notice, booking horizon, Google sync).
No settings row means Mon-Fri 09:00-17:00 in the workspace's time zone. Slot maths is pure
(`slotsForDay`, `fitsRules`) and shared by agents, the dashboard and `GET /api/app/calendar/slots`.
Booking re-checks the rules and clashes under a per-workspace Postgres advisory lock, so two
callers cannot take the same slot. With sync on, new, moved and cancelled bookings are pushed to
the Google event, and the worker (`calendar-sync`, every 5 min) pulls busy events in as blocks
and pushes bookings that never reached Google; availability also asks Google free/busy live and
falls back to the synced blocks if Google is down. Agents set up before this
(`Agent.calendarIntegrationId`) keep working: that integration is used when the calendar itself
has no sync target.

### Agent tools (`voice/tools.ts`, executed in `voice/session.ts`)
`check_availability`, `book_appointment`, `find_my_appointments`, `reschedule_appointment` and
`cancel_appointment` (all against the workspace's own calendar, see below; a caller can only
see and change appointments made under their own number), `transfer_call`, `end_call`. Inputs are
validated with zod whatever the vendor sent. Hangups and transfers wait for the last
sentence to finish playing.

Transfers don't use the carrier's own transfer (`voice/transfer-bridge.ts`): the session
places an ordinary outbound call to the agent's transfer number from the call's own
number, plays the caller a ringing tone, says who is coming through to the person who
answers, then joins the two media streams itself. If nobody answers, the tool returns
an error and the agent carries on with the caller; a hang-up or transfer that went
through is the only tool result after which the model stops talking.

### Prompt assembly (`voice/prompt.ts`)
Three kinds of call: **outbound** (the opening line and goal), **inbound** (the agent's
inbound opening line and instructions, e.g. customer care) and **call-back** (its
call-back line and instructions, falling back to the inbound ones, plus when it called
and that call's summary). Incoming calls never use the outbound pitch or the voicemail
rule; with no opening line the engine is told how to answer instead.
Subscriber prompt first (persona and pitch), then goal, knowledge, the call context
(who, time in the business time zone, contact CSV columns as `{{variables}}`), then
platform rules for speaking on the phone: short spoken sentences, one question at a
time, honest AI disclosure when asked, honour do-not-call, no voicemail messages.

---

## 11. Campaign dialer (`jobs/dialer.ts`)

Every `DIALER_INTERVAL_MS` the worker, for each running campaign inside its call
window (days + hours in the campaign's time zone) whose pause has passed, starts the
next due contact if a concurrency slot is free. The pause (`callDelaySeconds`, at
least 20 s, set per campaign) runs from the later of the last call's start and the
last call's end, and only one call starts per pause, so calls stay spaced out even
with several lines. Contacts are claimed with `UPDATE … WHERE id IN (SELECT … FOR UPDATE
SKIP LOCKED)`, so nobody is dialled twice. When minutes run out the campaign pauses.

**Retries** (`services/campaign-retry.ts`). Each finished call gives the contact a
`lastResult`: REACHED, NO_ANSWER, BUSY, VOICEMAIL, FAILED or SILENT (connected but the caller
never spoke). Results in the campaign's `retryOn` are called again, up to 5 retries
(`maxAttempts` = 1 + retries), at least `retryDelayMinutes` apart, by `retryStrategy`:
END_OF_LIST (round by round through the list), AFTER_DELAY (due retries before untried
numbers) or NEXT_DAY (start of the next calling day). Optional retry hours let retries run
outside the call window. Do-not-call and wrong-number outcomes are never retried. A campaign
completes when nothing is pending; its progress (`campaignProgress` in @pv/shared) counts
every call made, is 100% when it completes, and flags numbers never reached, which
Analytics lists by reason. Starting a campaign needs the subscriber's consent confirmation
(TCPA, PECR, GDPR), stored as `consentConfirmedAt`.

---

## 12. Billing

- Self-serve, through three gateways a super admin configures in the admin panel
  (`PaymentGatewayConfig`, secrets encrypted; Stripe also reads `STRIPE_*` from the
  env). Each plan carries a Stripe price id, Razorpay plan id and PayPal plan id; a
  gateway is offered for the plans that have its id.
  - **Stripe**: Checkout session; an existing Stripe subscription switches price in
    place (prorated). Webhook signatures are verified with a 5-minute tolerance.
  - **Razorpay** (INR: UPI Autopay, RuPay, cards): a Subscription paid in Razorpay Standard Checkout (checkout.js popup opened
    with the subscription id and public key id; `short_url` is only a fallback link —
    the hosted page is disabled on some accounts); the billing page polls `/api/billing/confirm`.
    Webhooks are HMAC-SHA256 of the raw body.
  - **PayPal**: a Subscription approved on PayPal, which returns to the billing page
    (`/confirm` again). Webhooks are verified by PayPal's verify-webhook-signature API.
- `services/billing-sync.ts` applies every gateway's subscription state with one rule:
  updates to the workspace's current subscription apply; another subscription takes
  over only once it is live, after which the one it replaced is cancelled at its
  gateway; everything else (a superseded subscription's cancellation, an abandoned
  checkout) is ignored. Plan changes on Razorpay/PayPal and moves between gateways are
  new subscriptions handled by that rule.
- Manual / Enterprise: admins create or edit subscriptions directly (plan, status,
  period end, custom price, minutes and limits). Manual subscriptions (and Razorpay/PayPal
  ones cancelled at period end) lapse three days
  after their period end.
- Development: with no payment gateway switched on and `BILLING_DEV_BYPASS=true`, choosing a plan
  activates it instantly. Ignored in production.
- **Every** change goes through `services/subscriptions.ts → applySubscriptionChange`,
  which writes a `SubscriptionEvent` with its MRR delta. Revenue analytics read that
  history instead of reconstructing it.

Usage: each finished call adds its billed minutes (rounded up per call, like carriers)
to the workspace's `UsagePeriod` for the current billing period. New calls are refused
once the period's minutes are used.

---

## 13. Website, CMS and content management

- Public pages are **statically generated** and cached under tags (`plans`, `faqs`,
  `posts`, `post:<slug>`, `pages`, `page:<slug>`, `settings`). After any CMS edit the API
  calls `POST /internal/revalidate` with a shared secret; changes are live within
  seconds while pages stay static. If the API is unreachable, readers fall back to
  built-in content, so builds never fail on it.
- **Website themes** — SiteSetting `appearance` (`theme`, `music`) is part of
  `/api/public/settings`; the site and auth layouts set `data-theme` from it, so a theme
  switch is just a `settings` revalidation. Content is identical in every theme
  (BRAND.md § 12).
- Pages and blog posts are written in Markdown and rendered on the server with
  `react-markdown`, which **does not render raw HTML** — admin content can't become XSS.
- Editors include a live preview, an image picker wired to the media library, an SEO
  panel (length counters, search preview, noindex) and **Draft with AI** (Claude writes
  title/description/excerpt for review).

### Media pipeline (`services/media.ts`)
Every upload is decoded, then:
1. **De-duplicated** — the SHA-256 of the uploaded bytes is checked; a match returns the
   existing asset instead of storing a copy.
2. **Converted to WebP at its original width and height** (never resized). JPEGs use
   quality 90; images with transparency are lossless; other graphics try both and keep
   the smaller file. EXIF is stripped after orientation is applied.
3. De-duplicated again on the WebP output's hash.
4. Stored at `<folder>/<name>-<hash>.webp`, where the folder is the page or post that
   uses it (`pages/home`, `blog/<slug>`, `brand`). Folder and URL never change after
   upload, so content links never break. Content-hashed names allow year-long caching.

Static images that ship with the code follow the same rules in
`apps/web/public/images/<page>/` and are enforced by `npm run images:check` in CI.

---

## 14. SEO

Per-page `generateMetadata` (title template, description, canonical, Open Graph,
Twitter card, noindex), a generated social card (`opengraph-image.tsx`), `sitemap.xml`
from published pages and posts, `robots.txt` (dashboard, admin, API and internal
routes disallowed), JSON-LD (`SoftwareApplication` with offers, `FAQPage`,
`BlogPosting`), semantic headings, and site-wide defaults plus Search Console
verification in **Admin → SEO & analytics**. Dashboards and admin send
`X-Robots-Tag: noindex` and `Cache-Control: private, no-store`.

---

## 15. Analytics

- **Product analytics** — super admin: MRR, ARR, ARPU, customer and revenue churn
  (30 days), LTV, sign-up→paid, at-risk subscriptions, revenue collected per month,
  MRR movement (new / expansion / contraction / churn), sign-ups per day, usage leaders.
  Pro subscribers get call insights: connect rate, answer rate by hour, booking rate,
  sentiment, per-agent and per-campaign conversion.
- **Website traffic** (the admin Dashboard, `/admin`) — our own cookie-free
  tracker (`components/site/PageTracker.tsx` → `POST /api/public/collect`,
  `services/web-analytics.ts`, table `PageView`). No cookies, nothing on the device,
  no raw IP: a visitor is an HMAC of IP + user agent + the day, so it rotates daily.
  Honours DNT/GPC, skips bots. Visits split after 30 minutes idle or on any arrival
  from outside (referrer or UTM). Reports: visitors, visits, views, bounce rate, visit
  duration (visible time, sent on leave), pages, landing/exit pages, channels (Organic
  and Paid Search, Social, Email, Referral, AI Assistants, Direct), sources, UTM
  campaigns, organic-search landing pages, devices, browsers, OS, locations (CDN
  country header, else time zone) and live visitors. Kept 400 days.
- **SEO performance** (Admin → Analytics → SEO performance) — Google Search Console
  through a service account (`services/search-console.ts`; key AES-GCM encrypted in
  SiteSetting `searchConsole`; read-only scope): clicks, impressions, CTR and position
  over time, ranking pages and queries with position change, rank buckets,
  striking-distance and low-CTR queries, countries, devices, sitemaps and URL
  inspection. Plus an on-site audit (`services/seo-audit.ts`) that crawls sitemap.xml
  and checks titles, descriptions, canonicals, noindex, H1s, alt text, JSON-LD, word
  count, duplicates and response time, and PageSpeed Insights per page.
- **Third-party analytics** — optional Plausible and/or GA4 (after consent), configured
  in Admin → SEO & analytics and loaded with `lazyOnload`.

Charts follow BRAND.md § Data visualisation: one series per chart, hover tooltips, and
a data table under every chart.

### Lifecycle email (Admin → Email automations)

`services/lifecycle-emails.ts`, sent by the worker every 10 minutes, from `MAIL_FROM`
with replies to `MAIL_REPLY_TO` (hello@purplerocket.co), in the branded HTML layout of
`services/email-templates.ts` with a plain-text part. Timed from email confirmation:
welcome (at once), getting started (day 1), what Pro unlocks (day 3), upgrade offer
(day 7), free month ends soon (day 21) and last call (day 28). Upgrade emails skip
workspaces on Pro or Enterprise; an optional Stripe promotion code is shown in the
offer emails. Each step is claimed in `LifecycleEmail` before sending (at most once per
person) and a step more than 3 days late is dropped. Only people who got the welcome
enter the sequence, so accounts from before it are not emailed. Every email but the
confirmation carries an unsubscribe link and RFC 8058 one-click `List-Unsubscribe`
headers (`/api/public/unsubscribe`, HMAC-signed per user, sets `emailUnsubscribedAt`).
Super admins switch steps on or off, preview them and send themselves tests.

---

## 16. AI in the platform

Subscribers never choose AI. Admins and super admins pick each subscriber's engine,
LLM vendor and model (Admin → Subscribers → AI); subscribers without their own
settings follow the platform default (Super admin → AI providers, SiteSetting `ai`,
initially Gemini Live). Subscribers only pick a voice from the engine's list and see
a single "AI voice set up by the Purple Voice team" readiness item; no vendor, model
or key ever reaches their browser.

Keys resolve per vendor (`services/ai-keys.ts`): the subscriber's own key (added by
staff) → the platform key (Super admin → AI providers) → for Claude only,
`ANTHROPIC_API_KEY`. Every key is verified with one vendor request before it is
encrypted and stored.

| Use | Engine / key | Model |
|---|---|---|
| Voice agents (OpenAI Realtime) | OpenAI | `gpt-realtime` / `gpt-realtime-mini` |
| Voice agents (Gemini Live) | Gemini | `gemini-3.8-live` (older Live models selectable) |
| Voice agents (Cascaded) | Claude / OpenAI / Gemini + Deepgram | staff's choice (default `claude-opus-5-5`; Sonnet/Haiku as faster options) |
| Call summaries, outcome, sentiment | same vendor as the engine (Realtime → `gpt-4.1-mini`, Gemini Live → Gemini text model) | structured JSON output |
| Dashboard AI support assistant (Pro) | platform Claude key | `ASSISTANT_MODEL` (default `claude-opus-5-5`), streamed, product guide prompt-cached |
| CMS "Draft with AI" SEO | platform Claude key | `ASSISTANT_MODEL` |

All Claude calls go through `services/ai/claude.ts`, which applies server-side refusal
fallback and the right effort setting, and every Claude response checks `stop_reason`
(including `refusal`) before its content is used.

---

## 17. Developer platform (Pro)

- **Webhooks** — events `call.started`, `call.completed`, `call.transferred`,
  `appointment.booked`, `campaign.completed`, `contact.updated`. Deliveries are queued,
  signed (`X-PurpleVoice-Signature: t=<unix>,v1=<hmac-sha256(secret, "t.body")>`),
  retried with exponential backoff (8 attempts, ~24 h) and listed per endpoint.
- **REST API** — `/api/v1`, `Authorization: Bearer pv_live_…`, keys hashed at rest,
  shown once, revocable, 120 requests/minute.
- **Automations** — trigger + conditions + actions (POST to URL, email, Slack, add to
  campaign, mark do-not-call), with run counts and last error.
- **Zapier** (every plan) — each event is forwarded to the connected catch hook.

---

## 18. Security

| Threat | Defence |
|---|---|
| SQL injection | Prisma parameterised queries everywhere; the few raw queries use tagged templates (`$queryRaw\`…${value}\``), which bind parameters. No string-built SQL. |
| XSS | React escapes all output; Markdown rendered without raw HTML; JSON-LD escapes `<`; CSP (`script-src 'self'` + named captcha/analytics vendors, `object-src 'none'`, `frame-ancestors 'none'`); the API sends `default-src 'none'`. |
| CSRF | HTTP-only `SameSite=Lax` cookies plus an Origin check on every state-changing request (`middleware/origin.ts`). |
| Brute force & abuse | Rate limits in the API (auth, public forms, developer API, AI assistant) and at nginx; switchable captcha (Turnstile, reCAPTCHA v3, hCaptcha) per form; contact-form honeypot. |
| Stolen sessions | Rotating refresh tokens with reuse detection; suspension and password change revoke sessions. |
| Secrets at rest | AES-256-GCM for AI keys, carrier tokens, OAuth tokens and webhook secrets; hashes for API keys and refresh tokens; secrets redacted from logs. |
| Forged carrier callbacks | HMAC-signed callback and media URLs. |
| SSRF via customer URLs | Webhook, automation, Slack and Zapier URLs must be public https; private, loopback and link-local addresses are refused at save and at send. |
| Tenant isolation | Every customer query is scoped by the resolved `workspaceId`; staff access is explicit and audited. |
| KYC documents | Type checked by content, 8 MB cap, AES-256-GCM encrypted before storage, private folder or bucket prefix, sent as attachments with `no-store`. Readable by the workspace and super admins only (not other staff); every view and decision by staff is audited. Deleted with the account. |
| Uploads | Image-only, size-capped, decoded and re-encoded by sharp (no original bytes are served), stored under server-generated keys. |
| Transport & headers | HSTS, TLS 1.2+, `X-Content-Type-Options`, `X-Frame-Options`, strict referrer and permissions policies. |
| Accountability | `AuditLog` for auth, billing, staff actions inside workspaces, CMS and settings changes. |
| Customer-supplied URLs (hardening) | `lib/ssrf.ts` blocks private and reserved ranges with `net.BlockList`, including IPv4-mapped, NAT64 and 6to4 IPv6 forms. `postToPublicUrl` pins the connection to the checked address (no DNS rebinding) and never follows redirects (webhooks, automations, Slack, Zapier). |
| Session revocation | Access tokens carry their session id (`sid`): logout, password reset or change, suspension and theft detection end them at once. Refresh reuse grace is 10 s and same user agent only. Linking Google to an existing email account ends that account's password and sessions (blocks pre-registration takeover). |
| Carrier callbacks | The provider in the URL must match the call or number; Twilio's `X-Twilio-Signature` and Plivo's V3/V2 signatures are checked (`TELEPHONY_SIGNATURE_MODE`). |
| AI messaging abuse | Agent WhatsApp goes only to the caller's own number; email to one address per call; 300 a day per workspace and 6 a day per caller; links only to hosts listed in the agent's "What the agent may send". Automation emails go only to the team's own addresses or company domain. |
| Image optimizer | `/_next/image` accepts only this site and `NEXT_PUBLIC_IMAGE_HOSTS`; other images render unoptimised (`components/ui/Image.tsx`). |
| Internal workspace | Only super admins can open or manage the platform's own workspace. |
| Sign-up | Email verification required; disposable and mail-less domains refused; no account enumeration through sign-up. |
| Meta WhatsApp webhook | The verify token Meta asks for is derived per workspace, not the secret in the webhook URL. |

---

## 19. Performance (target: PageSpeed 90+)

Measured with Lighthouse (mobile, simulated throttling) on a production build:
home **96**, pricing **99**, blog post **99**; SEO and best practices 100. How:

- Public pages are static (ISR) and React Server Components; the home page ships
  ~107 KB of JavaScript, mostly the framework.
- Manrope is self-hosted by `next/font` (no third-party font request, no layout shift).
- All hero art (orb, glass cards, starfield, gradients, bento illustrations) is CSS and
  inline SVG, so there is no image to wait for at first paint.
- Images go through `next/image` (AVIF/WebP, responsive sizes, lazy below the fold);
  uploads are WebP at full resolution with year-long immutable caching.
- Analytics and captcha scripts load only where needed and after interactivity.
- Animations are transform/opacity only and respect `prefers-reduced-motion`.

---

## 20. Testing

- `npm test` — Vitest unit tests (`apps/api/test`): plans and limits, billing minutes,
  encryption and tamper detection, password hashing, signed URLs and OAuth state, CSV
  import and E.164 normalisation, outgoing and Stripe webhook signatures, time-zone
  conversion across DST, campaign call windows, prompt variables, tool gating and
  validation, TwiML/Plivo XML, μ-law timing.
- `npm run typecheck` — shared, API and web.
- `npm run images:check` — static images are WebP, foldered and unique.
- Also: μ-law codec and resampler accuracy and chunk-equivalence, the Gemini Live
  engine against a fake Live session (greeting once, audio formats, barge-in, tool
  round trips, goAway reconnect with resumption), and staff-only AI settings
  (schemas, readiness wording, `/api/app/ai` leaking no vendor).
- CI (`.github/workflows/ci.yml`) runs all of the above plus a production web build
  and a syntax check of the deploy scripts. A green run on `main` triggers
  `deploy.yml`, which deploys that exact commit over SSH (DEPLOYMENT.md § Automatic
  deploys from GitHub).
- Verified manually during development against a real Postgres: sign-up → plan →
  agent, plan limits and Pro gates, admin "open their dashboard", media upload
  (WebP + de-dupe), contact form + honeypot, and a full simulated Twilio inbound call
  (signature rejection, answer document, media WebSocket, status callback, billing).

---

## 21. Known limitations and next steps

- **SuperPhone** — credentials and numbers can be saved, but SuperPhone's
  programmable-voice/streaming API isn't publicly documented, so calls aren't placed
  through it yet (`telephony/superphone.ts` documents exactly what to implement).
- **HubSpot / Calendly** — tokens are stored; data sync is not implemented yet.
  Slack (automations) and Zapier (all events) are live.
- **Call recording** — `Agent.recordCalls` exists in the model but no recording
  pipeline is wired up.
- **Live provider testing** — carrier, OpenAI Realtime, Gemini Live and Deepgram integrations follow
  the providers' documented protocols but must be exercised with real accounts before
  launch (DEPLOYMENT.md § Go-live checklist).
- **Compliance** — calling windows, do-not-call handling and AI disclosure are built in;
  consent for uploaded numbers (e.g. TCPA in the US) is the customer's responsibility and
  is stated in the Terms starter text, which needs legal review.
- One user per workspace today; team members per workspace is a natural next step.
