# CivicAI

CivicAI is a community issue reporting project. Residents submit a description, location, and optional photo. Staff review reports and decide the final category, priority, and status.

AI suggestions are advisory. Staff make the final decisions. The project build is intended for adult reviewers and fictional synthetic report data.

## Project structure

- `frontend/` — React, TypeScript, Vite, and Tailwind UI
- `public/api/` — PHP API endpoints
- `src/` — PHP configuration, session authentication, and shared security helpers
- `database/` — schema, migrations, and setup utilities
- `storage/uploads/` — local uploaded photos; never commit its contents
- `ml/` — image model training script, report, and model-math verification
- `samples/` — synthetic evaluation manifest and sample photos
- `public/app/` — generated frontend build output; created by the build command

The sibling `C:\laragon\www\train-model` directory is a dataset and documentation workspace, not the trainer. The deployed classifier is trained by `ml/train_image_model.py` from image folders copied into `ml/data/`. The handoff is manual and one-directional.

There is no Composer package manifest or PHP `vendor/` directory. The PHP backend uses PHP extensions provided by Laragon.

## Requirements

- Windows with Laragon
- Apache and MySQL enabled in Laragon
- PHP 8.1 or later with PDO MySQL, cURL, Fileinfo, mbstring, and GD; EXIF is optional and used only for JPEG orientation before metadata is stripped
- Node.js and Corepack
- Git
- `corepack pnpm` for frontend dependencies

## Setup

1. Copy `.env.local.example` to `.env` for local development, or `.env.example` for production, and set the database and AI values. Never commit `.env`.
2. Create the database and apply migrations `001_schema.sql` through `011_remove_assistance.sql` in order. `001_schema.sql` already includes `permanent_address`; migration `007_profile_address.sql` is only for older databases that predate it. Migration `009` adds resident access, report notifications, and the historical Assistance schema. Migration `010` adds fictional resident profile fields and encrypted code display support. Migration `011` removes Assistance while preserving report notifications.
3. Run `php database/check_setup.php` to verify the connection, tables, and migrations.
4. Run `corepack pnpm install --frozen-lockfile` and `corepack pnpm build` from `frontend/`.
5. Open `http://civicai.test/app/`.

## AI components

- **Gemini triage** runs server-side from `public/api/triage.php`. It sends the description and optional photo, validates strict JSON against the category/priority whitelists, and writes only `ai_*` columns. It never sets final admin values.
- **Photo-only classifier** runs in the admin browser from `frontend/src/imageModel.ts`. It loads `frontend/public/models/civicai-image-model.json`, uses HOG features and logistic regression, and suggests only `Infrastructure` or `Sanitation`. It is advisory and does not modify the database.

The model artifact is copied by Vite into `public/app/models/`. The browser requests it with `cache: "no-cache"` so a retrained model is revalidated instead of silently reused.

## Security notes

- Authenticated `POST` requests require the `X-CSRF-Token` header issued by `me.php` or `login.php`.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `APP_ENV=production`.
- Sessions expire after 2 hours of inactivity or 12 hours absolute.
- Signup attempts are limited to 10 per hour per IP; login failures are limited to 5 per 15-minute window per IP/email pair.
- Resident signup requires a short-lived one-use six-character registration code. The registry stores a one-way hash and encrypted display copy; the application encryption key must remain in the ignored `.env` file and be included in secure local backups.
- Initial administrator accounts can be marked to require a password change before using the rest of the application.
- Residents see only their own in-app report notifications.
- API responses send `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`. The built app also sends a restrictive Content Security Policy.
- Photo responses use a SHA-256 ETag and `private, no-cache`, so replacing a photo does not leave a stale image cached for an hour.

## Verification

```powershell
php database/check_setup.php
php tools/eval_triage.php --limit=1
corepack pnpm --dir frontend test:model
corepack pnpm --dir frontend build
```

`tools/eval_triage.php` now uses an official address (`--location` or `CIVIC_LOCATION`) instead of the manifest's placeholder location, and it checks that the evaluation admin has a valid permanent address. It does not modify the sample manifest.

The Python/JavaScript check verifies the exported coefficients, intercepts, and softmax math. Image resizing and HOG parity between Pillow/scikit-image and the browser still need a browser-level fixture.

## Data maintenance

Do not run a full-database reset for this dataset. The existing `civicai_app` database contains 100 fictional resident records and an Admin account. The 30 marked synthetic reports were removed with a scoped backup and cleanup; new reports are expected to come from resident submissions. The former demo-reset command has been retired.

## Limitations

- The classifier covers only two of the six CivicAI categories and was evaluated on a same-source holdout, not local barangay photos. `Flooding` and `Drainage` are not supported: no verified flood dataset is on disk, and the drainage archive only contains leaf-density close-ups.
- No email notifications, email verification, self-service password reset, account deletion, or data export are implemented.
- This is a local, synthetic-data academic demonstration. Public hosting, domain, HTTPS, backups, and monitoring are out of scope.
- The presentation UI intentionally omits the prominent demo/privacy banner. The adult (18+) confirmation remains, and the no-real-resident-data rule is documented in `CLAUDE.md`, `ml/README.md`, and `DEPLOYMENT.md`.
