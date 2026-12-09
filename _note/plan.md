# CMS ProdSup 2026 — Plan

Mini CMS for a course taught by 3 instructors (**NR**, **AC**, **SR**). Students log in with their
registered email (normally @cmu.ac.th; any domain is accepted) to see raw scores (individual + project), submit instructor-evaluation evidence,
and review their project teammates.

Course code: **255217**.

---

## 1. Stack & deployment

| Part | Choice |
|---|---|
| Backend | PocketBase v0.40 as a Go app (`backend/`), custom routes + hooks + background worker in Go |
| OCR | `tesseract` CLI (Thai + English data), called from Go worker pool. **No FastAPI.** |
| Frontend | React 19 + Vite + TanStack Query + Tailwind/daisyUI + react-router (`frontend/`) |
| CSV parsing | papaparse in browser → server validates (dry-run preview, then commit) |
| Deploy | One Linux binary serving the built frontend from `pb_public`, run under supervisord. Tesseract via pixi (add `linux-64` platform) + `tha.traineddata`. Back up `pb_data/`. |

Language: **Thai UI for students**, **English UI for instructors/admin**.

---

## 2. Roles & permissions

| Role | Can |
|---|---|
| Student | See own visible scores (when unlocked), submit evaluation evidence, see own queue number, do peer reviews |
| Instructor (`instructor_code` = NR/AC/SR) | **See all** scores; **edit only own** (assessments where `owner` = own code); see evaluations, review/override; see peer reviews |
| Admin (`is_admin`, NR) | Everything: setup, settings, guards, edit any instructor's scores |

Students never write scores and never see peer-review scores they received.

---

## 3. Authentication

- Auth collection `users`, **pre-registered only** (no public sign-up; `createRule` = admin only).
- **Email + one-time code (PocketBase OTP)**. OTP valid **10 minutes** (Gmail can be slow).
- **Unknown email → explicit error**: "อีเมลนี้ไม่อยู่ในระบบ กรุณาใช้อีเมลที่ลงทะเบียนไว้"
  (hook on OTP request; PocketBase by default hides this — we override on purpose).
- **Set password**: after logging in by code, a student can set a password
  (custom route `POST /api/me/password`, because PocketBase normally requires the old password).
  Later logins: email + password, no email sent. Forgot password = log in by code again, set new.
- Gmail SMTP (app password). Rate-limit OTP requests per email/IP to protect the ~500/day quota.
- `users` is not self-editable (prevents students changing `role` etc.); all self-service via custom routes.

---

## 4. Data model

### `users` (auth)
| Field | Notes |
|---|---|
| email | unique, login |
| name | |
| role | `student` / `instructor` |
| is_admin | bool |
| instructor_code | `NR` / `AC` / `SR` (instructors only) |
| student_id | unique, students only |
| section | text |
| scores_unlocked | bool, **server-computed** (see §7.4) |

### `projects`
| Field | Notes |
|---|---|
| owner | `NR` / `AC` / `SR` |
| code | e.g. `G01` — **unique per owner** (NR-G01 and AC-G01 can both exist) |
| name / topic | |
| section | optional |

### `project_members`
| Field | Notes |
|---|---|
| student | → users |
| project | → projects |
| owner | copied from project by hook |

- Unique `(student, owner)` → **at most one project per instructor per student**; a student can be
  in an NR project and an AC project at the same time, or in none yet.
- Rotation (NR → AC → SR) = add membership for the next instructor; old memberships stay (old project scores remain visible).
- "Unassigned" check is **per instructor** ("23 students have no AC project").

### `assessments`
| Field | Notes |
|---|---|
| owner | `COURSE` / `NR` / `AC` / `SR` |
| kind | `individual` / `project` |
| name | e.g. `Quiz 1`, `Attendance`, `Total`, `ERPNext/NodeRED` |
| visible_to_student | bool — hidden items (not yet released, or never shown) |
| order, max, description | display only |

- **No calculation anywhere.** "Total" is just another `individual` assessment entered manually.
- Individual assessments are per-student only, not tied to projects.
- **Course scores** (owner `COURSE`, added 2026-12-08): numbers that belong to no single instructor,
  e.g. the overall course score. **Individual only** (projects always belong to an instructor),
  **admin only** to write, any instructor reads. Same visibility toggle and guards as everything
  else (no separate release or lock). No letter grades on this platform. See "Course scores notes".

