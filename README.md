# CMS ProdSup 255217

Mini CMS for course 255217: students log in with their registered email (normally @cmu.ac.th,
but any domain is accepted) to see scores and do peer review. Plan: [`_note/plan.md`](_note/plan.md).

- `backend/` — PocketBase v0.40 as a Go app (schema in `backend/migrations/`, hooks and routes in Go)
- `frontend/` — React + Vite + TanStack Query + Tailwind/daisyUI; built into `backend/pb_public`
- `deploy/` — release build script, run script, supervisord config

## Develop

```bash
# backend → http://127.0.0.1:8090 (dashboard: /_/)
cd backend
go run . serve
go run . superuser upsert you@example.com <password>           # dashboard login
go run . instructor nr@cmu.ac.th NR --name "..." --admin --password "<password>"  # app login (admin)
go run . instructor ac@cmu.ac.th AC --name "..." --password "<password>"

# frontend → http://localhost:5173 (proxies /api to :8090)
cd frontend
pnpm install
pnpm dev
```

Without SMTP, PocketBase cannot email login codes. For local testing, `cp .env.example .env`
in `backend/` and fill in the `SMTP_*` values (loaded on startup). Or log in as an instructor
with the password given to the `instructor` command, or use the dashboard's impersonate option.

### See the app as a student (impersonate)

Needs a dashboard (superuser) login. Works locally and on the server.

1. Dashboard (`/_/`) → **Collections → users** → open the student → **⋯** menu → **Impersonate**,
   pick a duration (e.g. 1 h), copy the token.
2. Open a **private/incognito window**. The login is kept in the browser's localStorage, so a
   normal tab would replace your own instructor login.
3. Open the app there (`http://localhost:5173` locally, or the server URL), press F12 →
   **Console**, and paste, replacing `PASTE_TOKEN_HERE` with the copied token:

   ```js
   const t = "PASTE_TOKEN_HERE";
   const r = await (
     await fetch("/api/collections/users/auth-refresh", {
       method: "POST",
       headers: { Authorization: t },
     })
   ).json();
   localStorage.setItem(
     "pocketbase_auth",
     JSON.stringify({ token: r.token, record: r.record }),
   );
   location.href = "/me";
   ```

You now see exactly what the student sees (`/me` scores or lock checklist, `/me/peer`). The token
is not renewed: the session ends when it expires or when you close the private window.

**Everything you do is real.** Saving the peer review form writes reviews as that student (and may
unlock their scores). Use a test student, or delete those reviews in the dashboard afterwards.

Is the backend running? (PowerShell)

```powershell
Get-NetTCPConnection -State Listen -LocalPort 8090 -ErrorAction SilentlyContinue  # listener + OwningProcess id
Invoke-RestMethod http://127.0.0.1:8090/api/health                                 # "API is healthy."
Stop-Process -Id <OwningProcess>                                                   # stop it (or Ctrl+C in its terminal)
```

`go run` builds into a temp folder, so the process has a random-looking path. Find it by port, not by name.

## Phase 1 features

- **Login:** a 6-digit code by email (valid 10 min), or email + password once the user sets one
  (`POST /api/me/password`). An unknown email gets an explicit Thai error. Each user can
  request a code at most once per 45 s and 6 times per hour.
- **Roles:** `student` / `instructor` (`instructor_code` NR/AC/SR), plus `is_admin`. Students only
  see their own user record. Instructors can read the roster. Only admins can change it.
- **Roster (admin):** CSV import with a dry-run preview, then commit
  (`POST /api/admin/roster/import`). Also manual student/project CRUD, project assignment and
  moves, and a list of students without a project per instructor.

## Phase 2 features

- **Assessments** (`/staff/assessments`): per instructor, `individual` or `project` kind, order,
  max (display only), description, and a **visible** toggle. Project assessments have components
  (each with its own visibility; a hidden component also hides its comments). Nothing is calculated.
