package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// In production the app sits behind Nginx Proxy Manager (reached over
// WireGuard), so the TCP peer is always the proxy. Read the real client IP
// from X-Forwarded-For, otherwise every student shares one per-IP rate limit.
//
// Use the rightmost IP (the one the proxy appended): the leftmost entries can
// be set by the client. This is only safe because HTTP_ADDR binds to the
// WireGuard IP, so every request goes through the proxy.
func init() {
	m.Register(func(app core.App) error {
		s := app.Settings()
		s.TrustedProxy.Headers = []string{"X-Forwarded-For"}
		s.TrustedProxy.UseLeftmostIP = false
		return app.Save(s)
	}, func(app core.App) error {
		s := app.Settings()
		s.TrustedProxy.Headers = nil
		s.TrustedProxy.UseLeftmostIP = false
		return app.Save(s)
	})
}