### `assessment_components` (project assessments only)
| Field | Notes |
|---|---|
| assessment | → assessments (kind = project) |
| name | e.g. `ERPNext`, `NodeRED`, `Penalty`, `Teamwork` |
| visible_to_student | bool — hidden sub-score also hides its comments |
| order | |

Project-level adjustments (penalty, teamwork) are just components.

### `individual_scores`
| Field | Notes |
|---|---|
| student | → users |
| assessment | → assessments (kind = individual) |
| value | number (nullable) |
| note | text |

Unique `(student, assessment)`.

### `project_scores`
| Field | Notes |
|---|---|
| project | → projects |
| component | → assessment_components |
| value | **text** (number or letter: `8.5`, `B+`) |
| comments | JSON array of strings (multiple comments) |

Unique `(project, component)`. Hook checks `project.owner == component.assessment.owner`.

### `eval_submissions`
| Field | Notes |
|---|---|
| student | → users (set by hook) |
| slot | `course` / `NR` / `AC` / `SR` |
| image | file, image types only, ≤ 5 MB |
| sha256 | set by hook (info for staff only; the same image in several slots is allowed, see §7.3) |
| status | `queued` / `processing` / `approved` / `needs_review` / `rejected` |
| ocr_score, ocr_text, ocr_details | worker output |
| decided_by | `ocr` / `timeout` / `mode` / user id of instructor |
| review_note | reason shown to student on reject |
| processed_at | |

A student may re-upload a slot unless it is already approved; latest submission per slot counts.

### `peer_rounds`
| Field | Notes |
|---|---|
| owner | `NR` / `AC` / `SR` — round applies to that instructor's projects |
| title | e.g. "NR project — final peer review" |
| is_open | bool: round is **active** (visible to students, counts for the peer guard) |
| levels | JSON: descriptions for 0–4 (TH + EN), editable per round |

Several rounds may be active at once (e.g. NR and AC). There is no "closed" state: rounds stay
active (see §8).

### `peer_reviews`
| Field | Notes |
|---|---|
| round | → peer_rounds |
| project | → projects (snapshot at review time) |
| reviewer, reviewee | → users |
| score | 0–4 |
| comment | text, optional |

Unique `(round, reviewer, reviewee)`. No self-review. **Final once submitted** (no edits); an
instructor can reset a student's reviews in a round.

### `settings` (single record)
| Field | Default |
|---|---|
| eval_guard_enabled | false |
| peer_guard_enabled | false |
| ocr_mode | `auto` (`auto` / `approve_all` / `manual`) |
| ocr_workers | 2 (restart to apply) |
| ocr_threshold | 60 (lenient) |
| auto_approve_minutes | 30 |

---

## 5. Access to scores

- **Students do not read score collections directly.** One endpoint, `GET /api/me/scores`, builds the
  student's view server-side: only own scores, only `visible_to_student` items/components, only
  projects the student belongs to, and **only if `scores_unlocked`**. Otherwise returns the lock checklist.
  (Simpler and safer than complex collection rules.)
- Instructors/admin use the collection API with rules:
  read = any instructor; write = `assessment.owner = @request.auth.instructor_code || @request.auth.is_admin`.

Student page layout: first a **ภาพรวมรายวิชา** tab (course scores, if any are visible), then one tab
per instructor → individual items, then one section per project the student belongs to (components
+ comments). Student with only an NR project sees nothing for AC projects.

---

## 6. CSV imports (all: upload → server dry-run preview → commit in one transaction)

Preview shows: new / changed / unchanged / errors (unknown student ID, unknown project, bad value).
UTF-8 with or without BOM (Excel). **Empty cell = no change** (never deletes).

### 6.1 Students & project membership
```
student_id,email,name,section,NR_project,AC_project,SR_project
650610748,kittiisak_b@cmu.ac.th,กิตติศักดิ์ บัณฑิต,001,G26,,
```
Email: any domain, basic format check only (unique across users).
Missing projects are created (owner + code). Manual UI also available: create student, create
project, move student between projects, list unassigned per instructor.

