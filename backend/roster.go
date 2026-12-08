package main

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

var owners = []string{"NR", "AC", "SR"}

// courseOwner owns course-wide assessments (e.g. the overall score) that belong
// to no single instructor: individual only, written by admins only.
const courseOwner = "COURSE"

// scoreOwners: every assessment owner, course first (the student page's tab order).
var scoreOwners = append([]string{courseOwner}, owners...)

// basic shape check only; any domain is allowed
var emailRe = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)

func registerRosterHooks(app core.App) {
	// project_members.owner is always copied from the project, and the
	// member must be a student. The (student, owner) unique index then
	// guarantees at most one project per instructor per student.
	syncOwner := func(e *core.RecordEvent) error {
		project, err := e.App.FindRecordById("projects", e.Record.GetString("project"))
		if err != nil {
			return apis.NewBadRequestError("Unknown project.", nil)
		}
		student, err := e.App.FindRecordById("users", e.Record.GetString("student"))
		if err != nil || student.GetString("role") != "student" {
			return apis.NewBadRequestError("Member must be a student.", nil)
		}
		e.Record.Set("owner", project.GetString("owner"))
		return e.Next()
	}
	app.OnRecordCreate("project_members").BindFunc(syncOwner)
	app.OnRecordUpdate("project_members").BindFunc(syncOwner)

	normalizeProject := func(e *core.RecordEvent) error {
		e.Record.Set("code", strings.ToUpper(strings.TrimSpace(e.Record.GetString("code"))))
		return e.Next()
	}
	app.OnRecordCreate("projects").BindFunc(normalizeProject)
	app.OnRecordUpdate("projects").BindFunc(normalizeProject)

	// Moving a project to another instructor would break its members' owner copy.
	app.OnRecordUpdate("projects").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("owner") != e.Record.Original().GetString("owner") {
			n, _ := e.App.CountRecords("project_members", dbx.HashExp{"project": e.Record.Id})
			if n > 0 {
				return apis.NewBadRequestError("Cannot change the owner of a project that has members.", nil)
			}
		}
		return e.Next()
	})
}

// ---------------------------------------------------------------------------
// Student & membership CSV import: POST /api/admin/roster/import
// Body: {rows: [...], commit: bool}. Without commit it is a dry run.
// ---------------------------------------------------------------------------

