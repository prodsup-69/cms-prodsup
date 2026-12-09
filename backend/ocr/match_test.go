package ocr

import (
	"math"
	"testing"
)

func TestSimilarity(t *testing.T) {
	tests := []struct {
		kw, text string
		want     float64
		found    string
	}{
		{"นิรันดร์", "อาจารย์ นิรันดร์ พิสุทธอานนท์", 1, "นิรันดร์"},
		{"นิรันดร์", "อาจารย์ นิรันตร์ พิสุทธอานนท์", 7.0 / 8, "นิรันตร์"},
		{"นิรันดร์", "นิ รัน ดร์", 1, "นิรันดร์"}, // spaces removed
		{"PISUTHA", "(NIRAND PISUTHA-\nARNOND)", 1, "PISUTHA"},
		{"NIRAND", "nirand", 1, "NIRAND"},
		{"255217", "255215 Modern", 5.0 / 6, "25521"}, // tie: deleting "7" = substituting it
		{"อนิรุท", "", 0, ""},
		{"ประเมินแล้ว", "ประเมินแล้ว", 1, "ประเมินแล้ว"},
		{"ประเมินแล้ว", "ประเมนแลว", 9.0 / 11, "ประเมนแลว"}, // dropped vowel + tone mark
		{"น้ำ", "น้ํา", 1, "น้ำ"},                           // sara am written as two runes
	}
	for _, tc := range tests {
		kw, text := Normalize(tc.kw), Normalize(tc.text)
		sim, s, e := Similarity(kw, text)
		if math.Abs(sim-tc.want) > 1e-9 {
			t.Errorf("Similarity(%q, %q) = %v, want %v", tc.kw, tc.text, sim, tc.want)
		}
		if got := string(text[s:e]); got != tc.found {
			t.Errorf("Similarity(%q, %q) found %q, want %q", tc.kw, tc.text, got, tc.found)
		}
	}
}

func TestScore(t *testing.T) {
	text := "255215 Modern\n255217 Production Supporting  ✓ ประเมินแล้ว\nนิรันตร์ พิสุทธอานนท์ (NIRAND PISUTHA-\nARNOND)"
	if r := Score(SlotCourse, text); r.Score != 100 {
		t.Errorf("course = %+v, want 100", r)
	}
	if r := Score(SlotNR, text); r.Score != 100 {
		t.Errorf("NR = %+v, want 100", r)
	}
	if r := Score(SlotAC, text); r.Score >= 60 {
		t.Errorf("AC = %+v, want < 60", r)
	}
	// Course code must be exact: 255215 alone does not count.
	if r := Score(SlotCourse, "255215 ประเมินแล้ว"); r.Groups[0].Sim != 0 {
		t.Errorf("course code fuzzy-matched: %+v", r)
	}
	if r := Score("XX", text); r.Score != 0 {
		t.Errorf("unknown slot = %+v", r)
	}
}