### 6.2 Individual scores (wide)
```
student_id,Quiz 1,Quiz 2,Attendance,Total
650610748,8,7.5,10,85
```
Uploader picks owner (instructors: fixed to own code). Unknown column → option to create assessment.

### 6.3 Project scores (wide, one sheet per assessment)
Changed from the original long format (2026-12-07) to match how grading is done in Excel.
The assessment (e.g. `ERPNext/NodeRED`) is picked on the upload page; columns are its components.
```
project,name,members,ERPNext,ERPNext comment,NodeRED,NodeRED comment
G26,,650610748 650610749,A,"Good master data
Missing BOM for juice line",8.5,Dashboard works
```
`<component> comment` columns are optional; several comments in one cell = one per line
(Alt+Enter). `members` is a reference column, ignored. A non-empty `name` cell renames the project
(empty keeps it). Owner picked at upload.
Also editable in a form (grid of projects × components, comment list per cell; click a project to rename it).

---

## 7. Instructor-evaluation guard

### 7.1 Student flow
1. Guard enabled → scores locked; page shows checklist: Course / NR / AC / SR / peer review.
2. Student uploads 4 screenshots (resized in browser to ≤ 1600 px JPEG before upload).
3. Each slot shows: queued (**queue #12**) / checking / approved / under review / rejected (+ reason, re-upload).
4. Page refreshes status via polling `GET /api/me/eval-status` (every ~10 s while anything is queued).

### 7.2 Queue worker (fixes last year's crash)
- Upload only saves the file and creates a `queued` record → returns immediately.
- **N goroutine workers (default 2)** claim the oldest queued job atomically → `processing`.
  Concurrency is fixed regardless of traffic; a spike only makes the queue longer.
- Worker: downscale image (server side too) → `tesseract` with 60 s timeout → fuzzy-match keywords → result.
- Queue number = count of `queued` jobs created before mine.
- On startup: `processing` → `queued` (crash recovery).
- Sizing: 200 students × 4 images × ~3 s ≈ 40 min CPU; 2 workers → ~20 min worst case,
  capped by auto-approve timeout.

### 7.3 Lenient decision rules
| Situation | Result |
|---|---|
| OCR score ≥ threshold | `approved` |
| OCR score < threshold | `needs_review` (**never auto-reject**) |
| Queued longer than `auto_approve_minutes` | `approved` (decided_by = timeout) |
| OCR error / tesseract failure | `approved` (lenient) + logged |
| `ocr_mode = approve_all` | approved immediately, no OCR |
| `ocr_mode = manual` | `needs_review` immediately, no OCR |

Only instructors reject (with reason). Instructors can override any status.

The same image in several slots is **allowed**: each slot is judged only on its own keywords.
One screenshot of the evaluation page usually lists all three instructors; in the 2025 data
150 of 206 students uploaded the same file to more than one slot (a sha256 rule would have sent
~73% of the class to manual review). (Decided 2026-12-09.)

Keywords (implemented in `backend/ocr/match.go`, 2026-12-09). Score 0–100 = weighted mean of two
groups; a group's similarity is its best keyword; similarity < 0.7 counts as 0:
- course — code (weight 3): `255217` **exact** (the page also lists `255215`, 1 edit away) or
  fuzzy `Production Supporting Systems in Factories` (cropped screenshots lose the code column)
- NR — name (weight 3): `นิรันดร์`, `พิสุทธอานนท์`, `NIRAND`, `PISUTHA`
- AC — name (weight 3): `อนิรุท`, `ไชยจารุวณิช`, `ANIRUT`, `CHAIJARUWANICH`
- SR — name (weight 3): `ศักดิ์เกษม`, `ระมิงค์วงศ์`, `SAKGASEM`, `RAMINGWONG`
- all slots — status (weight 1): `ประเมินแล้ว` or `COMPLETE` (English UI)

Fuzzy = edit distance of the keyword against the best-matching substring, on runes, after removing
whitespace/zero-width characters, uppercasing and folding `ํา` → `ำ`.

**Lenient by decision (2026-12-09):** name/code alone scores 75 and is approved, even without the
status (OCR misses it often, esp. on the course slot). Making status count equally would send ~37
of 823 genuine 2025 images (4.5%) to review; accepted risk: a screenshot taken before evaluating
can be auto-approved.

Results on 2025 data (threshold 60): pass course 93.2%, NR 94.7%, AC 95.1%, SR 88.8%. Failures
are images without the name/code at all (evaluation form itself, cropped list, menu page), not
fuzzy misses: right outcome = manual review. Course images pass an instructor slot only 1.5–1.9%.
Tools (from `backend/`): `go run ./tools/ocrdump` (tesseract on all images →
`prototype/ocr_2025.json`, ~1 min) then `go run ./tools/ocrscore` (scores the JSON, ~1 s;
`-review <dir>` copies failed images + details for review).
**Open:** manual review of the failed images is still to do (TODO in §10, phase 4b).

Tune with last year's images in `prototype/data_2025/` (Course/NR/AC/SR, one per student, see `manifest.csv`).
Regenerate with `go run ./tools/prepdata` from `backend/` (last upload per student and slot from the
2025 backup in `prototype/_backup_production_2025/`, resized like the browser: ≤ 1600 px, JPEG q85).
All kept images scored ≥ 60 in 2025 (failed attempts were replaced), so the set measures
false negatives only.

### 7.4 Unlock computation
`scores_unlocked = evalOK && peerOK`, where
- `evalOK` = eval guard off, or latest submission in all 4 slots is `approved`;
- `peerOK` = peer guard off, or for **every open round** where the student is in a project of that
  round's owner with ≥ 1 teammate, the student has reviewed **all current teammates**.

Recomputed for one student on submission/review/membership changes; recomputed for everyone
(200 rows, cheap) when settings or rounds change.

Edge cases: no project / alone in project → nothing required for that round. Student moved to a new
project → old reviews kept (tied to old project); must review new teammates.

---

## 8. Peer review

- Goal: **every** student reviews their peers. So reviews are final and rounds are not closed:
  closing would release the guard and remove the incentive (decided 2026-12-07).
- Admin/instructor creates a round for their projects (inactive), activates it and leaves it
  active. Deactivating (with confirmation) hides it and releases the guard for it.
- Student sees, per active round: teammates list, for each pick 0–4 (descriptions shown) + optional
  comment; submits **all teammates not yet reviewed at once**, after a confirm step. Given reviews
  are shown read-only. If a teammate joins later, only the newcomer is open for review.
- Instructor **Reset** deletes one student's reviews in a round so they submit again (mis-taps,
  merged teams).
