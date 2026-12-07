package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Phase 3: peer review.
//
// Rounds: read by any instructor, written by the owning instructor or an
// admin. Reviews: read by any instructor; nobody writes them through the
// collection API (students use /api/me/peer, which checks round/teammates).
// Students never read these collections directly.
func init() {
	m.Register(func(app core.App) error {
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}
		projects, err := app.FindCollectionByNameOrId("projects")
		if err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// peer_rounds
		// ---------------------------------------------------------------
		rounds := core.NewBaseCollection("peer_rounds")
		rounds.Fields.Add(
			&core.SelectField{Name: "owner", Values: instructorCodes, MaxSelect: 1, Required: true},
			&core.TextField{Name: "title", Required: true, Max: 200},
			&core.BoolField{Name: "is_open"},
			// [{score, th, en}] for 4..0; defaults filled in by a hook
			&core.JSONField{Name: "levels", MaxSize: 20_000},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		canWrite := types.Pointer(ruleInstructor + ` && (owner = @request.auth.instructor_code || ` + ruleAdmin + `)`)
		rounds.ListRule = types.Pointer(ruleInstructor)
		rounds.ViewRule = types.Pointer(ruleInstructor)
		rounds.CreateRule = canWrite
		rounds.UpdateRule = canWrite
		rounds.DeleteRule = canWrite
		if err := app.Save(rounds); err != nil {
			return err
		}

		// ---------------------------------------------------------------
		// peer_reviews
		// ---------------------------------------------------------------
		reviews := core.NewBaseCollection("peer_reviews")
		reviews.Fields.Add(
			&core.RelationField{Name: "round", CollectionId: rounds.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			// snapshot of the reviewer's project at review time
			&core.RelationField{Name: "project", CollectionId: projects.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			&core.RelationField{Name: "reviewer", CollectionId: users.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			&core.RelationField{Name: "reviewee", CollectionId: users.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
			// 0-4; not Required (a required number field rejects 0)
			&core.NumberField{Name: "score", OnlyInt: true, Min: types.Pointer(0.0), Max: types.Pointer(4.0)},
			&core.TextField{Name: "comment", Max: 2000},
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		)
		reviews.AddIndex("idx_peer_reviews_round_pair", true, "round, reviewer, reviewee", "")
		reviews.AddIndex("idx_peer_reviews_project", false, "project", "")
		reviews.ListRule = types.Pointer(ruleInstructor)
		reviews.ViewRule = types.Pointer(ruleInstructor)
		// create/update/delete: superuser only (students go through /api/me/peer)
		return app.Save(reviews)
	}, func(app core.App) error {
		for _, name := range []string{"peer_reviews", "peer_rounds"} {
			c, err := app.FindCollectionByNameOrId(name)
			if err != nil {
				continue
			}
			if err := app.Delete(c); err != nil {
				return err
			}
		}
		return nil
	})
}
