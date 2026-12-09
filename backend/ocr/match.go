package ocr

import (
	"strings"
	"unicode"
)

// Slot values, as stored in evaluations.slot.
const (
	SlotCourse = "course"
	SlotNR     = "NR"
	SlotAC     = "AC"
	SlotSR     = "SR"
)

// Slots lists all slots in display order.
var Slots = []string{SlotCourse, SlotNR, SlotAC, SlotSR}

// MinSim is the similarity below which a keyword counts as not found (0). It keeps random text
// from adding up: 0.7 allows 1 wrong rune in a 4–6 rune keyword, 2 in a 7–9 rune keyword.
const MinSim = 0.7

// Keyword is one string to look for. Exact keywords (course codes) must appear as-is:
// the course page also lists 255215, which is one edit from 255217.
type Keyword struct {
	Text  string
	Exact bool
}

// Group is a set of alternative keywords: its similarity is the best of them.
type Group struct {
	Name     string
	Weight   float64
	Keywords []Keyword
}

// Rule is how one slot is scored: the weighted mean of its groups' similarities, 0–100.
type Rule []Group

var statusGroup = Group{Name: "status", Weight: 1, Keywords: []Keyword{
	{Text: "ประเมินแล้ว"},
	{Text: "COMPLETE"}, // English UI
}}

// Rules holds the scoring rule for each slot.
var Rules = map[string]Rule{
	SlotCourse: {
		{Name: "code", Weight: 3, Keywords: []Keyword{
			{Text: "255217", Exact: true},
			// Cropped screenshots sometimes cut off the code column. The name is long and unique,
			// so fuzzy matching is safe here.
			{Text: "Production Supporting Systems in Factories"},
		}},
		statusGroup,
	},
	SlotNR: {
		{Name: "name", Weight: 3, Keywords: []Keyword{
			{Text: "นิรันดร์"}, {Text: "พิสุทธอานนท์"}, {Text: "NIRAND"}, {Text: "PISUTHA"},
		}},
		statusGroup,
	},
	SlotAC: {
		{Name: "name", Weight: 3, Keywords: []Keyword{
			{Text: "อนิรุท"}, {Text: "ไชยจารุวณิช"}, {Text: "ANIRUT"}, {Text: "CHAIJARUWANICH"},
		}},
		statusGroup,
	},
	SlotSR: {
		{Name: "name", Weight: 3, Keywords: []Keyword{
			{Text: "ศักดิ์เกษม"}, {Text: "ระมิงค์วงศ์"}, {Text: "SAKGASEM"}, {Text: "RAMINGWONG"},
		}},
		statusGroup,
	},
}

// GroupResult is how one group matched.
type GroupResult struct {
	Name    string  `json:"name"`
	Sim     float64 `json:"sim"`     // 0–1, after MinSim
	Keyword string  `json:"keyword"` // best keyword ("" if none reached MinSim)
	Found   string  `json:"found"`   // the text it matched, for the review screen
}

// MatchResult is the score of one image for one slot.
type MatchResult struct {
	Score  float64       `json:"score"` // 0–100
	Groups []GroupResult `json:"groups"`
}

// Score scores OCR text against a slot's rule. An unknown slot scores 0.
func Score(slot, text string) MatchResult {
	rule := Rules[slot]
	norm := Normalize(text)
	var res MatchResult
	var sum, total float64
	for _, g := range rule {
		gr := GroupResult{Name: g.Name}
		for _, k := range g.Keywords {
			kw := Normalize(k.Text)
			sim, start, end := Similarity(kw, norm)
			if k.Exact && sim < 1 {
				sim = 0
			}
			if sim < MinSim {
				sim = 0
			}
			if sim > gr.Sim {
				gr.Sim, gr.Keyword, gr.Found = sim, k.Text, string(norm[start:end])
			}
		}
		sum += g.Weight * gr.Sim
		total += g.Weight
		res.Groups = append(res.Groups, gr)
	}
	if total > 0 {
		res.Score = 100 * sum / total
	}
	return res
}

// Normalize prepares OCR text and keywords for matching: uppercase, no whitespace or zero-width
// characters (OCR puts spaces inside Thai words and splits names across lines), and the two-rune
// sara am (nikhahit + sara aa) folded into ำ.
func Normalize(s string) []rune {
	s = strings.ReplaceAll(s, "ํา", "ำ")
	out := make([]rune, 0, len(s)/2)
	for _, r := range s {
		if unicode.IsSpace(r) || r == 0x200b || r == 0x200c || r == 0x200d || r == 0xfeff {
			continue
		}
		out = append(out, unicode.ToUpper(r))
	}
	return out
}

// Similarity finds where kw best matches a substring of text, by edit distance
// (Levenshtein, but a match may start and end anywhere in text). It returns
// 1 - distance/len(kw), clipped at 0, and the matched range text[start:end].
// Both inputs are runes, so a wrong Thai tone mark costs exactly 1.
func Similarity(kw, text []rune) (sim float64, start, end int) {
	m := len(kw)
	if m == 0 || len(text) == 0 {
		return 0, 0, 0
	}
	// dist[i] = edits to match kw[:i] ending at the current text position;
	// from[i] = text index where that match starts.
	prev, cur := make([]int, m+1), make([]int, m+1)
	prevFrom, curFrom := make([]int, m+1), make([]int, m+1)
	for i := range prev {
		prev[i] = i
	}
	best := m + 1
	for j, c := range text {
		cur[0], curFrom[0] = 0, j+1 // empty prefix: a match may start after c
		for i := 1; i <= m; i++ {
			cost := 1
			if kw[i-1] == c {
				cost = 0
			}
			// substitute/match, skip a text rune, skip a keyword rune
			d, f := prev[i-1]+cost, prevFrom[i-1]
			if i == 1 {
				f = j
			}
			if prev[i]+1 < d {
				d, f = prev[i]+1, prevFrom[i]
			}
			if cur[i-1]+1 < d {
				d, f = cur[i-1]+1, curFrom[i-1]
			}
			cur[i], curFrom[i] = d, f
		}
		if cur[m] < best {
			best, start, end = cur[m], curFrom[m], j+1
		}
		prev, cur = cur, prev
		prevFrom, curFrom = curFrom, prevFrom
	}
	sim = 1 - float64(best)/float64(m)
	if sim < 0 {
		sim = 0
	}
	if start > end {
		start = end
	}
	return sim, start, end
}