- Students never see scores received or whether others reviewed them.
- Instructors: per-project matrix (reviewer × reviewee), average received per student,
  list of students who haven't finished, Reset, CSV export (raw rows + per-student average) for TABEE.

Default level descriptions (editable per round):

| Level | TH | EN |
|---|---|---|
| 4 | มีส่วนร่วมโดดเด่น เป็นผู้นำ ช่วยเหลือเพื่อนอย่างสม่ำเสมอ | Outstanding: led the work and consistently helped others |
| 3 | มีส่วนร่วมดี ทำงานที่ได้รับมอบหมายครบและตรงเวลา | Good: completed assigned work fully and on time |
| 2 | มีส่วนร่วมพอใช้ ทำงานได้แต่ต้องมีการติดตาม | Fair: contributed but needed reminders |
| 1 | มีส่วนร่วมน้อย งานไม่ครบหรือล่าช้าบ่อยครั้ง | Limited: often incomplete or late |
| 0 | ไม่มีส่วนร่วม | No contribution |

---

## 9. Pages

**Student (Thai)**
- Login (email → code, or email + password) · Set password
- My scores (tabs per instructor; project sections) or lock checklist
- Evaluation evidence (4 slots, status, queue #)
- Peer review (per active round)

**Instructor (English)**
- Scores table: students × assessments (filter by instructor, section); project scores grid by project
- Upload own scores (CSV individual / CSV project / project score form)
- Projects & members (read; unassigned per instructor); rename own projects (name only)
- Evaluations: per-student status, filter `needs_review` / `rejected`, image + OCR text viewer,
  approve / reject (with reason) / override
- Peer reviews: rounds (activate/deactivate, levels), matrix, missing list, reset, export

**Admin** — everything above, plus
- Setup: student CSV, manual create student/project, reassign members, unassigned check
- Assessments & components (create, order, visibility)
- Settings: guards, OCR mode, threshold, timeout
- Instructor accounts

---

## 10. Build phases

**MVP = phases 1–3** (students log in, check their scores, do peer review). The evaluation guard
(phase 4) is second priority. All three instructors teach their third of the class at the same time,
so the MVP must work for NR, AC and SR from day one.

Migrations are added per phase (only the collections that phase needs), not all up front.

**Progress (2026-12-07):** **MVP (phases 1–3) is done** and about to go into production for
grading and announcing project scores. Phase 1 ✅ deployed · phase 2 ✅ committed, not yet
deployed · phase 3 ✅ built (incl. submit-once peer review, admin Settings page, collapsible
comments on `/me`, assessment-visibility fix); backend tested against a copy of the dev DB, UI
type-checked but not yet clicked through; latest changes not yet committed · phase 2 + 3 go to
the server together (see "Go-live checklist") · phase 4 not started.

Phase 4 does not change the existing schema: the `settings` fields for the eval guard and OCR
exist since phase 1; phase 4 adds the `eval_submissions` collection and `evalOK` in
`computeUnlockWith` (`backend/unlock.go`). Data entered from now on carries over.

1. **Foundation (DB, auth, roster, deploy)** ✅
   - Migrations: `users`, `projects`, `project_members`, `settings`.
   - Auth: OTP (10 min) + unknown-email error + set password, Gmail SMTP, OTP rate limit.
   - Frontend: routing, student (TH) / instructor (EN) layouts, login + set-password pages.
   - Roster: student/project CSV import with dry-run preview (first use of the shared
     preview → commit pattern), manual CRUD, membership moves, unassigned check per instructor.
   - **Deploy skeleton to the server**: pixi `linux-64`, frontend built into `pb_public`, supervisord,
     real Gmail SMTP from the server, `pb_data/` backup.
   - **Tesseract spike** (~1 h): run Thai OCR on `prototype/data_2025/` to check the
     keywords are readable. Informs phase 4b; no app code.
2. **Student scores** ✅
   - Migrations: `assessments`, `assessment_components`, `individual_scores`, `project_scores`.
   - Individual CSV (wide), project CSV (wide, per assessment) + form, instructor table, visibility.
   - `/api/me/scores` + student page.
   - `scores_unlocked` computation introduced here, checking guard flags only (both off by default → always unlocked).
3. **Peer review** ✅ — *end of MVP*
   - Migrations: `peer_rounds`, `peer_reviews`.
   - Rounds (per owner, activate/deactivate, editable levels), submit-once student form,
     instructor matrix, missing list, reset, CSV export. Admin Settings page for the guards.
   - `peerOK` added to the unlock computation (peer guard works without OCR, so it can be on in the MVP).
4. **Evaluation guard** (second priority)
   - **4a. Upload & manual review** — `eval_submissions` migration, 4 slots + browser resize, queue
     worker, queue #, polling, instructor approve/reject/override, `evalOK` in unlock.
     Usable on its own with `ocr_mode = manual` or `approve_all`.
   - **4b. OCR** — tesseract + weighted fuzzy keyword scoring tuned on sample images, `auto` mode,
     load test (200 students × 4 uploads).
     - **TODO before production (NR, started 2026-12-09):** review the 58 images that fail the
       current rules (§7.3): `go run ./tools/ocrscore -review ../prototype/ocr_review` from
       `backend/`, then look at `prototype/ocr_review/<slot>/` (image + `.txt` with the matches
       and the OCR text). For each one, decide: should pass (→ change keywords / `MinSim`, rerun,
       check the cross matrix) or rightly goes to manual review. Also check why SR fails twice as
       often (23 images): if screenshots are cropped before the SR row, fix the student
       upload instructions instead of the rules. Do not switch `ocr_mode` to `auto` in production
       before this is done.

### Go-live checklist (MVP, 2026-12-07)
Before deploying:
1. Commit everything, then `./deploy/build.sh` (the server must run what is in git).
2. Click through locally (impersonate a student, README "See the app as a student"):
   assessment visibility toggle, `/me` comments, `/me/peer` submit → read-only,
   `/staff/peer` activate + reset, `/staff/settings`.
3. On the server: back up `pb_data/` and keep the previous binary (phase 2 + 3 migrations run
   together on start; rollback = restore both). Never copy the dev `pb_data` (test data).
4. Deploy (README §3), then in the dashboard turn on **scheduled backups** (Settings → Backups).
5. Create AC and SR instructor accounts on the server (`instructor` command).
6. Dashboard `/_/` is public through NPM: strong superuser password + superuser MFA, or allow `/_/`
   only from our IP in NPM.

Things to keep in mind in production:
- **Visible = shown immediately**, including half-entered scores. Keep assessments hidden while
  grading, switch them on to announce (CSV-created assessments start hidden).
- Students see the individual-score **note**, the assessment **description**, and project
  **comments** (whole team). No private remarks there. A hidden component hides its comments.
- The peer guard locks **all** a student's scores (NR, AC and SR), not one instructor's tab.
  Agree with AC/SR and announce before turning it on.
- When phase 4's eval guard is turned on, students who can see scores now get locked again until
  their screenshots are approved: announce in advance.
- Gmail ≈ 500 mails/day: ask students to set a password on first login (banner on `/me`).
- Rate limits are per IP; a whole class on one campus NAT may hit `/api/` 300 req / 10 s. If
  students get "too many requests", raise it in the dashboard (Settings → Rate limits), no redeploy.
- Imports never delete; clearing a cell in the scores table deletes that score; remove comments in
  the project grid form.

### Phase 2 notes (built 2026-12-07)
- **Backend:** migration `1765300000_phase2_scores.go` (four collections + `users.scores_unlocked`);
  `scores.go` (integrity hooks + `GET /api/me/scores`); `score_import.go`
  (`POST /api/scores/import/individual`, `POST /api/scores/import/project`); `unlock.go`.
- **Rules:** read = any instructor; write = owner instructor or admin (also via the
  `assessment.owner` / `component.assessment.owner` relation in the rules). Hooks enforce: components
  only on project assessments, individual scores only on individual assessments and students,
  project owner = assessment owner, score relations immutable, owner/kind of an assessment
  locked once it has scores or components.
- **Decisions made during the build:**
  - Assessment names are **unique per owner** (CSV columns are matched by name). Component names
    unique per assessment.
  - An `individual_scores` record exists **only when there is a value**; clearing a cell deletes it
    (PocketBase number fields cannot be null). CSV import never deletes.
  - Project CSV: comments already stored are skipped (re-importing a file is harmless); two
    different non-empty values for the same cell in one file = error.
  - Unknown assessments/components in a CSV are created only when the uploader ticks
    "create missing". New assessments start **hidden**; new components start visible (the parent
    assessment hides them).
  - `scores_unlocked` is recomputed on startup, on every user save and on settings change.
    `/api/me/scores` computes the checklist live as well.
- **Staff pages:** Assessments (`/staff/assessments`: order, visibility, max, description,
  components); Scores (`/staff/scores`) with three views: **individual** (students × assessments,
  inline edit, CSV export), **project** (projects × components, value + comment list per cell),
  **all** (read-only wide table of every instructor's scores per student, horizontal scroll with
  pinned header/student column, CSV export); Upload scores (`/staff/upload`): step 1 "Prepare the
  sheet" shows the live sheet (no fixed template): individual = `student_id,name,section` + the
  owner's individual assessments, one row per student (section filter); project (wide, one
  assessment per sheet, picked above) = `project,name,members` + per component `<C>`,
  `<C> comment`, one row per project, comments joined one per line. Current values filled in by
  default (checkbox). **Copy table** copies TSV for Excel; **Download CSV** too. Reference
  columns are ignored on import: individual `name`, `section`, `project`; project
  `members` (so no assessment/component can be named that; a non-empty project `name` cell renames
  the project: same diff/commit as scores, a name-only sheet is allowed). The project import converts wide
  rows to per-cell rows server-side (`projectWideToLong`) and reuses the same checks; line
  numbers in the preview are the sheet's rows. Removing a comment from the sheet does not delete
  it (imports never delete): use the project grid form.