type rosterRow struct {
	StudentID string `json:"student_id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	Section   string `json:"section"`
	NR        string `json:"NR_project"`
	AC        string `json:"AC_project"`
	SR        string `json:"SR_project"`
}

func (r rosterRow) project(owner string) string {
	switch owner {
	case "NR":
		return r.NR
	case "AC":
		return r.AC
	default:
		return r.SR
	}
}

type rosterResultRow struct {
	Line      int      `json:"line"`
	StudentID string   `json:"student_id"`
	Name      string   `json:"name"`
	Status    string   `json:"status"` // new | changed | unchanged | error
	Changes   []string `json:"changes"`
	Errors    []string `json:"errors"`
}

type rosterResult struct {
	Rows        []rosterResultRow `json:"rows"`
	NewProjects []string          `json:"newProjects"`
	Summary     map[string]int    `json:"summary"`
	Committed   bool              `json:"committed"`
}

func registerRosterRoutes(se *core.ServeEvent) {
	se.Router.POST("/api/admin/roster/import", func(e *core.RequestEvent) error {
		var body struct {
			Rows   []rosterRow `json:"rows"`
			Commit bool        `json:"commit"`
		}
		if err := e.BindBody(&body); err != nil {
			return e.BadRequestError("Invalid body.", err)
		}
		if len(body.Rows) == 0 {
			return e.BadRequestError("No rows.", nil)
		}
		if len(body.Rows) > 2000 {
			return e.BadRequestError("Too many rows (max 2000).", nil)
		}

		if !body.Commit {
			res, err := importRoster(e.App, body.Rows, false)
			if err != nil {
				return e.InternalServerError("", err)
			}
			return e.JSON(200, res)
		}

		var res *rosterResult
		err := e.App.RunInTransaction(func(txApp core.App) error {
			var err error
			res, err = importRoster(txApp, body.Rows, true)
			return err
		})
		if err != nil {
			if res != nil && res.Summary["error"] > 0 {
				return e.JSON(400, res) // validation errors: nothing written
			}
			return e.BadRequestError("Import failed: "+err.Error(), nil)
		}
		return e.JSON(200, res)
	}).BindFunc(requireAdmin())
}

var errRosterInvalid = fmt.Errorf("roster has invalid rows")

// importRoster validates rows and, when apply is set, writes them.
// Empty cells never change or delete anything.
func importRoster(app core.App, rows []rosterRow, apply bool) (*rosterResult, error) {
	// ---- preload (a few hundred rows; simpler than per-row queries)
	students, err := app.FindRecordsByFilter("users", `role = "student"`, "", 0, 0)
	if err != nil {
		return nil, err
	}
	allUsers, err := app.FindAllRecords("users")
	if err != nil {
		return nil, err
	}
	bySID := map[string]*core.Record{}
	for _, s := range students {
		bySID[s.GetString("student_id")] = s
	}
	byEmail := map[string]*core.Record{}
	for _, u := range allUsers {
		byEmail[u.Email()] = u
	}

	projects, err := app.FindAllRecords("projects")
	if err != nil {
		return nil, err
	}
	projByKey := map[string]*core.Record{} // "NR|G01"
	projByID := map[string]*core.Record{}
	for _, p := range projects {
		projByKey[p.GetString("owner")+"|"+p.GetString("code")] = p
		projByID[p.Id] = p
	}

	memberships, err := app.FindAllRecords("project_members")
	if err != nil {
		return nil, err
	}
	memberByKey := map[string]*core.Record{} // studentId|owner
	for _, m := range memberships {
		memberByKey[m.GetString("student")+"|"+m.GetString("owner")] = m
	}

	// ---- validate & diff
	res := &rosterResult{Summary: map[string]int{"new": 0, "changed": 0, "unchanged": 0, "error": 0}}
	newProjects := map[string]bool{}
	seenSID := map[string]int{}
	seenEmail := map[string]int{}

	type planned struct {
		row      rosterRow
		existing *core.Record
	}
	var plan []planned

	for i, raw := range rows {
		row := rosterRow{
			StudentID: strings.TrimSpace(raw.StudentID),
			Email:     normalizeEmail(raw.Email),
			Name:      strings.TrimSpace(raw.Name),
			Section:   strings.TrimSpace(raw.Section),
			NR:        strings.ToUpper(strings.TrimSpace(raw.NR)),
			AC:        strings.ToUpper(strings.TrimSpace(raw.AC)),
			SR:        strings.ToUpper(strings.TrimSpace(raw.SR)),
		}
		out := rosterResultRow{Line: i + 2, StudentID: row.StudentID, Name: row.Name, Changes: []string{}, Errors: []string{}}
		addErr := func(f string, a ...any) { out.Errors = append(out.Errors, fmt.Sprintf(f, a...)) }

		if row.StudentID == "" {
			addErr("missing student_id")
		} else if prev, ok := seenSID[row.StudentID]; ok {
			addErr("student_id repeated (line %d)", prev)
		} else {
			seenSID[row.StudentID] = out.Line
		}

		existing := bySID[row.StudentID]
		if existing == nil && row.StudentID != "" {
			if u := byEmail[row.Email]; u != nil && u.GetString("role") != "student" {
				addErr("email belongs to an instructor account")
			}
		}

		if row.Email != "" {
			if !emailRe.MatchString(row.Email) {
				addErr("invalid email")
			} else if prev, ok := seenEmail[row.Email]; ok {
				addErr("email repeated (line %d)", prev)
			} else {
				seenEmail[row.Email] = out.Line
				if other := byEmail[row.Email]; other != nil && (existing == nil || other.Id != existing.Id) && other.GetString("role") == "student" {
					addErr("email already used by student %s", other.GetString("student_id"))
				}
			}
		}

		if existing == nil {
			if row.Email == "" {
				addErr("new student needs an email")
			}
			if row.Name == "" {
				addErr("new student needs a name")
			}
		} else {
			if row.Email != "" && row.Email != existing.Email() {
				out.Changes = append(out.Changes, fmt.Sprintf("email: %s → %s", existing.Email(), row.Email))
			}
			if row.Name != "" && row.Name != existing.GetString("name") {
				out.Changes = append(out.Changes, fmt.Sprintf("name: %s → %s", existing.GetString("name"), row.Name))
			}
			if row.Section != "" && row.Section != existing.GetString("section") {
				out.Changes = append(out.Changes, fmt.Sprintf("section: %s → %s", existing.GetString("section"), row.Section))
			}
		}

		for _, owner := range owners {
			code := row.project(owner)
			if code == "" {
				continue
			}
			key := owner + "|" + code
			if projByKey[key] == nil && !newProjects[key] {
				newProjects[key] = true
				res.NewProjects = append(res.NewProjects, owner+"-"+code)
			}
			current := ""
			if existing != nil {
				if m := memberByKey[existing.Id+"|"+owner]; m != nil {
					if p := projByID[m.GetString("project")]; p != nil {
						current = p.GetString("code")
					}
				}
			}
			if current != code {
				from := current
				if from == "" {
					from = "–"
				}
				out.Changes = append(out.Changes, fmt.Sprintf("%s project: %s → %s", owner, from, code))
			}
		}

		switch {
		case len(out.Errors) > 0:
			out.Status = "error"
		case existing == nil:
			out.Status = "new"
		case len(out.Changes) > 0:
			out.Status = "changed"
		default:
			out.Status = "unchanged"
		}
		res.Summary[out.Status]++
		res.Rows = append(res.Rows, out)
		plan = append(plan, planned{row: row, existing: existing})
	}

	if !apply {
		return res, nil
	}
	if res.Summary["error"] > 0 {
		return res, errRosterInvalid
	}

	// ---- apply (caller runs this inside a transaction)
	usersCol, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return res, err
	}
	projectsCol, err := app.FindCollectionByNameOrId("projects")
	if err != nil {
		return res, err
	}
	membersCol, err := app.FindCollectionByNameOrId("project_members")
	if err != nil {
		return res, err
	}

	for key := range newProjects {
		parts := strings.SplitN(key, "|", 2)
		p := core.NewRecord(projectsCol)
		p.Set("owner", parts[0])
		p.Set("code", parts[1])
		if err := app.Save(p); err != nil {
			return res, fmt.Errorf("create project %s-%s: %w", parts[0], parts[1], err)
		}
		projByKey[key] = p
	}

	for _, pl := range plan {
		row := pl.row
		rec := pl.existing
		if rec == nil {
			rec = core.NewRecord(usersCol)
			rec.Set("role", "student")
			rec.Set("student_id", row.StudentID)
			rec.SetVerified(true)
			rec.SetRandomPassword()
		}
		if row.Email != "" {
			rec.SetEmail(row.Email)
		}
		if row.Name != "" {
			rec.Set("name", row.Name)
		}
		if row.Section != "" {
			rec.Set("section", row.Section)
		}
		if rec.IsNew() || len(diffFields(rec)) > 0 {
			if err := app.Save(rec); err != nil {
				return res, fmt.Errorf("save student %s: %w", row.StudentID, err)
			}
		}

		for _, owner := range owners {
			code := row.project(owner)
			if code == "" {
				continue
			}
			project := projByKey[owner+"|"+code]
			m := memberByKey[rec.Id+"|"+owner]
			if m != nil && m.GetString("project") == project.Id {
				continue
			}
			if m == nil {
				m = core.NewRecord(membersCol)
				m.Set("student", rec.Id)
			}
			m.Set("project", project.Id)
			if err := app.Save(m); err != nil {
				return res, fmt.Errorf("membership %s %s: %w", row.StudentID, owner, err)
			}
		}
	}

	res.Committed = true
	return res, nil
}

// diffFields lists fields whose value differs from the loaded original.
func diffFields(r *core.Record) []string {
	if r.IsNew() {
		return nil
	}
	orig := r.Original()
	var out []string
	for _, f := range []string{"email", "name", "section"} {
		if r.GetString(f) != orig.GetString(f) {
			out = append(out, f)
		}
	}
	return out
}
