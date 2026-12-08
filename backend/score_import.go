package main

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// ---------------------------------------------------------------------------
// Score CSV imports (plan §6.2, §6.3). Same pattern as the roster import:
// without commit it is a dry run; commit writes everything in one transaction.
// Empty cells never change or delete anything.
// ---------------------------------------------------------------------------

type importRow struct {
	Line    int      `json:"line"`
	Key     string   `json:"key"`
	Name    string   `json:"name"`
	Status  string   `json:"status"` // new | changed | unchanged | error
	Changes []string `json:"changes"`
	Errors  []string `json:"errors"`
}

type scoreImportResult struct {
	Rows []importRow `json:"rows"`
	// assessments/components that do not exist yet
	Missing []string `json:"missing"`
	// true when Missing will be created on commit
	CreateMissing bool           `json:"createMissing"`
	Summary       map[string]int `json:"summary"`
	Committed     bool           `json:"committed"`
}

func newScoreImportResult(createMissing bool) *scoreImportResult {
	return &scoreImportResult{
		Rows:          []importRow{},
		Missing:       []string{},
		CreateMissing: createMissing,
		Summary:       map[string]int{"new": 0, "changed": 0, "unchanged": 0, "error": 0},
	}
}

func (r *scoreImportResult) add(row importRow, anyReplaced bool) {
	switch {
	case len(row.Errors) > 0:
		row.Status = "error"
	case len(row.Changes) == 0:
		row.Status = "unchanged"
	case anyReplaced:
		row.Status = "changed"
	default:
		row.Status = "new"
	}
	r.Summary[row.Status]++
	r.Rows = append(r.Rows, row)
}

// blocked reports whether a commit must be refused.
func (r *scoreImportResult) blocked() bool {
	return r.Summary["error"] > 0 || (len(r.Missing) > 0 && !r.CreateMissing)
}

var errImportInvalid = errors.New("import has errors")

type importFunc func(app core.App, apply bool) (*scoreImportResult, error)

// runScoreImport does the dry run, or the commit inside a transaction.
func runScoreImport(e *core.RequestEvent, commit bool, fn importFunc) error {
	if !commit {
		res, err := fn(e.App, false)
		if err != nil {
			return e.InternalServerError("", err)
		}
		return e.JSON(200, res)
	}
	var res *scoreImportResult
	err := e.App.RunInTransaction(func(txApp core.App) error {
		var err error
		res, err = fn(txApp, true)
		return err
	})
	if errors.Is(err, errImportInvalid) {
		return e.JSON(400, res) // validation errors: nothing written
	}
	if err != nil {
		return e.BadRequestError("Import failed: "+err.Error(), nil)
	}
	return e.JSON(200, res)
}

func registerScoreImportRoutes(se *core.ServeEvent) {
	// POST /api/scores/import/individual
	// {owner, columns: ["Quiz 1", ...], rows: [{student_id, "Quiz 1": "8", ...}], createMissing, commit}
	se.Router.POST("/api/scores/import/individual", func(e *core.RequestEvent) error {
		var body struct {
			Owner         string              `json:"owner"`
			Columns       []string            `json:"columns"`
			Rows          []map[string]string `json:"rows"`
			CreateMissing bool                `json:"createMissing"`
			Commit        bool                `json:"commit"`
		}
		if err := e.BindBody(&body); err != nil {
			return e.BadRequestError("Invalid body.", err)
		}
		if !canWriteOwner(e.Auth, body.Owner) {
			return e.ForbiddenError("You can only import your own scores.", nil)
		}
		if len(body.Rows) == 0 || len(body.Rows) > 2000 {
			return e.BadRequestError("Need 1–2000 rows.", nil)
		}
		return runScoreImport(e, body.Commit, func(app core.App, apply bool) (*scoreImportResult, error) {
			return importIndividual(app, body.Owner, body.Columns, body.Rows, body.CreateMissing, apply)
		})
	}).BindFunc(requireInstructor())

	// POST /api/scores/import/project (wide: one row per project, one sheet per assessment)
	// {owner, assessment: "ERPNext/NodeRED", columns: ["project", "ERPNext", "ERPNext comment", ...],
	//  rows: [{project, ERPNext, "ERPNext comment", ...}], createMissing, commit}
	se.Router.POST("/api/scores/import/project", func(e *core.RequestEvent) error {
		var body struct {
			Owner         string              `json:"owner"`
			Assessment    string              `json:"assessment"`
			Columns       []string            `json:"columns"`
			Rows          []map[string]string `json:"rows"`
			CreateMissing bool                `json:"createMissing"`
			Commit        bool                `json:"commit"`
		}
		if err := e.BindBody(&body); err != nil {
			return e.BadRequestError("Invalid body.", err)
		}
		if !canWriteOwner(e.Auth, body.Owner) {
			return e.ForbiddenError("You can only import your own scores.", nil)
		}
		if body.Owner == courseOwner {
			return e.BadRequestError("Course scores are individual only.", nil)
		}
		if strings.TrimSpace(body.Assessment) == "" {
			return e.BadRequestError("Pick a project assessment.", nil)
		}
		if len(body.Rows) == 0 || len(body.Rows) > 1000 {
			return e.BadRequestError("Need 1–1000 rows.", nil)
		}
		long, renames, headerErrors := projectWideToLong(body.Assessment, body.Columns, body.Rows)
		return runScoreImport(e, body.Commit, func(app core.App, apply bool) (*scoreImportResult, error) {
			if len(headerErrors) > 0 {
				res := newScoreImportResult(body.CreateMissing)
				res.add(importRow{Line: 1, Key: "header", Changes: []string{}, Errors: headerErrors}, false)
				if apply {
					return res, errImportInvalid
				}
				return res, nil
			}
			return importProjectScores(app, body.Owner, long, renames, body.CreateMissing, apply)
		})
	}).BindFunc(requireInstructor())
}

