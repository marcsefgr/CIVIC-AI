# Production deployment checklist (historical reference)

> **Not an active task list.** CivicAI is a local, synthetic-data academic demonstration. Public hosting, domains, and production email are intentionally out of scope. This file is kept as technical reference for a hypothetical future deployment; do not action its hosting steps as part of the project.

The application is a PHP 8 + MySQL app with a built React frontend. Serve `public/` as the web document root and mount the frontend at `/app/`. Keep `.env`, `src/`, `database/`, and `storage/` outside the document root. Enable HTTPS before setting `APP_ENV=production`.

## Hosting requirements

- PHP 8 with PDO MySQL, Fileinfo, cURL, mbstring, GD, and Exif enabled
- MySQL 8 (or compatible) and permission to create/alter the application schema
- Apache with rewrite support, or equivalent routing for `/api/*` and `/app/`
- HTTPS, writable `storage/uploads/`, and a server-side environment file
- An approved AI provider whose terms allow the app's intended resident audience and personal-data processing

## Before launch

1. For local Laragon setup, copy `.env.local.example` to `.env` and set a Gemini key only if you intend to enable AI for synthetic demo reports. For production, create a dedicated database and least-privilege database user; do not use the Laragon `root` account.
2. Copy `.env.example` to the host's private environment configuration; set the actual HTTPS origin, database credentials, Gemini key/model, and conservative `AI_DAILY_CAP` and `AI_USER_DAILY_CAP` values. Never put the Gemini key in frontend code.
3. Keep `AI_PROCESSING_APPROVED=false` by default. For this project build, enable it only for an access-restricted group of adult reviewers (18+) using synthetic reports/photos, and only after confirming the configured Gemini service tier and terms. Never use real resident data in this project build. A later LGU deployment needs its own provider eligibility, billing, lawful-basis, privacy, and LGU/DPO approvals before any real personal data is sent.
4. For a new database, apply the schema migrations through `database/011_remove_assistance.sql` in order. `001_schema.sql` already contains `permanent_address`; migration `007_profile_address.sql` is only for older databases and will fail with a duplicate-column error on a fresh 001 install. For an existing CivicAI database, apply only migrations not already applied.
5. Generate and keep `REGISTRATION_CODE_ENCRYPTION_KEY` in private environment configuration. Back it up separately and retain the same key during restore; losing it prevents staff from displaying existing codes.
6. Run `corepack pnpm install --frozen-lockfile` and `corepack pnpm build` from `frontend/`; deploy the resulting `public/app/` files with the PHP app. The build copies `frontend/public/models/civicai-image-model.json` into `public/app/models/` and copies `frontend/public/.htaccess` for static security headers. Rebuild after any model retraining.
7. Create the initial admin with `php database/seed_admin.php "Admin Name" admin@example.org` on the host, then enter a unique password of at least 12 characters at the prompt.
8. Point the domain's document root to `public/`, enable HTTPS, set `APP_ENV=production`, and verify `APP_ORIGIN` exactly matches the deployed scheme and host. The domain root redirects to `/app/`.
9. Ensure `storage/uploads/` is writable by PHP but is not web-accessible. Set restrictive upload/storage quotas and configure encrypted backups with a tested restore process.
10. The project privacy notice intentionally leaves LGU controller, DPO/contact, retention, and rights fields blank. Before a real LGU deployment accepts personal data, complete and obtain approval for controller identity, official privacy contact, lawful basis, data recipients and cross-border processing, retention/deletion period, user-rights channel, and complaint instructions. Remove every bracketed placeholder.
11. Before live use, review account access, admin provisioning, audit/log retention, incident response, dependency updates, and data-subject request/deletion procedures with the LGU.

## Automatic AI flow

After a resident submits a report and the optional photo upload completes, the app automatically calls the owner-authorized triage endpoint. A failed upload does not discard the report; the text can still be triaged without the photo. Transient Gemini/network errors receive one automatic retry; persistent failures leave the report available for staff review and can be retried by an admin. Gemini suggestions never set the staff's final category, priority, or status. The signup UI asks users to confirm they are adults and the API enforces that confirmation; the prominent demo/privacy banner was removed for the presentation build. Keep the project restricted to adult reviewers and synthetic data.

