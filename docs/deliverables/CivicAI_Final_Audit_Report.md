# CivicAI Final Audit Report

**Audit date:** 8 December 2026 (Asia/Manila)
**Project:** C:\laragon\www\civicai
**Branch / reviewed baseline:** main, 1356c52f51cca466f692887a267ef3c2c3f04ec7
**Current worktree:** dirty before audit; preserved.

## Overall readiness

**PARTIAL — suitable for a controlled resident-flow presentation, not fully end-to-end verified.** Source inspection, build/static checks, live health/database metadata, and selected read-only resident workflows passed. Administrator access was blocked by one rejected supplied credential. Data-changing workflows were intentionally not executed against the shared database.

## Frontend findings

- **PASS:** TypeScript no-emit check and production build. Vite 8.0.5 generated public/app; the app returned HTTP 200.
- **PASS:** Resident sign-in, session restore after reload, report dashboard, status filtering, report details/history, incident-location dropdown, unsaved-draft warning, notification popover, profile, password visibility control, and logout were observed in the browser.
- **PASS with scope:** Desktop report details at 1440×900; mobile dashboard/profile/notification popover at 390×844. Mobile document width did not overflow the viewport. No console errors/warnings were captured on the pages reached.
- **BLOCKED:** Complete failed-network inspection; the browser tool exposed console logs but not a comprehensive network-failure panel. App/API data loaded and health endpoint passed.
- **Potential UX risk:** Selected session restoration/polling catches errors without a visible service error. Not a confirmed security issue and not changed.

## Backend findings

- **PASS:** PHP syntax check across 28 PHP files.
- **PASS:** GET /api/health.php returned HTTP 200 with status ok; GET /app/ returned HTTP 200.
- **PASS:** Resident API read paths returned dashboard/report/history/notification/profile data. Admin behavior was not reached.
- **BLOCKED:** Report submission, upload, Gemini, notification mark-read, password change, review/status/comment writes, and resident/code writes were not attempted because they would change persistent records, credentials, or external quota.
- One admin login with the supplied credential returned generic invalid-credentials. No alternative credentials or reset were attempted; admin workflow is BLOCKED, not a confirmed application defect. That failed sign-in may increment the login throttle record.

## Database findings

- **PASS:** Read-only PDO connection to civicai_app.
- **PASS:** INFORMATION_SCHEMA showed 13 tables and 16 foreign keys; current columns include report AI fields, resident profile/code fields, and no legacy Assistance tables/notification column. Schema metadata only was read; no person/report rows were queried.
- No migrations, destructive queries, or data edits were run. In particular, database/011_remove_assistance.sql contains DELETE/DROP operations and was not executed.

## AI/ML findings

- Deployed photo model: frontend/public/models/civicai-image-model.json, SHA-256 EE7F97E97429ED86F68A9BD95F3F4FEE986C791FC468753C90637862A4B6DE12. Hash was unchanged after the build.
- It resizes to 64×64, grayscale, HOG (9 bins, 8×8 cells, 2×2 blocks; 1,764 features), then balanced Logistic Regression. It suggests Infrastructure or Sanitation only.
- Production training report: 4,921 deduplicated images; 3,881 train / 1,040 grouped holdout; 89.04% accuracy and 89.35% balanced accuracy. At confidence ≥0.60, 991/1,040 predictions were accepted at 95.3% coverage and 90.4% accepted-prediction accuracy. These are same-source holdout metrics, not local barangay performance.
- frontend/scripts/verify-model.mjs **PASS** (model math parity). It is not a retraining or accuracy re-evaluation.
- ml/candidate/ is untracked and not deployed. Its 81.10%/80.37% metrics come from another dataset/split and are not directly comparable. Candidate artifacts, cache, and reports are excluded from the commit.
- Gemini is a distinct, server-side, approval/configuration-gated advisory. No provider request was sent; current deployment configuration is unknown.

## Security findings

**Confirmed vulnerabilities:** none established in this audit.
**Source protections observed:** database-backed role checks; session/CSRF controls; login/signup throttling; prepared SQL and transactions; report/photo/notification owner scoping; photo size/MIME/dimension validation and re-encoding; Gemini opt-in/caps; separate AI and final admin fields.

**Potential deployment risks:** .env, active HTTPS/proxy settings, APP_ENV, Gemini approval/terms, backup/monitoring posture were not inspected. README states public hosting and operational backup/monitoring are outside the local demo scope. Do not treat source controls as deployment certification.

## Test results

| Check | Result |
|---|---|
| TypeScript (tsc --noEmit) | PASS |
| Vite production build | PASS |
| Production model math parity | PASS |
| PHP syntax, 28 files | PASS |
| API health | PASS, HTTP 200 |
| App route | PASS, HTTP 200 |
| PDO and schema metadata | PASS, read-only |
| Resident read-only browser flows | PASS for the flows listed above |
| Admin login and admin workflows | BLOCKED: supplied credential rejected |
| Persistent write workflows / external Gemini | BLOCKED: not executed to protect shared data and quota |
| Exhaustive network-failure inspection | BLOCKED by browser inspection capability |
| git diff --check | PASS; Git emitted LF-to-CRLF warnings for two PHP files |

No general end-to-end test suite is defined in frontend/package.json.

## Defects fixed

No application source repair was made during this audit. The reviewed uncommitted application changes were preserved. The production model was not changed.

## Remaining issues

1. Confirm a valid administrator credential before the presentation if admin screens must be shown.
2. Admin report/resident/statistics workflows remain unverified.
3. Real report/photo/password/review/registry changes were not attempted; use a disposable DB to verify write paths.
4. Gemini enablement and third-party terms remain configuration-dependent and were not tested.
5. Read-only browser review did not exhaustively inspect failed network requests.
6. The project is documented as a local academic demo; production hosting needs separate TLS, privacy, backup, monitoring, and operational review.

## Git checkpoint

The requested documentation deliverables and five reviewed source diffs were staged for a local checkpoint. Other pre-existing untracked docs, frontend.zip, inspection scripts, and ml/candidate are excluded. Because administrator access and write workflows remain blocked, this audit does not certify all requested checks as passing; push to main is withheld until the blocker is resolved.