// nextOrder returns 1 + the highest assessment order of an owner.
func nextAssessmentOrder(app core.App, owner string) int {
	var max struct{ N int }
	_ = app.DB().NewQuery(`SELECT COALESCE(MAX([[order]]), 0) AS n FROM assessments WHERE owner = {:owner}`).
		Bind(dbx.Params{"owner": owner}).One(&max)
	return max.N + 1
}

func fmtNum(f float64) string {
	return strconv.FormatFloat(f, 'f', -1, 64)
}

// ---------------------------------------------------------------------------
// Individual scores (wide): student_id + one column per assessment.
// ---------------------------------------------------------------------------

// individualRefColumns are reference columns of the prepared sheet
// (Upload page → Copy table), ignored on import. So no assessment can use
// these names as a CSV column.
var individualRefColumns = map[string]bool{"name": true, "section": true, "project": true}

func importIndividual(app core.App, owner string, columns []string, rows []map[string]string, createMissing, apply bool) (*scoreImportResult, error) {
	res := newScoreImportResult(createMissing)

	students, err := app.FindRecordsByFilter("users", `role = "student"`, "", 0, 0)
	if err != nil {
		return nil, err
	}
	bySID := map[string]*core.Record{}
	for _, s := range students {
		bySID[s.GetString("student_id")] = s
	}

	assessments, err := app.FindAllRecords("assessments", dbx.HashExp{"owner": owner})
	if err != nil {
		return nil, err
	}
	byName := map[string]*core.Record{}
	for _, a := range assessments {
		byName[a.GetString("name")] = a
	}

	// ---- columns
	var cols []string // assessment names in CSV order
	colErrors := []string{}
	seenCol := map[string]bool{}
	for _, c := range columns {
		name := strings.TrimSpace(c)
		if name == "" || name == "student_id" || individualRefColumns[strings.ToLower(name)] {
			continue
		}
		if seenCol[name] {
			colErrors = append(colErrors, fmt.Sprintf("column %q repeated", name))
			continue
		}
		seenCol[name] = true
		if a := byName[name]; a != nil && a.GetString("kind") != "individual" {
			colErrors = append(colErrors, fmt.Sprintf("%q is a project assessment, not individual", name))
			continue
		}
		if byName[name] == nil {
			res.Missing = append(res.Missing, name)
		}
		cols = append(cols, name)
	}
	if len(colErrors) > 0 {
		res.add(importRow{Line: 1, Key: "header", Changes: []string{}, Errors: colErrors}, false)
	}
	if len(cols) == 0 && len(colErrors) == 0 {
		res.add(importRow{Line: 1, Key: "header", Changes: []string{}, Errors: []string{"no assessment columns"}}, false)
	}

	// existing scores of these assessments
	existing := map[string]*core.Record{} // studentId|assessmentId
	if len(assessments) > 0 {
		ids := make([]any, 0, len(assessments))
		for _, a := range assessments {
			ids = append(ids, a.Id)
		}
		scores, err := app.FindAllRecords("individual_scores", dbx.In("assessment", ids...))
		if err != nil {
			return nil, err
		}
		for _, s := range scores {
			existing[s.GetString("student")+"|"+s.GetString("assessment")] = s
		}
	}

	// ---- rows
	type cell struct {
		student *core.Record
		col     string
		value   float64
	}
	var writes []cell
	seenSID := map[string]int{}

	for i, raw := range rows {
		sid := strings.TrimSpace(raw["student_id"])
		out := importRow{Line: i + 2, Key: sid, Changes: []string{}, Errors: []string{}}
		addErr := func(f string, a ...any) { out.Errors = append(out.Errors, fmt.Sprintf(f, a...)) }
		replaced := false

		st := bySID[sid]
		switch {
		case sid == "":
			addErr("missing student_id")
		case seenSID[sid] > 0:
			addErr("student_id repeated (line %d)", seenSID[sid])
		case st == nil:
			addErr("unknown student_id")
		}
		if sid != "" && seenSID[sid] == 0 {
			seenSID[sid] = out.Line
		}
		if st != nil {
			out.Name = st.GetString("name")
		}

		var rowWrites []cell
		for _, col := range cols {
			v := strings.TrimSpace(raw[col])
			if v == "" {
				continue
			}
			f, err := strconv.ParseFloat(v, 64)
			if err != nil {
				addErr("%s: %q is not a number", col, v)
				continue
			}
			if st == nil {
				continue
			}
			var prev *core.Record
			if a := byName[col]; a != nil {
				prev = existing[st.Id+"|"+a.Id]
			}
			switch {
			case prev == nil:
				out.Changes = append(out.Changes, fmt.Sprintf("%s: – → %s", col, fmtNum(f)))
			case prev.GetFloat("value") != f:
				out.Changes = append(out.Changes, fmt.Sprintf("%s: %s → %s", col, fmtNum(prev.GetFloat("value")), fmtNum(f)))
				replaced = true
			default:
				continue
			}
			rowWrites = append(rowWrites, cell{student: st, col: col, value: f})
		}
		if len(out.Errors) == 0 {
			writes = append(writes, rowWrites...)
		}
		res.add(out, replaced)
	}

	if !apply {
		return res, nil
	}
	if res.blocked() {
		return res, errImportInvalid
	}

	// ---- apply
	if len(res.Missing) > 0 {
		col, err := app.FindCollectionByNameOrId("assessments")
		if err != nil {
			return res, err
		}
		order := nextAssessmentOrder(app, owner)
		for _, name := range res.Missing {
			a := core.NewRecord(col)
			a.Set("owner", owner)
			a.Set("kind", "individual")
			a.Set("name", name)
			a.Set("order", order)
			a.Set("visible_to_student", false) // released explicitly
			order++
			if err := app.Save(a); err != nil {
				return res, fmt.Errorf("create assessment %q: %w", name, err)
			}
			byName[name] = a
		}
	}

	scoresCol, err := app.FindCollectionByNameOrId("individual_scores")
	if err != nil {
		return res, err
	}
	for _, w := range writes {
		a := byName[w.col]
		rec := existing[w.student.Id+"|"+a.Id]
		if rec == nil {
			rec = core.NewRecord(scoresCol)
			rec.Set("student", w.student.Id)
			rec.Set("assessment", a.Id)
		}
		rec.Set("value", w.value)
		if err := app.Save(rec); err != nil {
			return res, fmt.Errorf("save %s %s: %w", w.student.GetString("student_id"), w.col, err)
		}
	}
	res.Committed = true
	return res, nil
}