The admin review screen also runs a separate experimental photo-only classifier in the browser. It suggests only `Infrastructure` or `Sanitation` from its trained labels; it does not set priority or status, and uncertain results are withheld. It adds no backend service requirement. The Gemini flow above remains unchanged, and staff still make the final decision. Training data, methodology, and holdout metrics are documented in `ml/README.md` and `ml/training_report.json`.

The server omits the exact report location from Gemini prompts. Descriptions and uploaded photos are sent to the configured Gemini API when enabled. Google states Gemini API is a Paid Service only when called from a Cloud Project with active billing; unpaid use may be used to improve Google's products and may be reviewed by humans. Paid-service prompts and responses are not used to improve Google's products, but may be logged for a limited period for abuse monitoring and stored in countries where Google or its agents operate. Google's terms also prohibit using Gemini API as part of an app directed to, or likely to be accessed by, people under 18. The project UI requires self-confirmation that accounts are adult reviewers, but this is not robust age verification; restrict distribution to the adult reviewer group. See [Google's current terms](https://ai.google.dev/gemini-api/terms?hl=en).

## Security configuration

- Authenticated state-changing requests require `X-CSRF-Token`, issued by `me.php` and `login.php`. The React client stores it in memory and sends it on `POST`.
- Session cookies are `HttpOnly`, `SameSite=Lax`, `Secure` when `APP_ENV=production`, with a 2-hour idle timeout and 12-hour absolute lifetime.
- API responses send `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`. The built app adds a restrictive Content Security Policy through `frontend/public/.htaccess`.
- Signup is limited to 10 attempts per hour per IP. Login remains limited to 5 failures per 15 minutes per hashed IP/email pair.
- Photo responses use a SHA-256 ETag with `Cache-Control: private, no-cache`, so a replaced photo is revalidated instead of served stale for an hour.
- `report_review.php` writes category, priority, and verification changes to `report_audit` when migration `008` is applied.

## Account recovery and login throttling

The login endpoint limits failed attempts to five per 15-minute window for each hashed IP/email pair. It returns HTTP 429 while that pair is temporarily blocked. For operator-assisted password recovery, use the server console rather than a public reset form. In PowerShell, enter the new password at the secure prompt and run the CLI updater:

```powershell
$securePassword = Read-Host "New account password" -AsSecureString
$env:CIVIC_NEW_PASSWORD = [System.Net.NetworkCredential]::new("", $securePassword).Password
php database/reset_password.php admin@example.org
Remove-Item Env:CIVIC_NEW_PASSWORD
$securePassword = $null
```

The password is stored as a password hash. Replace the email with the account to recover.

## Historical launch notes (inactive)

- Production hosting provider/domain and database have not been selected/configured and are not required for the demo.
- The project build serves synthetic data to adult reviewers. No LGU privacy fields should be invented.
- Restrict project access to adult reviewers and synthetic data. Confirm the Gemini service tier/terms before enabling AI. Do not use real resident data; an eventual LGU deployment needs separate legal, privacy, provider, billing, security, and operational approval. Gemini Developer API terms may make it unsuitable for a public barangay audience that includes minors.
- Signup rate limiting is implemented, but email verification and self-service account recovery are still missing. Operational monitoring/backup setup still needs an LGU-specific production review. Photo uploads are re-encoded with GD to strip embedded metadata; enable the required PHP extensions on the host.
- The photo-only classifier is experimental and covers only Infrastructure and Sanitation. It was evaluated on a same-source holdout, not local barangay photos. Rebuild the frontend after retraining and keep `ml/model_math_fixture.json` in sync with the exported artifact.
- Apply `database/008_report_audit.sql` before deploying the review audit trail; `check_setup.php` reports whether it is present.
