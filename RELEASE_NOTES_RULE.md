# Permanent Rule — Yulu Release Notes ("What's New" / Pembaruan Aplikasi)

> **MANDATORY FOR EVERY DEVELOPER & AI AGENT SESSION**

Whenever you ship **any user-facing feature, UI upgrade, or noticeable bug fix** to `main` (deployed to `https://yulu.trolive.id`), you **MUST** update the in-app Apple-style **What's New** registry so Richie and Renita immediately see what changed and where to try it.

## Required Checklist Before Every User-Facing Push to `main`

1. **Bump `LATEST_RELEASE_ID`** in [`src/data/whatsNew.ts`](src/data/whatsNew.ts) using the format `YYYY.MM.DD-vN` (e.g. `'2026.12.01-v1'`).
2. **Prepend a new `AppRelease` object at index `0` of `APP_RELEASES`** in [`src/data/whatsNew.ts`](src/data/whatsNew.ts) whose `id` matches `LATEST_RELEASE_ID` exactly.
3. **Keep highlights short, human, and actionable (3–5 items max):**
   - **Zero code jargon** (no file names, API paths, or CSS class names).
   - Every item **MUST** define:
     - `badge`: `'Baru'` | `'Diperbaiki'` | `'Lebih Cepat'` (plus `badgeEn`)
     - `title` & `titleEn`: concise headline
     - `description` & `descriptionEn`: 1 clear human sentence
     - `whereToFind` & `whereToFindEn`: exact in-app navigation cue (e.g. `"Beranda -> Kartu Belajar Lewat Lagu"`)
     - `actionLabel` & `actionLabelEn`: short 1-tap label (e.g. `"Buka"`)
     - `route`: a valid `WhatsNewRoute` (`'songs' | 'progress' | 'learn' | 'couple' | 'scenes' | 'reflex' | 'review' | 'home'`)
     - `icon` & `accent`: matching visual category (`emerald` | `teal` | `amber` | `rose`)
     - `audience`: `'all' | 'richie' | 'renita'` so each learner only sees relevant updates
4. **Never mutate or clear user progress keys** — seen state lives strictly in `yulu.seen-release.v1.<memberId>`.
5. **Run the verification gate** before pushing:
   ```bash
   npm run typecheck && npm run build && npm test
   ```
   `tests/whats-new.test.mjs` enforces that `LATEST_RELEASE_ID === APP_RELEASES[0].id`, all required fields are non-empty, all routes are valid, audience filtering works, and per-profile seen tracking is isolated.
6. **Quick visual QA:** open `/?profile=qa_sandbox&whatsnew=1` at `390×844` to confirm the sheet fits cleanly and every `Buka ->` button navigates to the right destination.

## When You May Skip Bumping `LATEST_RELEASE_ID`
- Pure internal refactors, comments, or test-only edits with zero visible behavior change for Richie or Renita.