// ---------------------------------------------------------------------------
// Project scores (long): one row per (project, assessment, component);
// repeated rows add comments.
// ---------------------------------------------------------------------------

type projectImportRow struct {
	Project    string `json:"project"`
	Assessment string `json:"assessment"`
	Component  string `json:"component"`
	Value      string `json:"value"`
	Comment    string `json:"comment"`
	Line       int    `json:"line"` // CSV line; 0 = index + 2
}

// projectRename is a non-empty "name" cell of the wide sheet.
type projectRename struct {
	Project string
	Name    string
	Line    int
}

func importProjectScores(app core.App, owner string, rows []projectImportRow, renames []projectRename, createMissing, apply bool) (*scoreImportResult, error) {
	res := newScoreImportResult(createMissing)

	projects, err := app.FindAllRecords("projects", dbx.HashExp{"owner": owner})
	if err != nil {
		return nil, err
	}
	projectByCode := map[string]*core.Record{}
	for _, p := range projects {
		projectByCode[p.GetString("code")] = p
	}

	assessments, err := app.FindAllRecords("assessments", dbx.HashExp{"owner": owner})
	if err != nil {
		return nil, err
	}
	assessmentByName := map[string]*core.Record{}
	assessmentIDs := []any{}
	for _, a := range assessments {
		assessmentByName[a.GetString("name")] = a
		assessmentIDs = append(assessmentIDs, a.Id)
	}

	componentByKey := map[string]*core.Record{} // assessmentName|componentName
	existing := map[string]*core.Record{}       // projectId|componentId
	if len(assessmentIDs) > 0 {
		comps, err := app.FindAllRecords("assessment_components", dbx.In("assessment", assessmentIDs...))
		if err != nil {
			return nil, err
		}
		nameByID := map[string]string{}
		for _, a := range assessments {
			nameByID[a.Id] = a.GetString("name")
		}
		compIDs := []any{}
		for _, c := range comps {
			componentByKey[nameByID[c.GetString("assessment")]+"|"+c.GetString("name")] = c
			compIDs = append(compIDs, c.Id)
		}
		if len(compIDs) > 0 {
			scores, err := app.FindAllRecords("project_scores", dbx.In("component", compIDs...))
			if err != nil {
				return nil, err
			}
			for _, s := range scores {
				existing[s.GetString("project")+"|"+s.GetString("component")] = s
			}
		}
	}

	// ---- group rows by (project, assessment, component), keeping file order
	type group struct {
		project            *core.Record
		code, aName, cName string
		lines              []int
		value              string
		valueLine          int
		comments           []string
		errors             []string
	}
	groups := map[string]*group{}
	var order []string
	missingAssessments := map[string]bool{}
	missingComponents := map[string]bool{}

	for i, raw := range rows {
		line := i + 2
		if raw.Line > 0 {
			line = raw.Line
		}
		code := strings.ToUpper(strings.TrimSpace(raw.Project))
		aName := strings.TrimSpace(raw.Assessment)
		cName := strings.TrimSpace(raw.Component)
		value := strings.TrimSpace(raw.Value)
		comment := strings.TrimSpace(raw.Comment)

		key := code + "|" + aName + "|" + cName
		g := groups[key]
		if g == nil {
			g = &group{code: code, aName: aName, cName: cName, project: projectByCode[code]}
			groups[key] = g
			order = append(order, key)

			if code == "" {
				g.errors = append(g.errors, "missing project")
			} else if g.project == nil {
				g.errors = append(g.errors, fmt.Sprintf("unknown %s project %q", owner, code))
			}
			if aName == "" {
				g.errors = append(g.errors, "missing assessment")
			}
			if cName == "" {
				g.errors = append(g.errors, "missing component")
			}
			if aName != "" && cName != "" {
				if a := assessmentByName[aName]; a != nil && a.GetString("kind") != "project" {
					g.errors = append(g.errors, fmt.Sprintf("%q is an individual assessment, not project", aName))
				} else if a == nil {
					missingAssessments[aName] = true
					missingComponents[aName+"|"+cName] = true
				} else if componentByKey[aName+"|"+cName] == nil {
					missingComponents[aName+"|"+cName] = true
				}
			}
		}
		g.lines = append(g.lines, line)

		if value != "" {
			if len(value) > 50 {
				g.errors = append(g.errors, fmt.Sprintf("line %d: value too long", line))
			} else if g.value != "" && g.value != value {
				g.errors = append(g.errors, fmt.Sprintf("line %d: value %q conflicts with %q on line %d", line, value, g.value, g.valueLine))
			} else if g.value == "" {
				g.value, g.valueLine = value, line
			}
		}
		if comment != "" && !slices.Contains(g.comments, comment) {
			g.comments = append(g.comments, comment)
		}
	}

	for name := range missingAssessments {
		res.Missing = append(res.Missing, "assessment "+name)
	}
	for key := range missingComponents {
		parts := strings.SplitN(key, "|", 2)
		res.Missing = append(res.Missing, "component "+parts[0]+" › "+parts[1])
	}
	slices.Sort(res.Missing)

	// ---- diff
	type write struct {
		g        *group
		comments []string // full new list
	}
	var writes []write
	for _, key := range order {
		g := groups[key]
		out := importRow{
			Line:    g.lines[0],
			Key:     g.code + " · " + g.aName + " › " + g.cName,
			Changes: []string{},
			Errors:  g.errors,
		}
		if g.project != nil {
			out.Name = g.project.GetString("name")
		}
		replaced := false

		var prev *core.Record
		if c := componentByKey[g.aName+"|"+g.cName]; c != nil && g.project != nil {
			prev = existing[g.project.Id+"|"+c.Id]
		}
		prevValue := ""
		var prevComments []string
		if prev != nil {
			prevValue = prev.GetString("value")
			prevComments = readComments(prev)
		}
		if g.value != "" && g.value != prevValue {
			from := prevValue
			if from == "" {
				from = "–"
			} else {
				replaced = true
			}
			out.Changes = append(out.Changes, fmt.Sprintf("value: %s → %s", from, g.value))
		}
		// comments already stored are skipped, so re-importing a file is harmless
		newComments := slices.Clone(prevComments)
		for _, c := range g.comments {
			if !slices.Contains(prevComments, c) {
				out.Changes = append(out.Changes, "+ comment: "+c)
				newComments = append(newComments, c)
			}
		}
		if len(out.Errors) == 0 && len(out.Changes) > 0 {
			writes = append(writes, write{g: g, comments: newComments})
		}
		res.add(out, replaced)
	}

	// ---- project names ("name" column): a non-empty cell renames the project
	nameWrites := map[*core.Record]string{}
	seenRename := map[string]int{} // code → first line
	for _, rn := range renames {
		code := strings.ToUpper(strings.TrimSpace(rn.Project))
		name := strings.TrimSpace(rn.Name)
		p := projectByCode[code]
		out := importRow{Line: rn.Line, Key: code + " · name", Changes: []string{}, Errors: []string{}}
		replaced := false
		switch {
		case code == "":
			out.Errors = append(out.Errors, "missing project")
		case p == nil:
			out.Errors = append(out.Errors, fmt.Sprintf("unknown %s project %q", owner, code))
		case seenRename[code] > 0:
			out.Errors = append(out.Errors, fmt.Sprintf("project %s repeated (line %d)", code, seenRename[code]))
		case len([]rune(name)) > 200:
			out.Errors = append(out.Errors, "name too long (max 200)")
		default:
			prev := p.GetString("name")
			out.Name = prev
			if name != prev {
				from := prev
				if from == "" {
					from = "–"
				} else {
					replaced = true
				}
				out.Changes = append(out.Changes, fmt.Sprintf("name: %s → %s", from, name))
				nameWrites[p] = name
			}
		}
		if code != "" && seenRename[code] == 0 {
			seenRename[code] = rn.Line
		}
		res.add(out, replaced)
	}

	if !apply {
		return res, nil
	}
	if res.blocked() {
		return res, errImportInvalid
	}

	// ---- apply: create missing assessments/components first
	if len(missingAssessments) > 0 || len(missingComponents) > 0 {
		aCol, err := app.FindCollectionByNameOrId("assessments")
		if err != nil {
			return res, err
		}
		cCol, err := app.FindCollectionByNameOrId("assessment_components")
		if err != nil {
			return res, err
		}
		nextA := nextAssessmentOrder(app, owner)
		compOrder := map[string]int{} // assessmentId → next order
		for _, key := range order {
			g := groups[key]
			if g.aName == "" || g.cName == "" {
				continue
			}
			a := assessmentByName[g.aName]
			if a == nil {
				a = core.NewRecord(aCol)
				a.Set("owner", owner)
				a.Set("kind", "project")
				a.Set("name", g.aName)
				a.Set("order", nextA)
				a.Set("visible_to_student", false)
				nextA++
				if err := app.Save(a); err != nil {
					return res, fmt.Errorf("create assessment %q: %w", g.aName, err)
				}
				assessmentByName[g.aName] = a
			}
			if componentByKey[g.aName+"|"+g.cName] != nil {
				continue
			}
			if _, ok := compOrder[a.Id]; !ok {
				var max struct{ N int }
				_ = app.DB().NewQuery(`SELECT COALESCE(MAX([[order]]), 0) AS n FROM assessment_components WHERE assessment = {:a}`).
					Bind(dbx.Params{"a": a.Id}).One(&max)
				compOrder[a.Id] = max.N + 1
			}
			c := core.NewRecord(cCol)
			c.Set("assessment", a.Id)
			c.Set("name", g.cName)
			c.Set("order", compOrder[a.Id])
			c.Set("visible_to_student", true) // the assessment itself starts hidden
			compOrder[a.Id]++
			if err := app.Save(c); err != nil {
				return res, fmt.Errorf("create component %q: %w", g.cName, err)
			}
			componentByKey[g.aName+"|"+g.cName] = c
		}
	}

	for p, name := range nameWrites {
		p.Set("name", name)
		if err := app.Save(p); err != nil {
			return res, fmt.Errorf("rename %s: %w", p.GetString("code"), err)
		}
	}

	scoresCol, err := app.FindCollectionByNameOrId("project_scores")
	if err != nil {
		return res, err
	}
	for _, w := range writes {
		c := componentByKey[w.g.aName+"|"+w.g.cName]
		rec := existing[w.g.project.Id+"|"+c.Id]
		if rec == nil {
			rec = core.NewRecord(scoresCol)
			rec.Set("project", w.g.project.Id)
			rec.Set("component", c.Id)
		}
		if w.g.value != "" {
			rec.Set("value", w.g.value)
		}
		rec.Set("comments", w.comments)
		if err := app.Save(rec); err != nil {
			return res, fmt.Errorf("save %s: %w", w.g.code+" "+w.g.cName, err)
		}
	}
	res.Committed = true
	return res, nil
}

