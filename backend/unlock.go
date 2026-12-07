package main

import (
	"github.com/pocketbase/pocketbase/core"
)

// unlockStatus is the student's lock checklist (plan §7.4):
// scores_unlocked = evalOK && peerOK.
type unlockStatus struct {
	Unlocked  bool `json:"unlocked"`
	EvalGuard bool `json:"evalGuard"`
	EvalOK    bool `json:"evalOK"`
	PeerGuard bool `json:"peerGuard"`
	PeerOK    bool `json:"peerOK"`
}

func loadSettings(app core.App) (*core.Record, error) {
	return app.FindFirstRecordByFilter("settings", "")
}

// computeUnlock works out the checklist for one student.
//
// Phase 2 only checks the guard flags: with a guard on, its item is not done
// yet. Phase 3 adds the peer-review check, phase 4 the evaluation check.
func computeUnlock(app core.App, settings *core.Record, studentID string) unlockStatus {
	s := unlockStatus{}
	if settings != nil {
		s.EvalGuard = settings.GetBool("eval_guard_enabled")
		s.PeerGuard = settings.GetBool("peer_guard_enabled")
	}
	s.EvalOK = !s.EvalGuard
	s.PeerOK = !s.PeerGuard
	s.Unlocked = s.EvalOK && s.PeerOK
	return s
}

// recomputeAllUnlocked refreshes users.scores_unlocked for every student
// (~200 rows: cheap). Run on startup and when settings change.
func recomputeAllUnlocked(app core.App) error {
	settings, err := loadSettings(app)
	if err != nil {
		return err
	}
	students, err := app.FindRecordsByFilter("users", `role = "student"`, "", 0, 0)
	if err != nil {
		return err
	}
	for _, st := range students {
		want := computeUnlock(app, settings, st.Id).Unlocked
		if st.GetBool("scores_unlocked") == want {
			continue
		}
		st.Set("scores_unlocked", want)
		if err := app.Save(st); err != nil {
			return err
		}
	}
	return nil
}

func registerUnlockHooks(app core.App) {
	// Clients never set scores_unlocked: recompute it on every user save.
	setUnlocked := func(e *core.RecordEvent) error {
		if e.Record.GetString("role") != "student" {
			e.Record.Set("scores_unlocked", false)
			return e.Next()
		}
		settings, _ := loadSettings(e.App)
		e.Record.Set("scores_unlocked", computeUnlock(e.App, settings, e.Record.Id).Unlocked)
		return e.Next()
	}
	app.OnRecordCreate("users").BindFunc(setUnlocked)
	app.OnRecordUpdate("users").BindFunc(setUnlocked)

	app.OnRecordAfterUpdateSuccess("settings").BindFunc(func(e *core.RecordEvent) error {
		if err := recomputeAllUnlocked(e.App); err != nil {
			e.App.Logger().Error("recompute scores_unlocked", "error", err)
		}
		return e.Next()
	})
}
