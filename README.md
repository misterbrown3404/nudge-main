# Nudge frontend

Next.js App Router, React, and TypeScript. Includes the landing page, a device-local goal starter, an integrations directory, account screens (`/signup/`, `/login/`, `/forgot-password/`, `/onboarding/`, `/dashboard/`, `/today/`), a role-protected admin console (`/admin/`) with its own sign-in screen (`/admin/login/`), and a local Express API server for authentication via MySQL.

## Development (full stack)

Requires [XAMPP](https://www.apachefriends.org/) with MySQL running. See [AUTH_SETUP.md](../docs/AUTH_SETUP.md) for first-time setup.

```sh
# 1. Create web/.env.local from .env.example and fill in MYSQL_* and OAUTH_COOKIE_SECRET
# 2. Run database migrations
npm run db:migrate

# 3. Start API server (port 3001) + Next.js dev server (port 3000) together
npm ci
npm run dev
```

The development URL is http://127.0.0.1:3000. `NEXT_PUBLIC_AUTH_ENABLED=true` is set automatically by `npm run dev`, enabling real API calls. The repository records the development Node version in `.nvmrc` and pins dependency versions and the npm lockfile.

## Static preview (no backend)

```sh
npm run build        # writes out/ and Vercel's public/ export; no API calls
```

This export is used for the private Sites preview and for browser tests.

## Verify

```sh
npm run typecheck          # TypeScript check
npm run build              # static export (also runs TypeScript)
npm run test:server        # API, schedule-version, reviewer push, dispute, escalation, policy, GitHub, and migration tests (isolated MySQL databases)
npm run test:e2e           # 55 Playwright tests; 40 pass on static export and 15 auth-only cases skip
npm run build:local        # authenticated static build for local UI checks
NEXT_PUBLIC_AUTH_ENABLED=true npm run test:e2e -- --grep "admin login" # role-gated admin sign-in browser checks
NEXT_PUBLIC_AUTH_ENABLED=true npm run test:e2e -- --grep "authorized check-in flow"
npm run build              # restore the non-authenticated production export
```

Reviewer Web Push is optional. To enable it, generate a VAPID key pair with `npx web-push generate-vapid-keys`, then set `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and a real HTTPS or `mailto:` `WEB_PUSH_SUBJECT` in the server's `.env.local` or secret store. Keep the private key server-side and use the same pair across the deployment. Push is offered only on a secure browser context, and Nudge asks for notification permission only after the reviewer chooses **Enable on this device**. iPhone/iPad users need to add the PWA to the home screen before enabling push. The server sends no notification until a reviewer opts in and an aged review is queued.

For the real local Community and visibility journey, build the authenticated bundle, run its API and static UI together on a separate port, then run the live browser script from a second terminal:

```sh
npm run build:local
APP_ORIGIN=http://127.0.0.1:3102 API_PORT=3102 SERVE_STATIC=1 node --env-file-if-exists=.env.local server/index.mjs
# in another terminal
LIVE_NUDGE_ORIGIN=http://127.0.0.1:3102 npm run test:live:community
```

This live script creates uniquely named owner, reviewer, and temporary moderator accounts in the local `nudge` database, exercises goal review, Community publish/hide/unhide, link revocation, and report resolution through the browser UI, verifies persisted outcomes, then removes only the test accounts and their records. Restore the normal static export with `npm run build` afterward. It never connects to production.

The server-test runner migrates and clears test data in `nudge_test` by default. Its legacy-migration regression test creates a separate uniquely named temporary database and drops it afterward. Never set `MYSQL_TEST_DATABASE` to the application database.

Browser tests serve the production export on port 3100 via an Express static server. On macOS they use an installed Google Chrome. On other platforms, install Playwright's Chromium or set `PLAYWRIGHT_CHROME_PATH` to an approved browser executable.

The suite checks landing interactions, saved/restored local drafts, SVG card downloads, integration catalog filtering/search, truthful provider status, keyboard focus, layouts at 320/390/768/1440px, reduced motion, PWA metadata/icons and offline fallback, and automated axe accessibility checks. Authenticated local-build tests cover goal-specific GitHub setup, editable AI plan acceptance, reviewer attention states and push opt-in controls, and the standalone goal leaderboard using mocked API responses. Automated checks are not a complete accessibility audit.

`tests/checkin-evidence.spec.ts` is gated for the authenticated local build. It mocks API responses to verify reviewer replacement, the correction/photo UI, multipart resubmission, focus, goal-panel accessibility, and narrow-to-wide layouts; it does not exercise a live user account or real storage. Rebuild with the normal `npm run build` afterward so `out/` remains the non-authenticated preview.

`tests/mobile-review.spec.ts` adds touch-enabled phone profiles at 320/360/390/430px, landscape, tablet, 200% text, 44px targets, full-width settings, short-screen dialogs, form validation/focus, menu resizing, and a throttled cold-load journey. These checks use Chrome emulation; physical Android/iPhone keyboard, safe-area, and Safari behavior still need device testing before a beta. See [the mobile review](../docs/MOBILE_REVIEW.md).

`tests/auth.spec.ts` checks signup/login/recovery navigation, validation, password visibility, mobile/enlarged-text layouts, accessibility, no credential persistence/network requests, and disabled credential controls without JavaScript.

`tests/pwa.spec.ts` verifies the manifest and local icons, caches a previously visited static page for offline reopening, confirms API requests are not served from cache, and checks the offline fallback. This static-export test does not exercise an authenticated account or live MySQL-backed dashboard.

## Implementation

- `src/app/page.tsx`: server-rendered page narrative and product illustrations.
- `src/components/landing-interactions.tsx`: isolated client interactions and native dialog.
- `src/lib/goals.ts`: typed illustrative category plans.
- `src/components/auth-screen.tsx` and `src/app/auth.css`: shared account-screen previews and responsive styling.
- `src/components/account-home.tsx`: authenticated Today dashboard, goal-specific proof selection, GitHub repository setup, and recoverable tab-scoped drafts.
- `server/app.mjs`: authorized JPEG/PNG/WebP evidence uploads, private WebP reads, versioned correction reviews, and transactional owner-managed reviewer replacement.
- `server/index.mjs`, `server/reviewer-worker.mjs`, and `server/push-notifications.mjs`: local monolith worker runs the reviewer-response sweep immediately and every five minutes; VAPID-gated push uses a retryable outbox and remains disabled until configured.
- `src/components/app-shell.tsx`: authenticated desktop/mobile navigation, connection status, and supported install prompt.
- `server/schedule.mjs`: weekly occurrence generation within inclusive calendar start/end dates, IANA timezone handling, and Today schedule-state calculation. The schedule end does not automatically complete the goal.
- `server/migrate.mjs`: additive schema migrations; existing schedules without an end date remain ongoing, and existing check-ins/reviews are preserved as version one.
- `public/manifest.webmanifest`, `public/sw.js`, and `public/offline.html`: install metadata, static-shell/offline caching, and an offline message. API requests are excluded from the service worker cache; offline check-ins are never queued or reported as received.
- `src/lib/auth-preview.ts`: form validation and preview messages; it is not an authentication adapter.
- `src/app/integrations/`: integration route, metadata, responsive styles, and motion.
- `src/components/integrations-hub.tsx`: searchable, status-aware provider catalog; account connections are started from goal creation.
- `src/lib/integrations.ts`: categorized provider catalog metadata.
- `src/app/globals.css`: responsive layout, component styling, and CSS motion.
- `src/app/tokens.css`: application copy of the project design tokens; keep synchronized with `../design/tokens.css`.
- `next/font/local` loads the bundled Manrope and Space Grotesk Latin variable fonts. Their licenses are included in the corresponding Fontsource packages. No runtime Google Fonts request is required.

The starter stores a draft under `nudge.goal-draft.v1` in this browser. It does not transmit the draft, create an account, publish progress, or charge money. Exported cards represent a starting intention, not verified achievement.

The integrations page is a provider catalog, not an account-connection screen. GitHub connection and repository choice happen during coding-goal creation; each participant owns their own proof source. Todoist is listed as planned and has no live account connection. The GitHub status is based on whether this server has its App configuration.

The server-side GitHub App adapter supports personal-account installations limited to selected repositories, Contents read-only permission, goal-owned repository sources, and short-lived repository-specific tokens. It requires `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, and `OAUTH_COOKIE_SECRET`; the App itself still needs to be created and configured before a live installation can be tested. The user selects a repository when creating a coding goal and can manually sync a rolling seven-day activity count from Today. Activity is a signal only and does not verify achievement. The local disconnect API clears the installation and repository choices; uninstall the App in GitHub to revoke upstream access.

## API server

`server/` contains the Express 5 API (port 3001 in dev) with these endpoints:

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` | Create account (email, password, display name) |
| POST | `/api/auth/login` | Login; returns a session cookie and validated same-origin destination |
| POST | `/api/auth/logout` | Clear session |
| GET | `/api/auth/me` | Current user (requires session) |
| PUT | `/api/profile` | Update display name, bio, goal text, interests |
| GET/PUT/DELETE | `/api/profile/avatar` | Avatar image (JPEG/PNG/WEBP, max 5 MB) |
| GET | `/api/auth/google` | Redirect to Google OAuth (requires credentials) |
| GET | `/api/auth/google/callback` | Google OAuth callback |
| GET/POST | `/api/goals`, `/api/goals/:id` | Create a goal with its initial date-bounded schedule and read authorized goals |
| POST | `/api/plans/generate` | Generate an editable 3–8 milestone draft for the signed-in member (maximum five provider attempts per rolling 24 hours) |
| PUT | `/api/goals/:id/schedule` | Set a date-bounded schedule once for an existing unscheduled goal |
| POST | `/api/goals/:id/invitations` | Owner invites a reviewer or goal participant |
| POST | `/api/invitations/:token/accept` | Accept the invited role using the invited account |
| PUT | `/api/goals/:id/leaderboard-opt-in` | Set the signed-in owner's or participant's per-goal leaderboard choice (off by default) |
| GET | `/api/goals/:id/leaderboard` | Read member-scoped aggregate standings when at least two opted-in participants qualify |
| DELETE | `/api/goals/:id/reviewers/:reviewerId` | Remove a reviewer; transfer open check-ins to an accepted replacement and preserve completed history |
| POST | `/api/goals/:id/check-ins` | Submit a note and up to 3 JPEG/PNG/WebP images (10 MB each) with an idempotency key |
| POST | `/api/check-ins/:id/resubmissions` | Resubmit after a reviewer requests a correction; each round is retained |
| GET | `/api/review-inbox` | Read check-ins assigned to the signed-in reviewer |
| POST | `/api/check-ins/:id/review` | Confirm evidence or request correction |
| GET | `/api/integrations/github/config` | Public, non-secret App-configuration status for the catalog |
| GET/DELETE | `/api/integrations/github` | Read connection status or remove the local GitHub installation reference |
| POST | `/api/integrations/github/connect` | Start the GitHub App installation flow |
| GET | `/api/integrations/github/callback` | Validate signed installation state and connect the personal-account installation |
| GET/PUT | `/api/integrations/github/repositories` | List installed repositories or save Nudge-side repository choices |
| POST | `/api/goals/:id/github/reconcile` | Reconcile activity only for the signed-in member's configured goal repository |
| POST | `/api/check-ins/:id/disputes` | Participant dispute of a completed review |
| POST | `/api/check-ins/:id/disputes/:disputeId/resolve` | Assigned reviewer resolves a dispute as confirmed or correction-requested |
| GET | `/api/check-ins/:id/evidence/:evidenceId` | Read private, re-encoded evidence as the submitter or assigned reviewer |
| GET | `/api/users/visibility` | Read the signed-in member's active public milestone shares and own hidden-member list (no share tokens) |
| GET | `/api/public/community` | Read the opted-in public feed; signed-in views apply mutual-block filtering |

The local API validates decoded image data, limits pixel dimensions, strips source metadata by re-encoding to WebP, and stores the result in MySQL. The route checks the current submitter/reviewer authorization on every evidence read. This is local development storage; a production private-storage provider is not connected. Correction rounds and their review decisions are retained separately, and another round is possible only after a reviewer requests it. Reviewer removal transfers open check-ins to an accepted replacement and revokes the former reviewer's access; it does not change completed review history. Text drafts are kept in the current tab; selected photo files are not restored after a page reload.

Secrets (`MYSQL_*`, `OAUTH_COOKIE_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, and optional `OPENAI_API_KEY`) and provider identifiers belong in `web/.env.local` (gitignored). AI plans use the server-side Responses API with `store: false`; only a goal title, category, and the member's explicitly entered first action are sent. Generation is limited to five attempts per account per rolling 24 hours. Review and edit a draft before saving it; manual goal creation remains available if the key is absent or the provider fails. See [AUTH_SETUP.md](../docs/AUTH_SETUP.md) for the least-privilege GitHub App registration and local setup.

## Hosting

`npm run build` writes `out/` and refreshes the static export in `public/` for Vercel's CDN. Commit the generated `public/` export when publishing UI changes; the Express deployment's build summary showed that generated pages were omitted unless present in the source commit. It resets `public/` to the checked-in source assets before each local build, so repeated builds do not conflict with Next's internal `/_next` route. Vercel runs `npm run build:vercel`, which verifies the committed homepage, login page, and framework chunks without modifying `public/` after Vercel has collected its static assets. The `.openai/hosting.json` identity belongs to the private Sites preview; preserve it for subsequent preview updates. Production application infrastructure remains the proposal in the parent `BUILD_PLAN.md`.

Search indexing is disabled while this is a private development preview.

In the static export (`npm run build`, not `npm run build:local`), `NEXT_PUBLIC_AUTH_ENABLED` is false: account forms show a preview acknowledgement and no credentials are transmitted. The Express API is only active in dev (`npm run dev`) or when started explicitly (`npm run api`).
