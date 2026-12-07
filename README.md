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

Is the backend running? (PowerShell)

```powershell
Get-NetTCPConnection -State Listen -LocalPort 8090 -ErrorAction SilentlyContinue  # listener + OwningProcess id
Invoke-RestMethod http://127.0.0.1:8090/api/health                                 # "Health check passed"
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

## Deploy

```bash
./deploy/build.sh        # → dist/: linux binary, pb_public/, run.sh, supervisord.conf, env.example
```

On the server (first time):

1. Copy `dist/*` to e.g. `~/cms-prodsup/`, then `cp env.example .env`, fill it in, and `chmod 600 .env`.
2. `./cms-prodsup superuser upsert ...` and `./cms-prodsup instructor <email> NR --admin --password -`
   (type the password and press Enter, so it stays out of the shell history).
3. Install `supervisord.conf` (edit the paths and user first) and run `supervisorctl update`.
4. If nginx (or another proxy) sits in front, set **Settings → Application → Trusted proxy** to
   `X-Forwarded-For` in the dashboard. Otherwise every request looks like it comes from 127.0.0.1,
   and the per-IP rate limits apply to everyone at once.
5. Back up `pb_data/` (the dashboard can schedule backups).

Updates: build, copy the new `cms-prodsup` and `pb_public/`, then `supervisorctl restart cms-prodsup`.
Migrations run automatically on start.

Tesseract (needed from phase 4): run `pixi install` in a checkout on the server. The
`linux-64` environment includes `tha.traineddata`.
