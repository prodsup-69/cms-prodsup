# Backend

PocketBase v0.40 used as a Go framework. See the root README for how to run it.

- `main.go`: app setup, SMTP/APP_URL from env, static frontend from `../pb_public` relative to `pb_data`
- `migrations/`: schema (Go migrations, applied on `serve`)
- `auth.go`: OTP hooks (unknown-email error, per-user limit), user normalization, `POST /api/me/password`
- `roster.go`: project/membership hooks, `POST /api/admin/roster/import`
- `cmd_instructor.go`: `instructor <email> <NR|AC|SR> [--name] [--admin] [--password <pw>|-]` CLI (create/update an instructor; `--password -` reads it from stdin)
