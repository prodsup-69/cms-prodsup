// Command ocrscore scores the OCR text from tools/ocrdump with the keyword rules in package ocr,
// to tune them without running tesseract again.
//
// All 2025 images were accepted evidence, so an image scoring below the threshold for its own
// slot is a false negative. Scoring each image against the other slots (cross matrix) hints at
// false positives, but many students uploaded one screenshot listing all three instructors, so
// a high cross score is not always wrong; Course images against NR/AC/SR are the cleanest check.
//
// Usage (from backend/):
//
//	go run ./tools/ocrscore [-in ../prototype/ocr_2025.json] [-threshold 60] [-fails 20]
//	                        [-csv ../prototype/ocr_2025_scores.csv]
//	                        [-review ../prototype/ocr_review] [-src ../prototype/data_2025]
//
// -review copies every image below the threshold to <dir>/<slot>/<score>_<student>.jpg with a
// .txt next to it (score, what each keyword group matched, OCR text). The folder is emptied and
// refilled on each run; to be safe it is only emptied if this tool created it (.ocrreview marker).
package main

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"cms_prodsup_backend/ocr"
)

type item struct {
	File  string `json:"file"`
	Type  string `json:"type"`
	Text  string `json:"text"`
	Error string `json:"error"`
}

// ocrdump type -> slot
var typeSlot = map[string]string{"COURSE": ocr.SlotCourse, "NR": ocr.SlotNR, "AC": ocr.SlotAC, "SR": ocr.SlotSR}

type scored struct {
	item
	slot string
	res  ocr.MatchResult
}

func main() {
	in := flag.String("in", "../prototype/ocr_2025.json", "output of tools/ocrdump")
	threshold := flag.Float64("threshold", 60, "score needed for auto-approve")
	fails := flag.Int("fails", 20, "list at most N images below threshold per slot (-1 = all)")
	csvOut := flag.String("csv", "", "also write per-image scores to this CSV file")
	review := flag.String("review", "", "copy images below threshold (+ .txt details) to this folder")
	src := flag.String("src", "../prototype/data_2025", "image folder that ocrdump read (for -review)")
	flag.Parse()

	b, err := os.ReadFile(*in)
	if err != nil {
		log.Fatal(err)
	}
	var items []item
	if err := json.Unmarshal(b, &items); err != nil {
		log.Fatal(err)
	}

	bySlot := map[string][]scored{}
	for _, it := range items {
		slot, ok := typeSlot[it.Type]
		if !ok {
			log.Fatalf("%s: unknown type %q", it.File, it.Type)
		}
		bySlot[slot] = append(bySlot[slot], scored{it, slot, ocr.Score(slot, it.Text)})
	}

	fmt.Printf("threshold %.0f, MinSim %.2f, %d images\n\n", *threshold, ocr.MinSim, len(items))

	// 1. Own-slot summary.
	fmt.Println("== Own slot (all should pass) ==")
	fmt.Printf("%-7s %4s %6s %7s  %-5s %-5s %-5s  %s\n", "slot", "n", "pass", "pass%", "min", "p10", "p50", "groups: exact / fuzzy / missing")
	for _, slot := range ocr.Slots {
		rows := bySlot[slot]
		scores := make([]float64, len(rows))
		pass := 0
		for i, r := range rows {
			scores[i] = r.res.Score
			if r.res.Score >= *threshold {
				pass++
			}
		}
		sort.Float64s(scores)
		var groups []string
		for gi, g := range ocr.Rules[slot] {
			var exact, fuzzy, miss int
			for _, r := range rows {
				switch sim := r.res.Groups[gi].Sim; {
				case sim == 1:
					exact++
				case sim > 0:
					fuzzy++
				default:
					miss++
				}
			}
			groups = append(groups, fmt.Sprintf("%s %d/%d/%d", g.Name, exact, fuzzy, miss))
		}
		fmt.Printf("%-7s %4d %6d %6.1f%%  %-5.0f %-5.0f %-5.0f  %s\n", slot, len(rows), pass,
			pct(pass, len(rows)), pctl(scores, 0), pctl(scores, 0.1), pctl(scores, 0.5), strings.Join(groups, ", "))
	}

	// 2. Score distribution.
	fmt.Println("\n== Score histogram (own slot) ==")
	edges := []float64{0, 1, 25, 50, 60, 75, 90, 100.0001}
	fmt.Printf("%-7s", "slot")
	for i := 0; i < len(edges)-1; i++ {
		fmt.Printf(" %8s", fmt.Sprintf("%.0f-%.0f", edges[i], min(edges[i+1], 100)))
	}
	fmt.Println()
	for _, slot := range ocr.Slots {
		fmt.Printf("%-7s", slot)
		for i := 0; i < len(edges)-1; i++ {
			n := 0
			for _, r := range bySlot[slot] {
				if r.res.Score >= edges[i] && r.res.Score < edges[i+1] {
					n++
				}
			}
			fmt.Printf(" %8d", n)
		}
		fmt.Println()
	}

	// 3. Cross matrix: images of one type scored against every slot.
	fmt.Println("\n== Cross matrix: % of images (row) passing slot rule (column) ==")
	fmt.Printf("%-7s", "images")
	for _, slot := range ocr.Slots {
		fmt.Printf(" %7s", slot)
	}
	fmt.Println()
	for _, from := range ocr.Slots {
		fmt.Printf("%-7s", from)
		for _, slot := range ocr.Slots {
			pass := 0
			for _, r := range bySlot[from] {
				if ocr.Score(slot, r.Text).Score >= *threshold {
					pass++
				}
			}
			fmt.Printf(" %6.1f%%", pct(pass, len(bySlot[from])))
		}
		fmt.Println()
	}

	// 4. False negatives.
	if *fails != 0 {
		fmt.Println("\n== Below threshold (own slot) ==")
		for _, slot := range ocr.Slots {
			var low []scored
			for _, r := range bySlot[slot] {
				if r.res.Score < *threshold {
					low = append(low, r)
				}
			}
			sort.Slice(low, func(i, j int) bool { return low[i].res.Score > low[j].res.Score })
			for i, r := range low {
				if *fails > 0 && i >= *fails {
					fmt.Printf("  ... %d more\n", len(low)-i)
					break
				}
				fmt.Printf("  %-22s %5.1f  %s", r.File, r.res.Score, describe(r.res))
				if r.Error != "" {
					fmt.Printf("  ERROR: %s", r.Error)
				} else if strings.TrimSpace(r.Text) == "" {
					fmt.Print("  (empty OCR text)")
				}
				fmt.Println()
			}
		}
	}

	if *csvOut != "" {
		if err := writeCSV(*csvOut, bySlot); err != nil {
			log.Fatal(err)
		}
		fmt.Printf("\nwrote %s\n", *csvOut)
	}

	if *review != "" {
		n, err := writeReview(*review, *src, *threshold, bySlot)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("\ncopied %d images below %.0f to %s\n", n, *threshold, *review)
	}
}

