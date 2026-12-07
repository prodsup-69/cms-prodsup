package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Instructors may rename their own projects (name only); admins may change
// anything. Code, owner and section stay admin-only (setup).
func init() {
	m.Register(func(app core.App) error {
		projects, err := app.FindCollectionByNameOrId("projects")
		if err != nil {
			return err
		}
		projects.UpdateRule = types.Pointer(ruleAdmin + ` || (` + ruleInstructor +
			` && owner = @request.auth.instructor_code` +
			` && @request.body.owner:isset = false` +
			` && @request.body.code:isset = false` +
			` && @request.body.section:isset = false)`)
		return app.Save(projects)
	}, func(app core.App) error {
		projects, err := app.FindCollectionByNameOrId("projects")
		if err != nil {
			return err
		}
		projects.UpdateRule = types.Pointer(ruleAdmin)
		return app.Save(projects)
	})
}