- **Permissions:** every instructor reads all scores; each writes only their own (`owner`); admins
  write any. Enforced by collection rules, plus hooks that keep data consistent (kind checks,
  project owner = assessment owner, no moving scores between records).
- **Scores** (`/staff/scores`): individual table (students × assessments, inline edit, empty =
  delete, CSV export) and project grid (projects × components, value + comment list per cell).
- **CSV upload** (`/staff/upload`): individual (wide, `student_id,Quiz 1,...`) via
  `POST /api/scores/import/individual`, and project (wide, one assessment per sheet picked on the
  page: `project,ERPNext,ERPNext comment,NodeRED,...`, several comments = one per line in the cell)
  via `POST /api/scores/import/project`. Dry-run preview, then commit in one transaction. Empty cells
  change nothing; comments already stored are not added twice. Unknown assessments/components are
  created on request, **hidden**. Instead of a fixed template, the page shows the sheet built from
  live data (real assessment names, all students / projects × components, current values filled
  in) with **Copy table** (paste into Excel) and **Download CSV**. The individual import ignores the
  reference columns `name`, `section`, `project`; the project import ignores `name`, `members`.
- **Students** (`/me`): `GET /api/me/scores` returns only their own visible scores and their own
  projects, one tab per instructor, or the lock checklist when `scores_unlocked` is false.
  `users.scores_unlocked` is server-computed (`backend/unlock.go`). In phase 2 it checks only the
  guard flags (both off by default, so everyone is unlocked). It is recomputed on startup, on
  user save and when `settings` change.

## Phase 3 features (peer review)

- **Rounds** (`/staff/peer`): per instructor (`peer_rounds.owner`), created **inactive**, then
  **activated** (`is_open`). Several rounds can be active at once. Leave a round active: there is
  no "closed" state, because reviews cannot be edited anyway, and an active round keeps the peer
  guard in force for students who have not reviewed. Deactivating (asks first) hides the round and
  releases the guard for it. Level descriptions (0–4, TH + EN) are editable per round; empty text
  falls back to the default. Instructors manage their own rounds, admins any.
- **Students** (`/me/peer`): `GET /api/me/peer` lists active rounds where the student has a project
  of that instructor, with current teammates and the student's own reviews.
  `POST /api/me/peer/{round}` submits 0–4 + optional comment for **every teammate not reviewed yet,
  in one go** (confirm step). **Reviews are final:** no edits. If a teammate joins later, only the
  newcomer is open for review. Students never see reviews they received; they cannot read
  `peer_reviews` (only instructors can, nobody writes it through the collection API).
- **Instructor view:** per-round stats, "not finished" list, per-project matrix (reviewer ×
  reviewee, `*` = has comment, average received), **Reset** per student (owner instructor or admin:
  `DELETE /api/peer/rounds/{round}/reviews/{student}` deletes all that student's reviews in the
  round so they submit again), and CSV export: raw reviews and per-student averages.
- **Unlock:** with `peer_guard_enabled`, `peerOK` = for every active round, the student has reviewed
  all current teammates (no project / alone = nothing required). Recomputed when a review is
  saved, when membership changes (the whole team), and for everyone when a round changes.
- **Settings** (`/staff/settings`, admin only): turn the peer guard and the evaluation guard on/off
  (asks before turning one on) and see how many students are locked right now. Leave the
  evaluation guard off until phase 4: with nothing to submit, it locks every student.

## Deploy

There is no nginx on the app server: the binary serves both the API and the built frontend
(`pb_public/`, with SPA fallback to `index.html`). HTTPS is terminated by Nginx Proxy Manager on
the public-facing server, which reaches this server over WireGuard:

```
browser ──HTTPS──▶ Nginx Proxy Manager (public server) ──HTTP over WireGuard──▶ cms-prodsup (HTTP_ADDR)
```

The commands below run in **Git Bash** on the dev machine unless marked "on the server". Set the
SSH target once per terminal:

```bash
SERVER=nnnpooh@<server-wireguard-ip>    # or a Host alias from ~/.ssh/config
```

### 1. Build (dev machine)

