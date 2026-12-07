# Nurse AI Course — handoff (paused Sun Dec 6, 2026, ~8 PM CST)

**Live:** https://kea1e.github.io/nurse-ai-course/ · repo `kea1e/nurse-ai-course` · local `~/projects/nurse-ai-course`
**Learner account:** doxigirl9901@gmail.com — temp password in `~/.hermes/secrets/nurse-course-mom-password`
(forced change on first sign-in; Settings → Change password). **Not sent to her yet.**

## What's done
- 9 modules rewritten cut-and-dry: Quick start, click-by-click Walkthrough, "Open Gemini ↗"-style launch buttons,
  inline dataset downloads, click-to-copy example prompts, MS/HS/other variants, checklist progress (saved per user).
- Start Here: "Getting your practice files" (Make-my-copy + download/import paths), which-app-opens-which-file table,
  "Your progress is saved".
- 4 practice Sheets in Reese's Drive (Viewer, anyone with link) → `site/copies.json` "Make my copy" buttons (verified).
- Sources page (15 verified Virginia/privacy sources), linked citations, Glossary, Datasets, Settings
  (dark mode: Match device / Light / Dark; change password; sign out).
- Course assistant: Supabase Edge Function `assistant` + Claude Haiku (key = Supabase secret; Anthropic console cap $5/mo),
  30/hr & 200/day per user, privacy guard for student identifiers. Verified live.
- Supabase project `nurse-ai-course` (ref xqxdwdvsgditqigtbdxu) in org "Reese Crawford Personal". Signups disabled.
- **Screenshots: 43 of 82 done and live** (checked; modules 05, 06, 07 have none yet). Cron job cancelled at Reese's request — no more computer use; remaining 39 need a decision on how to capture.

## Next steps
1. **Remaining 65 screenshots** — cron job `14232d4c92d7` fires **11:10 PM tonight** (needs the Mac awake, Chrome open,
   ChatGPT limit reset at 11:05). It follows `scripts/shots/RESUME.md`. If it didn't run/finish: run the job again
   (`hermes cron run 14232d4c92d7`) or ask Thalia to "resume nurse course screenshots".
2. After shots land: look through each module once (desktop + phone), then send Mom the link + temp password.
3. Optional: delete the extra "Copy of Nurse Course - Visit Log (practice)" in Reese's Drive.
4. Iterate on content with Mom's feedback (she hasn't seen it yet); consider her division manual for Module 7 (she loads it into NotebookLM herself).
5. Deferred: pull the TA course (ISYS 21003) materials into iCloud `UARK/Fall '26` (needs a UARK Chrome window).

## Operating notes
- Content lives in private `content/` (gitignored) → `python3 scripts/sync_content.py` pushes it to Supabase
  (secrets: `~/.hermes/secrets/nurse-course-supabase.env`). Site code is `site/` → GitHub Actions Pages.
- After any `site/` change bump cache-busting: `v=$(date +%s); sed -i '' -E "s#\?v=[0-9]+#?v=$v#g" site/*.html`.
- Pages deploys occasionally fail on GitHub's side ("Deployment failed, try again later" / artifact not found):
  `gh workflow run pages.yml --ref main`, then confirm `https://kea1e.github.io/nurse-ai-course/shots/manifest.json`.
- Supabase CLI default login is the **Tina Salon** account; this project uses the personal token in
  `~/.hermes/secrets/supabase-personal-token` via `SUPABASE_ACCESS_TOKEN=...`.
- QA: `python3 scripts/verify_site.py <url> --module "<title>"` and `python3 scripts/qa_visual.py` (test account only).
