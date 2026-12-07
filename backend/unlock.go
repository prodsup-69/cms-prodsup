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
func computeUnlock(app core.App, settings *core.Record, studentID string) unlockStatus {
	var idx *peerIndex
	if settings != nil && settings.GetBool("peer_guard_enabled") {
		var err error
		if idx, err = loadPeerIndex(app, []string{studentID}); err != nil {
			app.Logger().Error("load peer index", "error", err)
		}
	}
	return computeUnlockWith(settings, idx, studentID)
}

// computeUnlockWith uses a preloaded peer index (nil = peer check fails
// closed when the guard is on). Phase 4 adds the evaluation check.
func computeUnlockWith(settings *core.Record, idx *peerIndex, studentID string) unlockStatus {
	s := unlockStatus{}
	if settings != nil {
		s.EvalGuard = settings.GetBool("eval_guard_enabled")
		s.PeerGuard = settings.GetBool("peer_guard_enabled")
	}
	s.EvalOK = !s.EvalGuard
	s.PeerOK = !s.PeerGuard || (idx != nil && idx.peerDone(studentID))
	s.Unlocked = s.EvalOK && s.PeerOK
	return s
}

// recomputeAllUnlocked refreshes users.scores_unlocked for every student
// (~200 rows: cheap). Run on startup and when settings or rounds change.
func recomputeAllUnlocked(app core.App) error {
	return recomputeUnlocked(app, nil)
}

// recomputeUnlocked refreshes users.scores_unlocked for the given students
// (all students when nil). Unknown ids are skipped.
func recomputeUnlocked(app core.App, studentIDs []string) error {
	settings, err := loadSettings(app)
	if err != nil {
		return err
	}
	var students []*core.Record
	if studentIDs == nil {
		students, err = app.FindRecordsByFilter("users", `role = "student"`, "", 0, 0)
	} else {
		students, err = app.FindRecordsByIds("users", dedupe(studentIDs))
	}
	if err != nil {
		return err
	}
	var idx *peerIndex
	if settings.GetBool("peer_guard_enabled") {
		if idx, err = loadPeerIndex(app, studentIDs); err != nil {
			return err
		}
	}
	for _, st := range students {
		if st.GetString("role") != "student" {
			continue
		}
		want := computeUnlockWith(settings, idx, st.Id).Unlocked
		if st.GetBool("scores_unlocked") == want {
			continue
		}
		// the users save hook recomputes too; that gives the same answer
		st.Set("scores_unlocked", want)
		if err := app.Save(st); err != nil {
			return err
		}
	}
	return nil
}

func dedupe(ss []string) []string {
	seen := map[string]bool{}
	out := ss[:0:0]
	for _, s := range ss {
		if s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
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