```bash
./deploy/build.sh        # → dist/: linux binary, pb_public/, run.sh, supervisord.conf, env.example
```

`build.sh` cross-compiles a Linux binary (`GOOS=linux GOARCH=amd64 CGO_ENABLED=0`) and builds the
frontend into `pb_public/`. Nothing is built on the server, and `dist/` is not committed.

### 2. First-time setup

Copy everything (Git Bash has `scp`, `ssh` and `tar`, but no `rsync`):

```bash
ssh $SERVER 'mkdir -p ~/cms-prodsup ~/logs'
scp dist/cms-prodsup dist/run.sh dist/env.example dist/supervisord.conf $SERVER:~/cms-prodsup/
tar -C dist -czf - pb_public | ssh $SERVER 'cd ~/cms-prodsup && tar xzf -'
```

On the server:

```bash
cd ~/cms-prodsup

# Files copied from Windows have no execute bit ("Permission denied" from supervisor)
chmod +x cms-prodsup run.sh

# Settings: fill in HTTP_ADDR, APP_URL and SMTP_* (see below)
cp env.example .env
nano .env
chmod 600 .env                      # holds the Gmail app password

# Strip Windows line endings (\r). Not needed if the files came from this repo with
# .gitattributes in place, but harmless. Symptoms if missed:
#   /usr/bin/env: 'bash\r': No such file or directory
#   or values in .env silently ending in \r (bad listen address, SMTP login fails)
sed -i 's/\r$//' run.sh .env supervisord.conf
```

- `HTTP_ADDR`: this server's WireGuard IP and a port, e.g. `10.8.0.2:8090`. Not `127.0.0.1`,
  because the proxy could not reach it, and not `0.0.0.0`, because the app would also listen on
  the server's other networks.
- `APP_URL`: the public HTTPS URL (used in emailed links).

Install the supervisor program (check the user name and paths in `supervisord.conf` first). It
starts the server, which applies the migrations:

```bash
sudo cp supervisord.conf /etc/supervisor/conf.d/cms-prodsup.conf
sudo supervisorctl reread && sudo supervisorctl update
sudo supervisorctl status cms-prodsup          # → RUNNING
curl http://<HTTP_ADDR>/api/health             # → "API is healthy."
tail -n 50 ~/logs/cms-prodsup.err.log          # if it is not RUNNING
```

Create the accounts (after the server has started once, so the migrations have added the
instructor fields):

```bash
./cms-prodsup superuser upsert you@example.com '<password>'      # dashboard login (/_/)
./cms-prodsup instructor nr@cmu.ac.th NR --name "..." --admin --password -
```

`--password -` reads the password from stdin: type it and press Enter, so it stays out of the
shell history.

In Nginx Proxy Manager (public server), add a Proxy Host: your domain → scheme `http`, forward
host = the WireGuard IP, forward port = the port from `HTTP_ADDR`. On the SSL tab, request a
certificate and turn on Force SSL. Then open `https://<domain>/` and `https://<domain>/_/`.

Client IPs: nothing to do. A migration (`backend/migrations/1765200000_trusted_proxy.go`) sets
**Trusted proxy** to `X-Forwarded-For` (rightmost IP), so PocketBase sees each student's real IP
instead of the proxy's WireGuard IP and the per-IP rate limits apply per student. This is only
safe while `HTTP_ADDR` is reachable through the proxy alone.