func describe(r ocr.MatchResult) string {
	var parts []string
	for _, g := range r.Groups {
		if g.Sim == 0 {
			parts = append(parts, g.Name+"=-")
		} else {
			parts = append(parts, fmt.Sprintf("%s=%.2f %s~%q", g.Name, g.Sim, g.Keyword, g.Found))
		}
	}
	return strings.Join(parts, "  ")
}

const reviewMarker = ".ocrreview"

// writeReview empties dir (only if it is missing, empty or has our marker) and copies every
// own-slot image below threshold into dir/<slot>/, with a .txt of the match details.
func writeReview(dir, src string, threshold float64, bySlot map[string][]scored) (int, error) {
	if err := resetReviewDir(dir); err != nil {
		return 0, err
	}
	n := 0
	for _, slot := range ocr.Slots {
		for _, r := range bySlot[slot] {
			if r.res.Score >= threshold {
				continue
			}
			sub := filepath.Join(dir, slot)
			if err := os.MkdirAll(sub, 0o755); err != nil {
				return n, err
			}
			name := filepath.Base(r.File)
			base := fmt.Sprintf("%03.0f_%s", r.res.Score, strings.TrimSuffix(name, filepath.Ext(name)))
			img, err := os.ReadFile(filepath.Join(src, filepath.FromSlash(r.File)))
			if err != nil {
				return n, err
			}
			if err := os.WriteFile(filepath.Join(sub, base+filepath.Ext(name)), img, 0o644); err != nil {
				return n, err
			}
			if err := os.WriteFile(filepath.Join(sub, base+".txt"), []byte(reviewText(r)), 0o644); err != nil {
				return n, err
			}
			n++
		}
	}
	return n, nil
}

func resetReviewDir(dir string) error {
	entries, err := os.ReadDir(dir)
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		return err
	case len(entries) > 0:
		if _, err := os.Stat(filepath.Join(dir, reviewMarker)); err != nil {
			return fmt.Errorf("%s is not empty and was not made by ocrscore (no %s): refusing to clear it", dir, reviewMarker)
		}
		if err := os.RemoveAll(dir); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, reviewMarker), []byte("made by tools/ocrscore -review; emptied on each run\n"), 0o644)
}

func reviewText(r scored) string {
	var b strings.Builder
	fmt.Fprintf(&b, "file:  %s\nslot:  %s\nscore: %.1f\n\n", r.File, r.slot, r.res.Score)
	for i, g := range ocr.Rules[r.slot] {
		gr := r.res.Groups[i]
		var kws []string
		for _, k := range g.Keywords {
			kws = append(kws, k.Text)
		}
		fmt.Fprintf(&b, "%s (weight %.0f): ", g.Name, g.Weight)
		if gr.Sim == 0 {
			fmt.Fprintf(&b, "not found\n")
		} else {
			fmt.Fprintf(&b, "%.2f  %s ~ %q\n", gr.Sim, gr.Keyword, gr.Found)
		}
		fmt.Fprintf(&b, "  keywords: %s\n", strings.Join(kws, ", "))
	}
	if r.Error != "" {
		fmt.Fprintf(&b, "\nOCR ERROR: %s\n", r.Error)
	}
	fmt.Fprintf(&b, "\n--- OCR text ---\n%s", r.Text)
	return b.String()
}

func writeCSV(path string, bySlot map[string][]scored) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	f.Write([]byte{0xef, 0xbb, 0xbf}) // BOM, so Excel opens Thai as UTF-8
	w := csv.NewWriter(f)
	w.Write([]string{"file", "slot", "score", "group1", "sim1", "found1", "group2", "sim2", "found2"})
	for _, slot := range ocr.Slots {
		for _, r := range bySlot[slot] {
			row := []string{r.File, slot, fmt.Sprintf("%.1f", r.res.Score)}
			for _, g := range r.res.Groups {
				row = append(row, g.Name, fmt.Sprintf("%.2f", g.Sim), g.Found)
			}
			w.Write(row)
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

func pct(n, total int) float64 {
	if total == 0 {
		return 0
	}
	return 100 * float64(n) / float64(total)
}

// pctl returns the p-quantile of sorted values (nearest rank).
func pctl(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	return sorted[int(p*float64(len(sorted)-1))]
}
