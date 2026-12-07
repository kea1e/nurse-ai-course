# Nurse AI Course — shared build spec (v1)

Owner: Reese Crawford (GitHub `kea1e`). Learner: his mom, a **Virginia public-school nurse**, first time using AI,
comfortable-ish with a computer but new to Google Workspace power features. Goal: beginner → solid intermediate
at using **Gemini + Google Workspace (Docs, Sheets, Forms, Drive, Calendar, Gmail, Slides, NotebookLM)** in school nursing.
Tone: warm, plain, respectful — NOT elementary. Short paragraphs, exact click paths, "why this matters" first.

## The three walkaways (every module must map to at least one)
1. **Better management of the school nurse's office** (logs, trackers, reminders, templates, less repeat typing).
2. **Flexibility across middle school, high school and other settings** — every module has a MS variant, a HS variant,
   and an "other uses" note (field trips, athletics, summer school, staff wellness).
3. **Check a division Health Services Manual against Virginia's legal structure** (Code of Virginia, Virginia
   Administrative Code, VDH / VDOE school-health guidance) — side-by-side, with citations, using NotebookLM + Gemini.

## Hard rules
- **Privacy:** fictional data only. Teach FERPA basics (school health records are education records), when HIPAA
  does/doesn't apply, and: never paste a student's name/ID/diagnosis into a personal AI account; use the division's
  Workspace account and follow district AI policy; de-identify before asking AI.
- **Legal content:** only cite sources you actually fetched and read (record URL + date verified). Never invent a
  section number. Every legal module ends with "This is a study aid, not legal advice — confirm with your division's
  health services coordinator / VDH."
- Google UI changes often: give click paths, plus "if your screen looks different, ask the assistant or search Help".
- Out of scope: Tableau, SQL, Power BI, Salesforce.

## Modules (ids are fixed — all subagents use these)
| id | title |
|---|---|
| 00-start-here | Start Here: how this course works, privacy rules, using the course assistant |
| 01-gemini-basics | Talking to Gemini: prompts that work, checking answers, when AI is wrong |
| 02-docs | Google Docs + Gemini: parent letters, care-plan drafts, staff memos, translation, reading level |
| 03-sheets | Google Sheets: visit log, med-administration log, immunization tracker, supply inventory; formulas, filters, conditional formatting, pivot tables, charts, Gemini in Sheets |
| 04-forms | Google Forms → Sheets: visit intake, staff injury report, field-trip med checklist |
| 05-drive-calendar-gmail | Drive folders + sharing, Calendar for screenings & med expirations, Gmail templates/filters |
| 06-images-slides | Gemini image generation + Slides: health posters (MS hygiene, HS vaping), staff trainings (epinephrine, AED) |
| 07-manual-vs-virginia-law | NotebookLM: compare a Health Services Manual with Virginia law & VDH/VDOE guidance, with citations |
| 08-capstone | Capstone: build your "Nurse Office Command Center" (Drive + Sheet dashboard + Form + templates), MS or HS version |

## Content format (repo `content/`)
- `content/modules/<id>.md` — YAML front matter:
  `id, order, title, minutes, walkaways: [1,2,3], summary` then Markdown body with these H2 sections in order:
  `Why this matters`, `What you'll learn`, `Walkthrough` (numbered steps, exact clicks), `Try it` (practice using a dataset),
  `Middle school / High school / Other settings`, `Ask the assistant` (3–5 example prompts), `Privacy check`, `Checklist`.
  The Checklist is a list of lines `- [ ] {#step-id} text` (step ids unique within the module, kebab-case) — the site tracks these.
- `content/datasets/*.csv` — fictional, realistic Virginia school-nurse data (no real names; obviously fake names fine).
- `content/sources.json` — `[{id, title, publisher, url, verified_on, covers, key_points:[...]}]` for every legal/policy source cited.
- `content/glossary.md` — plain-English terms (prompt, hallucination, IHP, FERPA, NotebookLM source, pivot table...).

## Architecture
- **Frontend:** static site in repo root `site/` → GitHub Pages at `https://kea1e.github.io/nurse-ai-course/`.
  No course content in the public repo build output; module bodies are fetched from Supabase **after login**.
- **Supabase** (org "Reese Crawford Personal", id `ursushjlkqlbeaisaloa`): email+password auth (signups disabled; accounts
  created by admin), tables:
  - `modules(id text pk, ord int, title text, minutes int, summary text, walkaways int[], body_md text, updated_at timestamptz)` — RLS: select for `authenticated` only.
  - `progress(user_id uuid default auth.uid(), module_id text, step_id text, done bool, updated_at timestamptz, primary key(user_id,module_id,step_id))` — RLS: users read/write own rows.
  - `datasets`/`sources` may be served the same way (authenticated read) or as Storage objects behind auth.
  - `scripts/sync_content.py` upserts `content/` into these tables using the service-role key read from
    `~/.hermes/secrets/nurse-course-supabase.env` (never committed).
- **Course assistant (chatbot):** CHANGED — Supabase Edge Function `supabase/functions/assistant` (no VPS), Claude Haiku
  via ANTHROPIC_API_KEY set as a Supabase secret; CHAT_API_URL = `<SUPABASE_URL>/functions/v1/assistant`. Original plan was
  `server/` — Python FastAPI on the Oracle VPS behind Caddy HTTPS. `POST /chat` with `Authorization: Bearer <supabase access_token>`; server verifies the token with
  Supabase (`/auth/v1/user`), retrieves relevant chunks (BM25 over module bodies + sources.json key points + glossary),
  calls an LLM via a provider adapter (`LLM_PROVIDER=anthropic|gemini|openai`, key from env), answers ONLY from
  retrieved course content + general Google-Workspace know-how, cites module/source ids, refuses to process identifiable
  student data (detect & warn), per-user rate limit. Frontend has a chat panel on every page calling `CHAT_API_URL`.
- Secrets never in git. Site config `site/config.js` holds only public values (Supabase URL + anon key + CHAT_API_URL).