// projectRefColumns are reference columns of the wide project sheet, ignored on
// import. ("name" is not: a non-empty cell renames the project.)
var projectRefColumns = map[string]bool{"members": true}

const commentSuffix = " comment"

// projectWideToLong turns the wide sheet (project + one column per component,
// optional "<component> comment" columns with one comment per line) into
// long rows, plus project renames from the "name" column. Empty cells produce
// nothing, so they never change anything.
func projectWideToLong(assessment string, columns []string, rows []map[string]string) ([]projectImportRow, []projectRename, []string) {
	var errs []string
	hasProject := false
	nameCol := ""
	var comps []string // component names, header order
	valueCol := map[string]string{}
	commentCol := map[string]string{}
	add := func(comp string) {
		if _, ok := valueCol[comp]; ok {
			return
		}
		if _, ok := commentCol[comp]; ok {
			return
		}
		comps = append(comps, comp)
	}
	for _, raw := range columns {
		h := strings.TrimSpace(raw)
		lower := strings.ToLower(h)
		switch {
		case h == "":
		case lower == "project":
			hasProject = true
		case lower == "name":
			if nameCol != "" {
				errs = append(errs, fmt.Sprintf("column %q repeated", h))
				continue
			}
			nameCol = raw
		case projectRefColumns[lower]:
		case strings.HasSuffix(lower, commentSuffix) && len(h) > len(commentSuffix):
			comp := strings.TrimSpace(h[:len(h)-len(commentSuffix)])
			if _, dup := commentCol[comp]; dup {
				errs = append(errs, fmt.Sprintf("column %q repeated", h))
				continue
			}
			add(comp)
			commentCol[comp] = raw
		default:
			if _, dup := valueCol[h]; dup {
				errs = append(errs, fmt.Sprintf("column %q repeated", h))
				continue
			}
			add(h)
			valueCol[h] = raw
		}
	}
	if !hasProject {
		errs = append(errs, `missing "project" column`)
	}
	if len(comps) == 0 && nameCol == "" {
		errs = append(errs, "no component columns")
	}
	if len(errs) > 0 {
		return nil, nil, errs
	}

	var out []projectImportRow
	var renames []projectRename
	for i, row := range rows {
		line := i + 2
		code := row["project"]
		if nameCol != "" {
			if name := strings.TrimSpace(row[nameCol]); name != "" {
				renames = append(renames, projectRename{Project: code, Name: name, Line: line})
			}
		}
		for _, comp := range comps {
			value := ""
			if col, ok := valueCol[comp]; ok {
				value = strings.TrimSpace(row[col])
			}
			var comments []string
			if col, ok := commentCol[comp]; ok {
				comments = cleanComments(strings.Split(strings.ReplaceAll(row[col], "\r\n", "\n"), "\n"))
			}
			if value == "" && len(comments) == 0 {
				continue
			}
			if len(comments) == 0 {
				comments = []string{""}
			}
			for j, c := range comments {
				r := projectImportRow{Project: code, Assessment: assessment, Component: comp, Comment: c, Line: line}
				if j == 0 {
					r.Value = value
				}
				out = append(out, r)
			}
		}
	}
	return out, renames, nil
}
