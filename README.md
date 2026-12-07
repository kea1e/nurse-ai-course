# Nurse AI Course

A static, sign-in-only course site with Supabase Auth, Postgres row-level security, and a Supabase Edge Function for the course assistant. GitHub Pages publishes only `site/`; no lesson or dataset is included in the deployed files. Keep the private `content/` tree out of Git.

## Set up the backend

Use Supabase CLI v3. Link only to the newly provisioned course project. Confirm the project reference and organization before running a remote command.

```sh
supabase link --project-ref "$SUPABASE_PROJECT_REF" --output-format text --yes
supabase db push --remote --output-format text --yes
```

Disable public signups before creating accounts. Set the remote Auth `disable_signup` field to `true` via the Management API or turn off new user signups in the Supabase dashboard. Verify that password sign-in is enabled and public signup is rejected. The committed Auth configuration already disables signup for local development. Use the Auth Admin API to create confirmed accounts without sending invitations. A temporary-password learner account should have `user_metadata.must_change_password` set to `true`; the site then requires the first password change before it loads the course UI. That flag is an onboarding control, not a replacement for RLS.

Fill in `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `site/config.js` with the project's URL and anon or publishable key. The assistant URL derives from the project URL. The browser must never receive the service-role key, admin token, or passwords in config. Set the repository's Pages source to GitHub Actions; the workflow publishes `site/` unchanged on `main`.

## Sync content

Create `~/.hermes/secrets/nurse-course-supabase.env` with mode `600`. The sync requires `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The smoke test additionally requires `SUPABASE_ANON_KEY`, `TEST_USER_EMAIL`, and `TEST_USER_PASSWORD` for a disposable test account. Keep the project reference and DB password in that private file, not in Git.

```sh
python3 -m pip install -r scripts/requirements.txt
python3 scripts/sync_content.py --dry-run
python3 scripts/sync_content.py
```

`--content-dir` selects an alternate private content tree. Re-running upserts each row by ID without duplicating it. Removing a file from the tree does not delete its row. Keep module IDs, order numbers, and checklist step IDs stable: checklist progress belongs to the learner and uses the module and step IDs as keys.

## Verify

```sh
python3 -m unittest discover -s scripts
python3 -m playwright install chromium
python3 scripts/verify_site.py https://kea1e.github.io/nurse-ai-course/
```

Add `--module 'Exact module title'` to verify anonymous REST, test account onboarding, password change and re-login, checklist persistence, and authenticated routes against a provisioned backend. This mode changes and restores only the configured disposable test account, never a learner account.
