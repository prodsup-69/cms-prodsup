package main

import (
	"encoding/json"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// peerLevel is one score description of a round (plan §8).
type peerLevel struct {
	Score int    `json:"score"`
	TH    string `json:"th"`
	EN    string `json:"en"`
}

var defaultPeerLevels = []peerLevel{
	{4, "มีส่วนร่วมโดดเด่น เป็นผู้นำ ช่วยเหลือเพื่อนอย่างสม่ำเสมอ", "Outstanding: led the work and consistently helped others"},
	{3, "มีส่วนร่วมดี ทำงานที่ได้รับมอบหมายครบและตรงเวลา", "Good: completed assigned work fully and on time"},
	{2, "มีส่วนร่วมพอใช้ ทำงานได้แต่ต้องมีการติดตาม", "Fair: contributed but needed reminders"},
	{1, "มีส่วนร่วมน้อย งานไม่ครบหรือล่าช้าบ่อยครั้ง", "Limited: often incomplete or late"},
	{0, "ไม่มีส่วนร่วม", "No contribution"},
}

// readLevels returns the round's levels for 4..0, falling back to the
// default text for any missing or empty level.
func readLevels(r *core.Record) []peerLevel {
	var stored []peerLevel
	_ = r.UnmarshalJSONField("levels", &stored)
	out := make([]peerLevel, len(defaultPeerLevels))
	copy(out, defaultPeerLevels)
	for _, l := range stored {
		for i := range out {
			if out[i].Score != l.Score {
				continue
			}
			if t := strings.TrimSpace(l.TH); t != "" {
				out[i].TH = t
			}
			if t := strings.TrimSpace(l.EN); t != "" {
				out[i].EN = t
			}
		}
	}
	return out
}

// ---------------------------------------------------------------------------
// peerIndex: what the unlock check needs, loaded once for a set of students.
// ---------------------------------------------------------------------------

type peerIndex struct {
	rounds    []*core.Record               // open rounds
	projectOf map[string]map[string]string // student → owner → project
	membersOf map[string][]string          // project → students
	reviewed  map[string]bool              // round|reviewer|reviewee
}

// loadPeerIndex loads open rounds and, for the given students (all students
// when nil), their projects, those projects' members, and their reviews.
func loadPeerIndex(app core.App, studentIDs []string) (*peerIndex, error) {
	idx := &peerIndex{
		projectOf: map[string]map[string]string{},
		membersOf: map[string][]string{},
		reviewed:  map[string]bool{},
	}
	rounds, err := app.FindRecordsByFilter("peer_rounds", "is_open = true", "created", 0, 0)
	if err != nil {
		return nil, err
	}
	idx.rounds = rounds
	if len(rounds) == 0 {
		return idx, nil
	}

	var own []*core.Record
	if studentIDs == nil {
		own, err = app.FindAllRecords("project_members")
	} else if len(studentIDs) > 0 {
		own, err = app.FindAllRecords("project_members", dbx.In("student", toAny(studentIDs)...))
	}
	if err != nil {
		return nil, err
	}
	projectIDs := []any{}
	for _, m := range own {
		st := m.GetString("student")
		if idx.projectOf[st] == nil {
			idx.projectOf[st] = map[string]string{}
		}
		idx.projectOf[st][m.GetString("owner")] = m.GetString("project")
		projectIDs = append(projectIDs, m.GetString("project"))
	}

	if len(projectIDs) > 0 {
		all := own
		if studentIDs != nil {
			if all, err = app.FindAllRecords("project_members", dbx.In("project", projectIDs...)); err != nil {
				return nil, err
			}
		}
		for _, m := range all {
			p := m.GetString("project")
			idx.membersOf[p] = append(idx.membersOf[p], m.GetString("student"))
		}
	}

	roundIDs := make([]any, len(rounds))
	for i, r := range rounds {
		roundIDs[i] = r.Id
	}
	where := dbx.In("round", roundIDs...)
	if studentIDs != nil {
		if len(studentIDs) == 0 {
			return idx, nil
		}
		where = dbx.And(where, dbx.In("reviewer", toAny(studentIDs)...))
	}
	reviews, err := app.FindAllRecords("peer_reviews", where)
	if err != nil {
		return nil, err
	}
	for _, rv := range reviews {
		idx.reviewed[rv.GetString("round")+"|"+rv.GetString("reviewer")+"|"+rv.GetString("reviewee")] = true
	}
	return idx, nil
}

// teammates returns the student's current teammates for the round (nil when
// the student has no project of the round's owner).
func (idx *peerIndex) teammates(round *core.Record, studentID string) (project string, mates []string) {
	project = idx.projectOf[studentID][round.GetString("owner")]
	if project == "" {
		return "", nil
	}
	for _, s := range idx.membersOf[project] {
		if s != studentID {
			mates = append(mates, s)
		}
	}
	return project, mates
}

// peerDone: in every open round, the student has reviewed all current
// teammates. No project or alone in the project = nothing required.
func (idx *peerIndex) peerDone(studentID string) bool {
	for _, r := range idx.rounds {
		_, mates := idx.teammates(r, studentID)
		for _, m := range mates {
			if !idx.reviewed[r.Id+"|"+studentID+"|"+m] {
				return false
			}
		}
	}
	return true
}

func toAny(ss []string) []any {
	out := make([]any, len(ss))
	for i, s := range ss {
		out[i] = s
	}
	return out
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

func registerPeerHooks(app core.App) {
	// ---- peer_rounds
	checkRound := func(e *core.RecordEvent) error {
		r := e.Record
		r.Set("title", strings.TrimSpace(r.GetString("title")))
		r.Set("levels", readLevels(r))
		if !r.IsNew() && r.GetString("owner") != r.Original().GetString("owner") {
			n, _ := e.App.CountRecords("peer_reviews", dbx.HashExp{"round": r.Id})
			if n > 0 {
				return apis.NewBadRequestError("Cannot change the owner of a round that has reviews.", nil)
			}
		}
		return e.Next()
	}
	app.OnRecordCreate("peer_rounds").BindFunc(checkRound)
	app.OnRecordUpdate("peer_rounds").BindFunc(checkRound)

	// Opening/closing a round changes what every student owes.
	recomputeAll := func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		if err := recomputeAllUnlocked(e.App); err != nil {
			e.App.Logger().Error("recompute scores_unlocked", "error", err)
		}
		return nil
	}
	app.OnRecordAfterCreateSuccess("peer_rounds").BindFunc(recomputeAll)
	app.OnRecordAfterUpdateSuccess("peer_rounds").BindFunc(recomputeAll)
	app.OnRecordAfterDeleteSuccess("peer_rounds").BindFunc(recomputeAll)

	// ---- peer_reviews (integrity for every writer, dashboard included)
	checkReview := func(e *core.RecordEvent) error {
		r := e.Record
		if !r.IsNew() {
			o := r.Original()
			for _, f := range []string{"round", "reviewer", "reviewee"} {
				if r.GetString(f) != o.GetString(f) {
					return apis.NewBadRequestError("Round, reviewer and reviewee of a review cannot change.", nil)
				}
			}
		}
		if r.GetString("reviewer") == r.GetString("reviewee") {
			return apis.NewBadRequestError("No self-review.", nil)
		}
		for _, f := range []string{"reviewer", "reviewee"} {
			u, err := e.App.FindRecordById("users", r.GetString(f))
			if err != nil || u.GetString("role") != "student" {
				return apis.NewBadRequestError("Reviewer and reviewee must be students.", nil)
			}
		}
		round, err := e.App.FindRecordById("peer_rounds", r.GetString("round"))
		if err != nil {
			return apis.NewBadRequestError("Unknown round.", nil)
		}
		project, err := e.App.FindRecordById("projects", r.GetString("project"))
		if err != nil || project.GetString("owner") != round.GetString("owner") {
			return apis.NewBadRequestError("The project must belong to the round's instructor.", nil)
		}
		r.Set("comment", strings.TrimSpace(r.GetString("comment")))
		return e.Next()
	}
	app.OnRecordCreate("peer_reviews").BindFunc(checkReview)
	app.OnRecordUpdate("peer_reviews").BindFunc(checkReview)

	recomputeReviewer := func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		if err := recomputeUnlocked(e.App, []string{e.Record.GetString("reviewer")}); err != nil {
			e.App.Logger().Error("recompute scores_unlocked", "error", err)
		}
		return nil
	}
	app.OnRecordAfterCreateSuccess("peer_reviews").BindFunc(recomputeReviewer)
	app.OnRecordAfterUpdateSuccess("peer_reviews").BindFunc(recomputeReviewer)
	app.OnRecordAfterDeleteSuccess("peer_reviews").BindFunc(recomputeReviewer)

	// ---- project_members: joining/leaving changes what the whole team owes.
	recomputeTeams := func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		projects := []any{e.Record.GetString("project")}
		if o := e.Record.Original(); o != nil && o.GetString("project") != "" && o.GetString("project") != e.Record.GetString("project") {
			projects = append(projects, o.GetString("project"))
		}
		ids := []string{e.Record.GetString("student")}
		if members, err := e.App.FindAllRecords("project_members", dbx.In("project", projects...)); err == nil {
			for _, m := range members {
				ids = append(ids, m.GetString("student"))
			}
		}
		if err := recomputeUnlocked(e.App, ids); err != nil {
			e.App.Logger().Error("recompute scores_unlocked", "error", err)
		}
		return nil
	}
	app.OnRecordAfterCreateSuccess("project_members").BindFunc(recomputeTeams)
	app.OnRecordAfterUpdateSuccess("project_members").BindFunc(recomputeTeams)
	app.OnRecordAfterDeleteSuccess("project_members").BindFunc(recomputeTeams)
}