- **Student page** (`/me`): tabs per instructor, individual items, one section per own project,
  or the lock checklist. Project comments start collapsed (decided 2026-12-07, not hover: students
  use phones): a component with comments shows `💬 n` and opens on tap; each project has a
  "แสดงความคิดเห็นทั้งหมด" toggle.
- Student lists are sorted by student ID client-side (numeric-aware). Font: Noto Sans Thai via
  Tailwind `--font-sans`.
- **Admin Settings page:** built in phase 3 (see phase 3 notes); OCR settings come with phase 4.
- **Verified (2026-12-07):** wide project CSV round trip with a real sheet (`IT Project`, components
  P1–P4, one graded group, other groups empty): preview showed only the filled cells as new and
  offered to create the assessment + components; commit worked.
- **Dev gotcha:** `go run . serve` does not rebuild on Go changes (Vite does for the frontend).
  After any change in `backend/`, restart the backend, otherwise the UI talks to old routes (this
  is what caused the "missing assessment / missing component" errors during testing).
- **Deploy checklist for phase 2:** `./deploy/build.sh`, copy binary + `pb_public` (README §3);
  the new migration runs on start; no new env settings.

### Phase 3 notes (built 2026-12-07)
- **Backend:** migration `1765400000_phase3_peer.go` (`peer_rounds`, `peer_reviews`); `peer.go`
  (hooks, `GET /api/me/peer`, `POST /api/me/peer/{round}`, instructor reset
  `DELETE /api/peer/rounds/{round}/reviews/{student}`, `peerIndex` used by the unlock check);
  `unlock.go` now checks `peerOK` and has `recomputeUnlocked(app, ids)`.