Back up `pb_data/` regularly (see [5. Backups](#5-backups)).

### 3. Updates

Take a backup first (see [5. Backups](#5-backups)): migrations run on restart and cannot be undone.

```bash
SERVER=nnnpooh@stuff-pm1.lan
./deploy/build.sh
scp dist/cms-prodsup $SERVER:~/cms-prodsup/cms-prodsup.new
scp dist/run.sh $SERVER:~/cms-prodsup/
tar -C dist -czf - pb_public | ssh $SERVER 'cd ~/cms-prodsup && rm -rf pb_public && tar xzf -'
ssh -t $SERVER 'cd ~/cms-prodsup && mv -f cms-prodsup.new cms-prodsup && chmod +x cms-prodsup run.sh && sed -i "s/\r$//" run.sh && sudo supervisorctl restart cms-prodsup'
```

- The binary is uploaded as `cms-prodsup.new` and renamed over the old one, because Linux will not
  let a running executable be overwritten in place (`scp` reports `dest open ... Failure`, the
  underlying error is "Text file busy"). The rename is safe: the running process keeps the old
  file until the restart.

- The `tar | ssh` line sends `pb_public/` as one compressed stream and replaces the old folder,
  so stale hashed assets do not pile up. The site has no frontend for about a second meanwhile.
- `chmod +x` is needed every time: the new binary overwrites the old one without the execute bit.
- `ssh -t` gives `sudo` a terminal to ask for the password.
- `.env` and `pb_data/` are never touched. Migrations run automatically on start.

### 4. Tesseract (needed from phase 4)

No git checkout is needed on the server: pixi only needs `pixi.toml` and `pixi.lock`.

```bash
ssh $SERVER 'mkdir -p ~/cms-prodsup/ocr'
scp pixi.toml pixi.lock $SERVER:~/cms-prodsup/ocr/
```

On the server:

```bash
curl -fsSL https://pixi.sh/install.sh | bash     # once, if pixi is not installed
cd ~/cms-prodsup/ocr
pixi install --frozen                            # exactly the locked versions (tesseract 5.5.5)
pixi run tesseract --version
pixi run tesseract --list-langs                  # must list "tha" (included in the linux-64 env)
```

The binary is `~/cms-prodsup/ocr/.pixi/envs/default/bin/tesseract`. Call it by that absolute
path (not `pixi run`), so the app does not depend on `PATH` under supervisord. After changing
`pixi.toml` or `pixi.lock`, copy both again and rerun `pixi install --frozen`.

### 5. Backups

All state is in `~/cms-prodsup/pb_data/`: `data.db` (the database), `auxiliary.db` (logs) and
`storage/` (uploaded files). Everything else can be rebuilt from the repo, except `.env`: keep a
copy of it somewhere safe as well.

Stop the app, archive `pb_data/`, start it again (a few seconds of downtime). Stopping first
matters: SQLite keeps recent writes in `data.db-wal`, so copying the files of a running server
can give an inconsistent database.

On the server:

```bash
mkdir -p ~/backups
sudo supervisorctl stop cms-prodsup
tar czf ~/backups/pb_data_$(date +%F_%H%M).tgz -C ~/cms-prodsup pb_data
sudo supervisorctl start cms-prodsup
sudo supervisorctl status cms-prodsup          # → RUNNING
```

Or in one line from the dev machine:

```bash
ssh -t $SERVER 'mkdir -p ~/backups && sudo supervisorctl stop cms-prodsup && tar czf ~/backups/pb_data_$(date +%F_%H%M).tgz -C ~/cms-prodsup pb_data; sudo supervisorctl start cms-prodsup'
```

(The `;` before `start` restarts the app even if `tar` fails.)

A backup on the same disk does not survive a disk failure, so also copy it off the server.
From the dev machine:

```bash
mkdir -p ~/prodsup-backups
scp "$SERVER:~/backups/pb_data_*.tgz" ~/prodsup-backups/
```

Keep these outside the repo: they contain student data and must never be committed.

Old archives are not deleted automatically: remove them now and then with
`ls -t ~/backups/pb_data_*.tgz | tail -n +8 | xargs -r rm` (keeps the newest 7).

**Restore** (on the server):

```bash
sudo supervisorctl stop cms-prodsup
cd ~/cms-prodsup
mv pb_data pb_data.broken_$(date +%F_%H%M)     # keep the current one until the restore is checked
tar xzf ~/backups/pb_data_<timestamp>.tgz      # recreates pb_data/
sudo supervisorctl start cms-prodsup
```

Run the same or a newer binary than the one that made the backup. A newer one migrates the old
schema on start, but an older binary cannot read a newer schema.
