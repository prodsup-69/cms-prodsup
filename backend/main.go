package main

import (
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/joho/godotenv"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/migratecmd"
	"github.com/spf13/cast"

	_ "cms_prodsup_backend/migrations"
)

func main() {
	// Dev convenience: load ./.env (see .env.example) if present. Variables
	// already set in the environment win, so deploy/run.sh and the shell
	// still take precedence.
	if err := godotenv.Load(); err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Fatalf("loading .env: %v", err)
	}

	app := pocketbase.New()

	// Schema lives in Go migrations (./migrations); don't auto-generate
	// migration files from dashboard edits.
	migratecmd.MustRegister(app, app.RootCmd, migratecmd.Config{Automigrate: false})

	registerAuth(app)
	registerRosterHooks(app)
	registerScoreHooks(app)
	registerUnlockHooks(app)
	registerPeerHooks(app)
	app.RootCmd.AddCommand(newInstructorCommand(app))

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		if err := applyEnvSettings(se.App); err != nil {
			return err
		}

		registerAuthRoutes(se)
		registerRosterRoutes(se)
		registerScoreRoutes(se)
		registerPeerRoutes(se)

		// settings may have changed while the server was down (dashboard, migrations)
		if err := recomputeAllUnlocked(se.App); err != nil {
			se.App.Logger().Error("recompute scores_unlocked", "error", err)
		}

		// built frontend next to pb_data (SPA: unknown paths fall back to index.html)
		publicDir := filepath.Join(filepath.Dir(se.App.DataDir()), "pb_public")
		se.Router.GET("/{path...}", apis.Static(os.DirFS(publicDir), true))
		return se.Next()
	})

	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}

// applyEnvSettings sets SMTP and app URL from environment variables when
// present, so the server config lives next to supervisord and not only in
// the database.
//
//	APP_URL=https://prodsup.example.com
//	SMTP_HOST=smtp.gmail.com SMTP_PORT=587
//	SMTP_USER=you@gmail.com SMTP_PASS=<gmail app password>
//	SMTP_SENDER_NAME="ProdSup 255217" SMTP_SENDER_ADDRESS=you@gmail.com
func applyEnvSettings(app core.App) error {
	s := app.Settings()
	changed := false

	if v := os.Getenv("APP_URL"); v != "" {
		s.Meta.AppURL = strings.TrimRight(v, "/")
		changed = true
	}
	if host := os.Getenv("SMTP_HOST"); host != "" {
		s.SMTP.Enabled = true
		s.SMTP.Host = host
		s.SMTP.Port = cast.ToInt(envOr("SMTP_PORT", "587"))
		s.SMTP.Username = os.Getenv("SMTP_USER")
		s.SMTP.Password = os.Getenv("SMTP_PASS")
		s.SMTP.TLS = s.SMTP.Port == 465
		s.SMTP.AuthMethod = "PLAIN"
		s.Meta.SenderName = envOr("SMTP_SENDER_NAME", "ProdSup 255217")
		s.Meta.SenderAddress = envOr("SMTP_SENDER_ADDRESS", s.SMTP.Username)
		changed = true
	}
	if !changed {
		return nil
	}
	return app.Save(s)
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