- **Rules:** rounds: read any instructor, write owner instructor or admin. Reviews: read any
  instructor; no collection writes (superuser only); students write via the custom route, which
  checks round active + reviewee is a current teammate not reviewed yet + score integer 0–4.
- **Decisions made during the build:**
  - **Submit once, no closed state (decided 2026-12-07).** Goal: every student reviews their
    peers. Closing a round would release the guard and remove the incentive, so reviews are
    **final** instead, and a round is only **active** or **inactive** (`is_open`, shown as
    Activate/Deactivate). Leave rounds active; late students still must review to see scores.
    Rounds are created inactive (so a round being prepared locks nobody). Deactivating asks first
    (it releases the guard for that round). Deleting a round deletes its reviews (confirm dialog).
    A round's owner cannot change once it has reviews.
  - Students submit **all** teammates not yet reviewed **in one go**, after a confirm step; the
    API refuses partial sets and any teammate already reviewed. Given reviews show read-only.
  - **Team changes:** only the empty slot opens. A newcomer to team Y reviews all of Y; Y's
    existing members review only the newcomer (earlier reviews stay final); the team the student
    left owes nothing more. Earlier reviews stay in the data with their old project.
  - **Reset** (owner instructor or admin) deletes all reviews one student gave in a round so they
    submit again: for mis-taps or big team changes (e.g. merged teams). No late marking.
  - `levels` is stored as `[{score, th, en}]`; the hook always fills in all five levels, empty text
    falls back to the default.
  - "Reviewed" = a review exists for (round, reviewer, reviewee), whatever its project snapshot.
    If two students move to a new project together, the old review still counts.
  - Recompute triggers: review saved/deleted → reviewer; membership created/moved/deleted → every
    member of the old and new project; round created/updated/deleted → all students.
  - Instructor page builds the matrix and CSVs client-side from `peer_reviews` + roster. Matrix rows
    and columns are **current** members; "average received" uses every review received in the round.
    Exports: `<owner>_peer_reviews.csv` (raw rows) and `<owner>_peer_averages.csv`
    (`student_id,name,section,project,reviews_received,average_received,teammates,reviewed_teammates`).
