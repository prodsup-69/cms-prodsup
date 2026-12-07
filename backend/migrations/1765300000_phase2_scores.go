package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Phase 2: assessments, components and raw scores.
//
// Read: any instructor. Write: the owning instructor or an admin. Students
// never read these collections directly: GET /api/me/scores builds their view.
func init() {
	m.Register(func(app core.App) error {
		// owner check, given the path to the owning assessment's owner field
		canWrite := func(ownerPath string) *string {
			return types.Pointer(ruleInstructor + ` && (` + ownerPath + ` = @request.auth.instructor_code || ` + ruleAdmin + `)`)
		}

		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}
		// server-computed (see unlock.go), never set by clients
		users.Fields.Add(&core.BoolField{Name: "scores_unlocked"})
		if err := app.Save(users); err != nil {
			return err
		}

		projects, err := app.FindCollectionByNameOrId("projects")
		if err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// assessments
		// ---------------------------------------------------------------
		assessments := core.NewBaseCollection("assessments")
		assessments.Fields.Add(
			&core.SelectField{Name: "owner", Values: instructorCodes, MaxSelect: 1, Required: true},
			&core.SelectField{Name: "kind", Values: []string{"individual", "project"}, MaxSelect: 1, Required: true},
			&core.TextField{Name: "name", Required: true, Max: 100},
			&core.BoolField{Name: "visible_to_student"},
			&core.NumberField{Name: "order", OnlyInt: true},
			&core.NumberField{Name: "max"}, // display only; 0 = not shown
			&core.TextField{Name: "description", Max: 1000},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		// CSV columns are matched by name within an owner
		assessments.AddIndex("idx_assessments_owner_name", true, "owner, name", "")
		assessments.ListRule = types.Pointer(ruleInstructor)
		assessments.ViewRule = types.Pointer(ruleInstructor)
		assessments.CreateRule = canWrite("owner")
		assessments.UpdateRule = canWrite("owner")
		assessments.DeleteRule = canWrite("owner")
		if err := app.Save(assessments); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// assessment_components (project assessments only)
		// ---------------------------------------------------------------
		components := core.NewBaseCollection("assessment_components")
		components.Fields.Add(
			&core.RelationField{Name: "assessment", CollectionId: assessments.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			&core.TextField{Name: "name", Required: true, Max: 100},
			&core.BoolField{Name: "visible_to_student"},
			&core.NumberField{Name: "order", OnlyInt: true},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		components.AddIndex("idx_components_assessment_name", true, "assessment, name", "")
		components.ListRule = types.Pointer(ruleInstructor)
		components.ViewRule = types.Pointer(ruleInstructor)
		components.CreateRule = canWrite("assessment.owner")
		components.UpdateRule = canWrite("assessment.owner")
		components.DeleteRule = canWrite("assessment.owner")
		if err := app.Save(components); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// individual_scores
		// ---------------------------------------------------------------
		individual := core.NewBaseCollection("individual_scores")
		individual.Fields.Add(
			&core.RelationField{Name: "student", CollectionId: users.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			&core.RelationField{Name: "assessment", CollectionId: assessments.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			// a record exists only when there is a value; clearing a cell deletes it
			&core.NumberField{Name: "value"},
			&core.TextField{Name: "note", Max: 1000},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		individual.AddIndex("idx_individual_student_assessment", true, "student, assessment", "")
		individual.AddIndex("idx_individual_assessment", false, "assessment", "")
		individual.ListRule = types.Pointer(ruleInstructor)
		individual.ViewRule = types.Pointer(ruleInstructor)
		individual.CreateRule = canWrite("assessment.owner")
		individual.UpdateRule = canWrite("assessment.owner")
		individual.DeleteRule = canWrite("assessment.owner")
		if err := app.Save(individual); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// project_scores
		// ---------------------------------------------------------------
		projectScores := core.NewBaseCollection("project_scores")
		projectScores.Fields.Add(
			&core.RelationField{Name: "project", CollectionId: projects.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			&core.RelationField{Name: "component", CollectionId: components.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			&core.TextField{Name: "value", Max: 50},             // number or letter: 8.5, B+
			&core.JSONField{Name: "comments", MaxSize: 100_000}, // array of strings
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		projectScores.AddIndex("idx_project_scores_project_component", true, "project, component", "")
		projectScores.AddIndex("idx_project_scores_component", false, "component", "")
		projectScores.ListRule = types.Pointer(ruleInstructor)
		projectScores.ViewRule = types.Pointer(ruleInstructor)
		projectScores.CreateRule = canWrite("component.assessment.owner")
		projectScores.UpdateRule = canWrite("component.assessment.owner")
		projectScores.DeleteRule = canWrite("component.assessment.owner")
		// scores_unlocked is filled in on startup (recomputeAllUnlocked)
		return app.Save(projectScores)
	}, func(app core.App) error {
		for _, name := range []string{"project_scores", "individual_scores", "assessment_components", "assessments"} {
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
		users.Fields.RemoveByName("scores_unlocked")
		return app.Save(users)
	})
}
