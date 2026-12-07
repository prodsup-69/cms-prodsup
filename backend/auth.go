package main

import (
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/spf13/cast"
)

const (
	msgUnknownEmail     = "อีเมลนี้ไม่อยู่ในระบบ กรุณาใช้อีเมลที่ลงทะเบียนไว้"
	msgOTPTooSoon       = "เพิ่งส่งรหัสไปแล้ว กรุณารอสักครู่แล้วลองใหม่ (ตรวจสอบกล่อง Spam ด้วย)"
	msgOTPTooMany       = "ขอรหัสบ่อยเกินไป กรุณารอ 1 ชั่วโมงแล้วลองใหม่ หรือติดต่ออาจารย์"
	msgPasswordTooShort = "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร"
	msgPasswordTooLong  = "รหัสผ่านยาวเกินไป (ไม่เกิน 71 ตัวอักษร)"
	msgPasswordMismatch = "รหัสผ่านทั้งสองช่องไม่ตรงกัน"
)

// otpLimiter limits OTP emails per user, protecting the Gmail daily quota.
// In-memory is enough: one process, and a restart only resets the counters.
type otpLimiter struct {
	mu          sync.Mutex
	sent        map[string][]time.Time
	minInterval time.Duration
	perHour     int
}

func newOTPLimiter() *otpLimiter {
	return &otpLimiter{sent: map[string][]time.Time{}, minInterval: 45 * time.Second, perHour: 6}
}

// check returns "" when allowed (and records the send), otherwise a message.
func (l *otpLimiter) check(key string) string {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	recent := l.sent[key][:0]
	for _, t := range l.sent[key] {
		if now.Sub(t) < time.Hour {
			recent = append(recent, t)
		}
	}
	if n := len(recent); n > 0 && now.Sub(recent[n-1]) < l.minInterval {
		l.sent[key] = recent
		return msgOTPTooSoon
	}
	if len(recent) >= l.perHour {
		l.sent[key] = recent
		return msgOTPTooMany
	}
	l.sent[key] = append(recent, now)
	return ""
}

func normalizeEmail(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

func registerAuth(app core.App) {
	limiter := newOTPLimiter()

	// Unknown email → explicit error (PocketBase hides this by default; we want
	// students to know they typed the wrong address). Also per-user rate limit.
	app.OnRecordRequestOTPRequest("users").BindFunc(func(e *core.RecordCreateOTPRequestEvent) error {
		if e.Record == nil {
			// stored emails are lowercase; retry with the normalized input
			if info, err := e.RequestInfo(); err == nil {
				email := normalizeEmail(cast.ToString(info.Body["email"]))
				if rec, err := e.App.FindAuthRecordByEmail("users", email); err == nil {
					e.Record = rec
				}
			}
		}
		if e.Record == nil {
			return apis.NewBadRequestError(msgUnknownEmail, nil)
		}
		if msg := limiter.check(e.Record.Id); msg != "" {
			return apis.NewTooManyRequestsError(msg, nil)
		}
		return e.Next()
	})

	// Keep emails lowercase (the unique index is case-sensitive) and validate role fields.
	normalizeUser := func(e *core.RecordEvent) error {
		r := e.Record
		r.SetEmail(normalizeEmail(r.Email()))
		r.Set("student_id", strings.TrimSpace(r.GetString("student_id")))
		r.Set("section", strings.TrimSpace(r.GetString("section")))
		// the list/view rules already limit who sees users: students only
		// see themselves, instructors see everyone
		r.SetEmailVisibility(true)

		switch r.GetString("role") {
		case "student":
			if r.GetString("student_id") == "" {
				return apis.NewBadRequestError("Students need a student_id.", nil)
			}
			r.Set("instructor_code", "")
			r.Set("is_admin", false)
		case "instructor":
			if r.GetString("instructor_code") == "" {
				return apis.NewBadRequestError("Instructors need an instructor_code.", nil)
			}
			r.Set("student_id", "")
		}
		return e.Next()
	}
	app.OnRecordCreate("users").BindFunc(normalizeUser)
	app.OnRecordUpdate("users").BindFunc(normalizeUser)
}

func registerAuthRoutes(se *core.ServeEvent) {
	// Set (or reset) own password without the old one. Students first log in
	// by emailed code, then may set a password to skip email next time.
	se.Router.POST("/api/me/password", func(e *core.RequestEvent) error {
		var body struct {
			Password        string `json:"password"`
			PasswordConfirm string `json:"passwordConfirm"`
		}
		if err := e.BindBody(&body); err != nil {
			return e.BadRequestError("Invalid body.", err)
		}
		switch {
		case len(body.Password) < 8:
			return e.BadRequestError(msgPasswordTooShort, nil)
		case len(body.Password) > 71:
			return e.BadRequestError(msgPasswordTooLong, nil)
		case body.Password != body.PasswordConfirm:
			return e.BadRequestError(msgPasswordMismatch, nil)
		}

		rec, err := e.App.FindRecordById("users", e.Auth.Id)
		if err != nil {
			return e.NotFoundError("", err)
		}
		rec.SetPassword(body.Password)
		rec.Set("password_set", true)
		if err := e.App.Save(rec); err != nil {
			return e.BadRequestError("Could not save password.", err)
		}
		// the token key changed with the password, so hand back a fresh token
		return apis.RecordAuthResponse(e, rec, "password", nil)
	}).Bind(apis.RequireAuth("users"))
}

// requireAdmin allows superusers and users with is_admin.
func requireAdmin() func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return e.UnauthorizedError("", nil)
		}
		if e.Auth.IsSuperuser() || e.Auth.GetBool("is_admin") {
			return e.Next()
		}
		return e.ForbiddenError("Admin only.", nil)
	}
}