- **Verified (API, copy of dev DB):** guard on + active round locks the team; self-review, score 5,
  score 2.5, non-teammate rejected (400); students cannot write `peer_reviews` (403) and get an empty
  list when reading it; a new member joining re-locks the team, leaving unlocks. After the
  submit-once change: partial set → 400, full set unlocks, editing a given review → 400, a
  newcomer joining → re-locked and only the newcomer accepted, student calling reset → 403,
  instructor reset deletes the reviews and re-locks, submitting to an inactive round → 404.
- **Settings page** (`/staff/settings`, admin only, added 2026-12-07): toggles for the peer and
  evaluation guards (confirm before turning on), "students locked now" count, list of active rounds.
  The eval guard toggle warns that phase 4 is not built (turning it on locks everyone). OCR
  settings come with phase 4.
- **Deploy checklist for phase 3:** same as phase 2 (build, copy binary + `pb_public`); the new
  migration runs on start; no new env settings.

### Course scores notes (built 2026-12-08)
- **Why:** the overall score combines all instructors, so it does not belong in NR's, AC's or SR's
  tab. Decided with NR: admin only, individual only, no separate release/lock, first tab on `/me`.
- **Backend:** migration `1765600000_course_owner.go` adds `COURSE` to `assessments.owner` only
  (projects, memberships and peer rounds keep NR/AC/SR). The existing write rule
  (`owner = @request.auth.instructor_code || is_admin`) already makes course items admin-only,
  since no instructor has the code `COURSE`. `roster.go`: `courseOwner`, `scoreOwners` (course
  first). Hook in `scores.go` rejects non-individual course assessments; `canWriteOwner` accepts
  `COURSE` (admins only); the project CSV import rejects owner `COURSE`. `/api/me/scores` returns
  the course group first (`instructorName` empty).
