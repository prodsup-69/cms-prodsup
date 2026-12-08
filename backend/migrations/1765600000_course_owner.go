package migrations

import (
	"errors"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// Course-wide assessments (e.g. the overall score) belong to no instructor:
// assessments.owner gains "COURSE". The existing write rule
// (owner = @request.auth.instructor_code || admin) already makes them
// admin-only, since no instructor has that code. A hook keeps them individual.
func init() {
	setOwners := func(app core.App, values []string) error {
		assessments, err := app.FindCollectionByNameOrId("assessments")
		if err != nil {
			return err
		}
		f, ok := assessments.Fields.GetByName("owner").(*core.SelectField)
		if !ok {
			return errors.New("assessments.owner is not a select field")
		}
		f.Values = values
		return app.Save(assessments)
	}

	m.Register(func(app core.App) error {
		return setOwners(app, append([]string{"COURSE"}, instructorCodes...))
	}, func(app core.App) error {
		// through the app so their scores are cascade-deleted too
		course, err := app.FindAllRecords("assessments", dbx.HashExp{"owner": "COURSE"})
		if err != nil {
			return err
		}
		for _, r := range course {
			if err := app.Delete(r); err != nil {
				return err
			}
		}
		return setOwners(app, instructorCodes)
	})
}
