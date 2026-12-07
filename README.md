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

There is no nginx on the app server: the binary serves both the API and the built frontend
(`pb_public/`, with SPA fallback to `index.html`). HTTPS is terminated by Nginx Proxy Manager on
the public-facing server, which reaches this server over WireGuard:

```
browser ──HTTPS──▶ Nginx Proxy Manager (public server) ──HTTP over WireGuard──▶ cms-prodsup (HTTP_ADDR)
```

On the server (first time):

1. Copy `dist/*` to e.g. `~/cms-prodsup/`, then `cp env.example .env`, fill it in, and `chmod 600 .env`.
   - `HTTP_ADDR`: this server's WireGuard IP and a port, e.g. `10.8.0.2:8090`. Not `127.0.0.1`,
     because the proxy could not reach it, and not `0.0.0.0`, because the app would also listen on
     the server's other networks.
   - `APP_URL`: the public HTTPS URL (used in emailed links).
2. `./cms-prodsup superuser upsert ...` and `./cms-prodsup instructor <email> NR --admin --password -`
   (type the password and press Enter, so it stays out of the shell history).
3. Install `supervisord.conf` (edit the paths and user first) and run `supervisorctl update`.
4. In Nginx Proxy Manager, add a Proxy Host: your domain → scheme `http`, forward host = the
   WireGuard IP, forward port = the port from `HTTP_ADDR`. On the SSL tab, request a certificate
   and turn on Force SSL.
5. Nothing to do for the client IP: a migration (`backend/migrations/1765200000_trusted_proxy.go`)
   sets **Trusted proxy** to `X-Forwarded-For` (rightmost IP), so PocketBase sees each student's
   real IP instead of the proxy's WireGuard IP and the per-IP rate limits apply per student. This
   is only safe while `HTTP_ADDR` is reachable through the proxy alone.
6. Back up `pb_data/` (the dashboard can schedule backups).

Updates: build, copy the new `cms-prodsup` and `pb_public/`, then `supervisorctl restart cms-prodsup`.
Migrations run automatically on start.

Tesseract (needed from phase 4): run `pixi install` in a checkout on the server. The
`linux-64` environment includes `tha.traineddata`.
