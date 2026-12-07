package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Rule fragments shared by the collections below.
const (
	ruleInstructor = `@request.auth.role = "instructor"`
	ruleAdmin      = `@request.auth.is_admin = true`
)

var instructorCodes = []string{"NR", "AC", "SR"}

const otpEmailBody = `<p>สวัสดี,</p>
<p>รหัสเข้าสู่ระบบ {APP_NAME} ของคุณคือ</p>
<p style="font-size:28px;letter-spacing:6px"><strong>{OTP}</strong></p>
<p>รหัสนี้ใช้ได้ 10 นาที หากคุณไม่ได้ขอรหัสนี้ สามารถเพิกเฉยอีเมลฉบับนี้ได้</p>
<p><i>Your one-time login code is {OTP} (valid for 10 minutes).</i></p>`

func init() {
	m.Register(func(app core.App) error {
		// ---------------------------------------------------------------
		// users (auth)
		// ---------------------------------------------------------------
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}

		users.Fields.Add(
			&core.SelectField{Name: "role", Values: []string{"student", "instructor"}, MaxSelect: 1, Required: true},
			&core.BoolField{Name: "is_admin"},
			&core.SelectField{Name: "instructor_code", Values: instructorCodes, MaxSelect: 1},
			&core.TextField{Name: "student_id", Max: 20},
			&core.TextField{Name: "section", Max: 20},
			// true once the user has chosen their own password (otherwise it is random)
			&core.BoolField{Name: "password_set"},
		)
		users.AddIndex("idx_users_student_id", true, "student_id", "student_id != ''")

		users.ListRule = types.Pointer(`id = @request.auth.id || ` + ruleInstructor)
		users.ViewRule = types.Pointer(`id = @request.auth.id || ` + ruleInstructor)
		users.CreateRule = types.Pointer(ruleAdmin) // pre-registered only
		users.UpdateRule = types.Pointer(ruleAdmin) // self-service goes through custom routes
		users.DeleteRule = types.Pointer(ruleAdmin)
		users.ManageRule = types.Pointer(ruleAdmin)

		users.PasswordAuth.Enabled = true
		users.PasswordAuth.IdentityFields = []string{"email"}
		users.OAuth2.Enabled = false
		users.MFA.Enabled = false
		users.OTP.Enabled = true
		users.OTP.Duration = 600 // 10 min, Gmail can be slow
		users.OTP.Length = 6
		users.OTP.EmailTemplate.Subject = "รหัสเข้าสู่ระบบ {APP_NAME}: {OTP}"
		users.OTP.EmailTemplate.Body = otpEmailBody
		users.AuthAlert.Enabled = false // students log in from many devices; avoid extra mail

		if err := app.Save(users); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// projects
		// ---------------------------------------------------------------
		projects := core.NewBaseCollection("projects")
		projects.Fields.Add(
			&core.SelectField{Name: "owner", Values: instructorCodes, MaxSelect: 1, Required: true},
			&core.TextField{Name: "code", Required: true, Max: 30},
			&core.TextField{Name: "name", Max: 200},
			&core.TextField{Name: "section", Max: 20},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		projects.AddIndex("idx_projects_owner_code", true, "owner, code", "")
		projects.ListRule = types.Pointer(ruleInstructor)
		projects.ViewRule = types.Pointer(ruleInstructor)
		projects.CreateRule = types.Pointer(ruleAdmin)
		projects.UpdateRule = types.Pointer(ruleAdmin)
		projects.DeleteRule = types.Pointer(ruleAdmin)
		if err := app.Save(projects); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// project_members
		// ---------------------------------------------------------------
		members := core.NewBaseCollection("project_members")
		members.Fields.Add(
			&core.RelationField{Name: "student", CollectionId: users.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			// no cascade: a project with members cannot be deleted by accident
			&core.RelationField{Name: "project", CollectionId: projects.Id, MaxSelect: 1, Required: true},
			// copied from the project by a hook
			&core.SelectField{Name: "owner", Values: instructorCodes, MaxSelect: 1, Required: true},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		members.AddIndex("idx_members_student_owner", true, "student, owner", "")
		members.AddIndex("idx_members_project", false, "project", "")
		members.ListRule = types.Pointer(ruleInstructor)
		members.ViewRule = types.Pointer(ruleInstructor)
		members.CreateRule = types.Pointer(ruleAdmin)
		members.UpdateRule = types.Pointer(ruleAdmin)
		members.DeleteRule = types.Pointer(ruleAdmin)
		if err := app.Save(members); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// settings (single record)
		// ---------------------------------------------------------------
		settings := core.NewBaseCollection("settings")
		settings.Fields.Add(
			&core.BoolField{Name: "eval_guard_enabled"},
			&core.BoolField{Name: "peer_guard_enabled"},
			&core.SelectField{Name: "ocr_mode", Values: []string{"auto", "approve_all", "manual"}, MaxSelect: 1, Required: true},
			&core.NumberField{Name: "ocr_workers", OnlyInt: true, Min: types.Pointer(1.0), Max: types.Pointer(16.0)},
			&core.NumberField{Name: "ocr_threshold", Min: types.Pointer(0.0), Max: types.Pointer(100.0)},
			&core.NumberField{Name: "auto_approve_minutes", OnlyInt: true, Min: types.Pointer(0.0)},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		settings.ListRule = types.Pointer(`@request.auth.id != ""`)
		settings.ViewRule = types.Pointer(`@request.auth.id != ""`)
		settings.UpdateRule = types.Pointer(ruleAdmin)
		// create/delete: superuser only (nil rule)
		if err := app.Save(settings); err != nil {
			return err
		}

		rec := core.NewRecord(settings)
		rec.Set("eval_guard_enabled", false)
		rec.Set("peer_guard_enabled", false)
		rec.Set("ocr_mode", "auto")
		rec.Set("ocr_workers", 2)
		rec.Set("ocr_threshold", 60)
		rec.Set("auto_approve_minutes", 30)
		if err := app.Save(rec); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// app settings: name + rate limits
		// ---------------------------------------------------------------
		s := app.Settings()
		s.Meta.AppName = "ProdSup 255217"
		// Limits are per IP. Many students may share one campus NAT address,
		// so these are deliberately loose; the per-email OTP limit lives in a hook.
		s.RateLimits.Enabled = true
		s.RateLimits.Rules = []core.RateLimitRule{
			{Label: "users:requestOTP", MaxRequests: 30, Duration: 60},
			{Label: "*:auth", MaxRequests: 30, Duration: 10},
			{Label: "*:create", MaxRequests: 60, Duration: 5},
			{Label: "/api/batch", MaxRequests: 10, Duration: 1},
			{Label: "/api/", MaxRequests: 300, Duration: 10},
		}
		return app.Save(s)
	}, func(app core.App) error {
		for _, name := range []string{"settings", "project_members", "projects"} {
			c, err := app.FindCollectionByNameOrId(name)
			if err != nil {
				continue
			}
			if err := app.Delete(c); err != nil {
				return err
			}
		}
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}
		for _, f := range []string{"role", "is_admin", "instructor_code", "student_id", "section", "password_set"} {
			users.Fields.RemoveByName(f)
		}
		users.RemoveIndex("idx_users_student_id")
		return app.Save(users)
	})
}
