package main

import (
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// ---------------------------------------------------------------------------
// Integrity hooks. Collection rules decide *who* may write; these keep the
// data consistent for every writer (API, imports, dashboard).
// ---------------------------------------------------------------------------

func registerScoreHooks(app core.App) {
	// ---- assessments
	normalizeAssessment := func(e *core.RecordEvent) error {
		e.Record.Set("name", strings.TrimSpace(e.Record.GetString("name")))
		return e.Next()
	}
	app.OnRecordCreate("assessments").BindFunc(normalizeAssessment)
	app.OnRecordUpdate("assessments").BindFunc(normalizeAssessment)

	// Course assessments are individual only (projects always belong to an instructor).
	courseIndividualOnly := func(e *core.RecordEvent) error {
		if e.Record.GetString("owner") == courseOwner && e.Record.GetString("kind") != "individual" {
			return apis.NewBadRequestError("Course assessments must be individual.", nil)
		}
		return e.Next()
	}
	app.OnRecordCreate("assessments").BindFunc(courseIndividualOnly)
	app.OnRecordUpdate("assessments").BindFunc(courseIndividualOnly)

	// Changing owner or kind would orphan scores entered under the old meaning.
	app.OnRecordUpdate("assessments").BindFunc(func(e *core.RecordEvent) error {
		orig := e.Record.Original()
		if e.Record.GetString("owner") == orig.GetString("owner") && e.Record.GetString("kind") == orig.GetString("kind") {
			return e.Next()
		}
		n1, _ := e.App.CountRecords("individual_scores", dbx.HashExp{"assessment": e.Record.Id})
		n2, _ := e.App.CountRecords("assessment_components", dbx.HashExp{"assessment": e.Record.Id})
		if n1+n2 > 0 {
			return apis.NewBadRequestError("Cannot change the owner or kind of an assessment that has scores or components.", nil)
		}
		return e.Next()
	})

	// ---- assessment_components
	checkComponent := func(e *core.RecordEvent) error {
		r := e.Record
		r.Set("name", strings.TrimSpace(r.GetString("name")))
		if !r.IsNew() && r.GetString("assessment") != r.Original().GetString("assessment") {
			return apis.NewBadRequestError("A component cannot move to another assessment.", nil)
		}
		a, err := e.App.FindRecordById("assessments", r.GetString("assessment"))
		if err != nil || a.GetString("kind") != "project" {
			return apis.NewBadRequestError("Components belong to project assessments only.", nil)
		}
		return e.Next()
	}
	app.OnRecordCreate("assessment_components").BindFunc(checkComponent)
	app.OnRecordUpdate("assessment_components").BindFunc(checkComponent)

	// ---- individual_scores
	checkIndividual := func(e *core.RecordEvent) error {
		r := e.Record
		if !r.IsNew() && (r.GetString("student") != r.Original().GetString("student") ||
			r.GetString("assessment") != r.Original().GetString("assessment")) {
			return apis.NewBadRequestError("Student and assessment of a score cannot change.", nil)
		}
		a, err := e.App.FindRecordById("assessments", r.GetString("assessment"))
		if err != nil || a.GetString("kind") != "individual" {
			return apis.NewBadRequestError("Individual scores need an individual assessment.", nil)
		}
		st, err := e.App.FindRecordById("users", r.GetString("student"))
		if err != nil || st.GetString("role") != "student" {
			return apis.NewBadRequestError("Scores belong to students only.", nil)
		}
		r.Set("note", strings.TrimSpace(r.GetString("note")))
		return e.Next()
	}
	app.OnRecordCreate("individual_scores").BindFunc(checkIndividual)
	app.OnRecordUpdate("individual_scores").BindFunc(checkIndividual)

	// ---- project_scores
	checkProjectScore := func(e *core.RecordEvent) error {
		r := e.Record
		if !r.IsNew() && (r.GetString("project") != r.Original().GetString("project") ||
			r.GetString("component") != r.Original().GetString("component")) {
			return apis.NewBadRequestError("Project and component of a score cannot change.", nil)
		}
		project, err := e.App.FindRecordById("projects", r.GetString("project"))
		if err != nil {
			return apis.NewBadRequestError("Unknown project.", nil)
		}
		comp, err := e.App.FindRecordById("assessment_components", r.GetString("component"))
		if err != nil {
			return apis.NewBadRequestError("Unknown component.", nil)
		}
		a, err := e.App.FindRecordById("assessments", comp.GetString("assessment"))
		if err != nil || a.GetString("owner") != project.GetString("owner") {
			return apis.NewBadRequestError("The project and the assessment must belong to the same instructor.", nil)
		}
		r.Set("value", strings.TrimSpace(r.GetString("value")))
		r.Set("comments", cleanComments(readComments(r)))
		return e.Next()
	}
	app.OnRecordCreate("project_scores").BindFunc(checkProjectScore)
	app.OnRecordUpdate("project_scores").BindFunc(checkProjectScore)
}

// readComments returns project_scores.comments as strings (ignores bad JSON).
func readComments(r *core.Record) []string {
	var raw []any
	_ = r.UnmarshalJSONField("comments", &raw)
	out := make([]string, 0, len(raw))
	for _, v := range raw {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func cleanComments(in []string) []string {
	out := make([]string, 0, len(in))
	for _, c := range in {
		if c = strings.TrimSpace(c); c != "" {
			out = append(out, c)
		}
	}
	return out
}

// ---------------------------------------------------------------------------
// GET /api/me/scores: the student's own view, built server-side.
// ---------------------------------------------------------------------------

type meIndividual struct {
	Name        string   `json:"name"`
	Max         float64  `json:"max"`
	Description string   `json:"description"`
	Value       *float64 `json:"value"`
	Note        string   `json:"note"`
}

type meComponent struct {
	Name     string   `json:"name"`
	Value    string   `json:"value"`
	Comments []string `json:"comments"`
}

type meAssessment struct {
	Name        string        `json:"name"`
	Max         float64       `json:"max"`
	Description string        `json:"description"`
	Components  []meComponent `json:"components"`
}

type meProject struct {
	Code        string         `json:"code"`
	Name        string         `json:"name"`
	Assessments []meAssessment `json:"assessments"`
}

type meOwner struct {
	Owner          string         `json:"owner"`
	InstructorName string         `json:"instructorName"`
	Individual     []meIndividual `json:"individual"`
	Projects       []meProject    `json:"projects"`
}

type meScores struct {
	Status unlockStatus `json:"status"`
	Owners []meOwner    `json:"owners"`
}

func registerScoreRoutes(se *core.ServeEvent) {
	se.Router.GET("/api/me/scores", func(e *core.RequestEvent) error {
		if e.Auth.GetString("role") != "student" {
			return e.ForbiddenError("Students only.", nil)
		}
		settings, err := loadSettings(e.App)
		if err != nil {
			return e.InternalServerError("", err)
		}
		res := meScores{Status: computeUnlock(e.App, settings, e.Auth.Id), Owners: []meOwner{}}
		if !res.Status.Unlocked {
			return e.JSON(200, res)
		}
		owners, err := buildStudentScores(e.App, e.Auth.Id)
		if err != nil {
			return e.InternalServerError("", err)
		}
		res.Owners = owners
		return e.JSON(200, res)
	}).Bind(apis.RequireAuth("users"))

	registerScoreImportRoutes(se)
}

// buildStudentScores returns only the student's own scores, only visible
// assessments/components, and only projects the student belongs to.
func buildStudentScores(app core.App, studentID string) ([]meOwner, error) {
	assessments, err := app.FindRecordsByFilter("assessments", "visible_to_student = true", "order,created", 0, 0)
	if err != nil {
		return nil, err
	}

	// individual
	indiv, err := app.FindAllRecords("individual_scores", dbx.HashExp{"student": studentID})
	if err != nil {
		return nil, err
	}
	indivByAssessment := map[string]*core.Record{}
	for _, s := range indiv {
		indivByAssessment[s.GetString("assessment")] = s
	}

	// projects the student belongs to (at most one per owner)
	memberships, err := app.FindAllRecords("project_members", dbx.HashExp{"student": studentID})
	if err != nil {
		return nil, err
	}
	projectByOwner := map[string]*core.Record{}
	projectIDs := []any{}
	for _, m := range memberships {
		p, err := app.FindRecordById("projects", m.GetString("project"))
		if err != nil {
			continue
		}
		projectByOwner[p.GetString("owner")] = p
		projectIDs = append(projectIDs, p.Id)
	}

	components, err := app.FindRecordsByFilter("assessment_components",
		"visible_to_student = true && assessment.visible_to_student = true", "order,created", 0, 0)
	if err != nil {
		return nil, err
	}
	compsByAssessment := map[string][]*core.Record{}
	for _, c := range components {
		compsByAssessment[c.GetString("assessment")] = append(compsByAssessment[c.GetString("assessment")], c)
	}

	scoreByKey := map[string]*core.Record{} // project|component
	if len(projectIDs) > 0 {
		ps, err := app.FindAllRecords("project_scores", dbx.In("project", projectIDs...))
		if err != nil {
			return nil, err
		}
		for _, s := range ps {
			scoreByKey[s.GetString("project")+"|"+s.GetString("component")] = s
		}
	}

	instructorNames := map[string]string{}
	if instructors, err := app.FindRecordsByFilter("users", `role = "instructor"`, "created", 0, 0); err == nil {
		for _, u := range instructors {
			code := u.GetString("instructor_code")
			if _, ok := instructorNames[code]; !ok {
				instructorNames[code] = u.GetString("name")
			}
		}
	}

	out := []meOwner{}
	for _, owner := range scoreOwners {
		o := meOwner{Owner: owner, InstructorName: instructorNames[owner], Individual: []meIndividual{}, Projects: []meProject{}}
		project := projectByOwner[owner]
		var pa []meAssessment

		for _, a := range assessments {
			if a.GetString("owner") != owner {
				continue
			}
			switch a.GetString("kind") {
			case "individual":
				item := meIndividual{Name: a.GetString("name"), Max: a.GetFloat("max"), Description: a.GetString("description")}
				if s := indivByAssessment[a.Id]; s != nil {
					v := s.GetFloat("value")
					item.Value = &v
					item.Note = s.GetString("note")
				}
				o.Individual = append(o.Individual, item)
			case "project":
				if project == nil {
					continue
				}
				ma := meAssessment{Name: a.GetString("name"), Max: a.GetFloat("max"), Description: a.GetString("description"), Components: []meComponent{}}
				for _, c := range compsByAssessment[a.Id] {
					mc := meComponent{Name: c.GetString("name"), Comments: []string{}}
					if s := scoreByKey[project.Id+"|"+c.Id]; s != nil {
						mc.Value = s.GetString("value")
						mc.Comments = readComments(s)
					}
					ma.Components = append(ma.Components, mc)
				}
				if len(ma.Components) > 0 {
					pa = append(pa, ma)
				}
			}
		}

		if project != nil {
			mp := meProject{Code: project.GetString("code"), Name: project.GetString("name"), Assessments: pa}
			if mp.Assessments == nil {
				mp.Assessments = []meAssessment{}
			}
			o.Projects = append(o.Projects, mp)
		}
		if len(o.Individual) > 0 || len(o.Projects) > 0 {
			out = append(out, o)
		}
	}
	return out, nil
}

// requireInstructor allows superusers and instructor accounts.
func requireInstructor() func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return e.UnauthorizedError("", nil)
		}
		if e.Auth.IsSuperuser() || e.Auth.GetString("role") == "instructor" {
			return e.Next()
		}
		return e.ForbiddenError("Instructors only.", nil)
	}
}

// canWriteOwner: admins and superusers write any owner's scores (course
// included), instructors only their own.
func canWriteOwner(auth *core.Record, owner string) bool {
	if !slices.Contains(scoreOwners, owner) {
		return false
	}
	if auth.IsSuperuser() || auth.GetBool("is_admin") {
		return true
	}
	return auth.GetString("instructor_code") == owner
}
