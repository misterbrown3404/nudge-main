# Nudge landing page

Next.js App Router, React, and TypeScript. The first release is an exported landing page with a small device-local goal starter. It describes the product direction without claiming that account services, live verification, AI, publishing, or payments are connected.

## Run

```sh
npm ci
npm run dev
```

The development URL is http://127.0.0.1:3000. The repository records the development Node version in `.nvmrc` and pins dependency versions and the npm lockfile.

## Verify

```sh
npm run typecheck
npm run build
npm run test:e2e
```

Browser tests serve the production export on port 3100. On macOS they use an installed Google Chrome. On other platforms, install Playwright's Chromium or set `PLAYWRIGHT_CHROME_PATH` to an approved browser executable. Python 3 is used only to serve static files during tests.

The suite checks category tabs and keyboard navigation, a saved/restored local draft, escaped SVG card download, storage failure, mobile navigation and overflow at 320/390/768/1440px, FAQ interaction, reduced motion, and automated axe accessibility checks. Automated checks are not a complete accessibility audit.

## Implementation

- `src/app/page.tsx`: server-rendered page narrative and product illustrations.
- `src/components/landing-interactions.tsx`: isolated client interactions and native dialog.
- `src/lib/goals.ts`: typed illustrative category plans.
- `src/app/globals.css`: responsive layout, component styling, and CSS motion.
- `src/app/tokens.css`: application copy of the project design tokens; keep synchronized with `../design/tokens.css`.
- `next/font/local` loads the bundled Manrope and Space Grotesk Latin variable fonts. Their licenses are included in the corresponding Fontsource packages. No runtime Google Fonts request is required.

The starter stores a draft under `nudge.goal-draft.v1` in this browser. It does not transmit the draft, create an account, publish progress, or charge money. Exported cards represent a starting intention, not verified achievement.

## Hosting

`npm run build` writes `out/`. The `.openai/hosting.json` identity belongs to the private Sites preview; preserve it for subsequent preview updates. Production application infrastructure remains the proposal in the parent `BUILD_PLAN.md`. Switching to authenticated server features will require revisiting static export configuration.

No application secrets are needed for this release. Search indexing is disabled while this is a private development preview.