// ---------------------------------------------------------------------------
// Student routes
//
//	GET  /api/me/peer           active rounds with the student's teammates and own reviews
//	POST /api/me/peer/{round}   {reviews: [{reviewee, score, comment}]}: every teammate not
//	                            reviewed yet, at once; reviews are final (no edits)
//
// Instructor route
//
//	DELETE /api/peer/rounds/{round}/reviews/{student}   reset one student's reviews
// ---------------------------------------------------------------------------

type mePeerMate struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	StudentID string `json:"student_id"`
	Score     *int   `json:"score"`
	Comment   string `json:"comment"`
}

type mePeerRound struct {
	ID          string       `json:"id"`
	Title       string       `json:"title"`
	Owner       string       `json:"owner"`
	Levels      []peerLevel  `json:"levels"`
	ProjectCode string       `json:"projectCode"`
	ProjectName string       `json:"projectName"`
	Teammates   []mePeerMate `json:"teammates"`
	Done        bool         `json:"done"`
}

func registerPeerRoutes(se *core.ServeEvent) {
	requireStudent := func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return e.UnauthorizedError("", nil)
		}
		if e.Auth.GetString("role") != "student" {
			return e.ForbiddenError("Students only.", nil)
		}
		return e.Next()
	}

	se.Router.GET("/api/me/peer", func(e *core.RequestEvent) error {
		idx, err := loadPeerIndex(e.App, []string{e.Auth.Id})
		if err != nil {
			return e.InternalServerError("", err)
		}
		out := []mePeerRound{}
		for _, r := range idx.rounds {
			projectID, mates := idx.teammates(r, e.Auth.Id)
			if projectID == "" {
				continue // no project of this instructor: the round does not apply
			}
			mr := mePeerRound{
				ID: r.Id, Title: r.GetString("title"), Owner: r.GetString("owner"),
				Levels: readLevels(r), Teammates: []mePeerMate{}, Done: true,
			}
			if p, err := e.App.FindRecordById("projects", projectID); err == nil {
				mr.ProjectCode = p.GetString("code")
				mr.ProjectName = p.GetString("name")
			}
			mine, err := e.App.FindAllRecords("peer_reviews", dbx.HashExp{"round": r.Id, "reviewer": e.Auth.Id})
			if err != nil {
				return e.InternalServerError("", err)
			}
			byReviewee := map[string]*core.Record{}
			for _, rv := range mine {
				byReviewee[rv.GetString("reviewee")] = rv
			}
			for _, id := range mates {
				u, err := e.App.FindRecordById("users", id)
				if err != nil {
					continue
				}
				m := mePeerMate{ID: id, Name: u.GetString("name"), StudentID: u.GetString("student_id")}
				if rv := byReviewee[id]; rv != nil {
					s := rv.GetInt("score")
					m.Score = &s
					m.Comment = rv.GetString("comment")
				} else {
					mr.Done = false
				}
				mr.Teammates = append(mr.Teammates, m)
			}
			slices.SortFunc(mr.Teammates, func(a, b mePeerMate) int { return strings.Compare(a.StudentID, b.StudentID) })
			out = append(out, mr)
		}
		return e.JSON(200, out)
	}).BindFunc(requireStudent)

	se.Router.POST("/api/me/peer/{round}", func(e *core.RequestEvent) error {
		var body struct {
			Reviews []struct {
				Reviewee string          `json:"reviewee"`
				Score    json.RawMessage `json:"score"`
				Comment  string          `json:"comment"`
			} `json:"reviews"`
		}
		if err := e.BindBody(&body); err != nil {
			return e.BadRequestError("ข้อมูลไม่ถูกต้อง", err)
		}
		round, err := e.App.FindRecordById("peer_rounds", e.Request.PathValue("round"))
		if err != nil || !round.GetBool("is_open") {
			return e.NotFoundError("ไม่พบรอบการประเมินนี้", nil)
		}
		idx, err := loadPeerIndex(e.App, []string{e.Auth.Id})
		if err != nil {
			return e.InternalServerError("", err)
		}
		projectID, mates := idx.teammates(round, e.Auth.Id)
		if projectID == "" {
			return e.BadRequestError("คุณไม่มีกลุ่มโปรเจกต์ในรอบนี้", nil)
		}
		// Reviews are final: only teammates not reviewed yet, all of them at once.
		missing := map[string]bool{}
		for _, m := range mates {
			if !idx.reviewed[round.Id+"|"+e.Auth.Id+"|"+m] {
				missing[m] = true
			}
		}

		type item struct {
			reviewee string
			score    int
			comment  string
		}
		var items []item
		seen := map[string]bool{}
		for _, rv := range body.Reviews {
			if !slices.Contains(mates, rv.Reviewee) {
				return e.BadRequestError("มีรายชื่อที่ไม่ใช่เพื่อนร่วมกลุ่มปัจจุบัน กรุณารีเฟรชหน้าแล้วลองใหม่", nil)
			}
			if !missing[rv.Reviewee] {
				return e.BadRequestError("ส่งการประเมินคนนี้ไปแล้ว แก้ไขไม่ได้ กรุณารีเฟรชหน้า", nil)
			}
			if seen[rv.Reviewee] {
				return e.BadRequestError("ข้อมูลซ้ำ", nil)
			}
			seen[rv.Reviewee] = true
			var score int
			if err := json.Unmarshal(rv.Score, &score); err != nil || score < 0 || score > 4 {
				return e.BadRequestError("คะแนนต้องเป็น 0–4", nil)
			}
			comment := strings.TrimSpace(rv.Comment)
			if len([]rune(comment)) > 2000 {
				return e.BadRequestError("ความคิดเห็นยาวเกินไป (ไม่เกิน 2000 ตัวอักษร)", nil)
			}
			items = append(items, item{rv.Reviewee, score, comment})
		}
		if len(missing) == 0 {
			return e.BadRequestError("ประเมินครบแล้ว", nil)
		}
		if len(items) != len(missing) {
			return e.BadRequestError("กรุณาให้คะแนนเพื่อนร่วมกลุ่มให้ครบทุกคน แล้วส่งพร้อมกัน", nil)
		}

		reviewsCol, err := e.App.FindCollectionByNameOrId("peer_reviews")
		if err != nil {
			return e.InternalServerError("", err)
		}
		err = e.App.RunInTransaction(func(tx core.App) error {
			for _, it := range items {
				rec := core.NewRecord(reviewsCol)
				rec.Set("round", round.Id)
				rec.Set("reviewer", e.Auth.Id)
				rec.Set("reviewee", it.reviewee)
				rec.Set("project", projectID)
				rec.Set("score", it.score)
				rec.Set("comment", it.comment)
				if err := tx.Save(rec); err != nil {
					return err // includes the unique index: a concurrent double submit
				}
			}
			return nil
		})
		if err != nil {
			return e.BadRequestError("บันทึกไม่สำเร็จ กรุณารีเฟรชหน้าแล้วลองใหม่", err)
		}
		return e.JSON(200, map[string]any{"saved": len(items)})
	}).BindFunc(requireStudent)

	// Instructor reset: delete one student's reviews in a round so they can
	// submit again (mis-taps, big team changes). Owner instructor or admin.
	se.Router.DELETE("/api/peer/rounds/{round}/reviews/{student}", func(e *core.RequestEvent) error {
		round, err := e.App.FindRecordById("peer_rounds", e.Request.PathValue("round"))
		if err != nil {
			return e.NotFoundError("Unknown round.", nil)
		}
		if !canWriteOwner(e.Auth, round.GetString("owner")) {
			return e.ForbiddenError("Only the round's instructor or an admin can reset reviews.", nil)
		}
		reviews, err := e.App.FindAllRecords("peer_reviews",
			dbx.HashExp{"round": round.Id, "reviewer": e.Request.PathValue("student")})
		if err != nil {
			return e.InternalServerError("", err)
		}
		err = e.App.RunInTransaction(func(tx core.App) error {
			for _, rv := range reviews {
				if err := tx.Delete(rv); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return e.InternalServerError("", err)
		}
		return e.JSON(200, map[string]any{"deleted": len(reviews)})
	}).BindFunc(requireInstructor())
}