- **Frontend:** `SCORE_OWNERS` / `ScoreOwner` / `ownerLabel` in `lib/pb.ts` (`OWNERS` stays the
  three instructors). A **Course** tab on Assessments (kind fixed to individual), Scores →
  individual, Upload → individual CSV (admin), and All scores (course columns first, no project
  column). Projects, Students, Peer and the project views stay NR/AC/SR. Student tab label
  "ภาพรวมรายวิชา".
- **Verified (2026-12-08)** on a copy of the dev DB: migration applied; course project assessment
  → 400; course individual created + CSV import committed; project import with `COURSE` → 400;
  non-admin AC instructor create/import course → refused, read allowed; student `/api/me/scores`
  lists the course group first.
- **Deploy:** same as phase 2/3 (build, copy binary + `pb_public`); the migration runs on start.

### Tesseract spike results (2026-12-07, tesseract 5.5.5, `-l tha+eng`, 44 sample images, Windows)
- Speed: ~0.7 s per image on average (max 2 s), about 4× faster than the 3 s estimate in §7.2.
- `ประเมินแล้ว` found exactly in 36/44 images. `พิสุทธอานนท์` was read reliably.
- `นิรันดร์` was **never** read exactly: OCR gives `นิรันตร์` / `นิธันตร์`. Thai first names need fuzzy matching.
- The screenshots also show the **English name** (`NIRAND PISUTHA-ARNOND`), which OCR reads well.
  → Add English-name keywords (e.g. `NIRAND`, `PISUTHA`, and the AC/SR equivalents).
- The samples are for course **255441**, so `255217` cannot be tuned on them. Get new 255217 screenshots.
- Windows tesseract fails silently on Thai file names. The worker must pass an ASCII temp path
  (PocketBase storage names are ASCII anyway).
- **Linux server (2026-12-07):** pixi env from `pixi.toml` + `pixi.lock` only (no checkout), tesseract 5.5.5,
  `tha` included. One course-slot sample took ~0.57 s wall time (including `pixi run` startup); output
  matched Windows (`255441`, `ประเมินแล้ว` exact). stderr prints "Estimating resolution as …" (no DPI in
  the image): harmless; ignore stderr or pass `--dpi 300`.

## 11. Assumptions to confirm during build
- Setup (students, projects, memberships) is admin-only; instructors read only, except renaming their
  own projects (`projects.updateRule`: admin, or owner instructor sending no `code`/`owner`/`section`).
- Re-uploading after approval is not allowed.
- Rejected students see the instructor's reason and can re-upload.
