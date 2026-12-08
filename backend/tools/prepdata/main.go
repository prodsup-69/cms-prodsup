// Command prepdata prepares last year's instructor-evaluation screenshots for OCR testing.
//
// It takes the 2025 PocketBase backup (uploads/users CSV exports + storage folder), keeps the last
// upload per student and slot, resizes it to <= 1600 px on the long edge (white background for
// transparency) and writes JPEG q85 to <dst>/{Course,NR,AC,SR}/<student_id>.jpg plus manifest.csv.
// Uploads from accounts without a student_id (admin/test) are skipped.
//
// Usage (from backend/):
//
//	go run ./tools/prepdata [-src ../prototype/_backup_production_2025] [-dst ../prototype/data_2025]
package main

import (
	"encoding/csv"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
	"sort"
	"strings"

	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const maxEdge = 1600

func readCSV(p string) []map[string]string {
	f, err := os.Open(p)
	must(err)
	defer f.Close()
	r := csv.NewReader(f)
	r.LazyQuotes = true
	rows, err := r.ReadAll()
	must(err)
	h := rows[0]
	h[0] = strings.TrimPrefix(h[0], "\ufeff")
	var out []map[string]string
	for _, row := range rows[1:] {
		m := map[string]string{}
		for i, k := range h {
			m[k] = row[i]
		}
		out = append(out, m)
	}
	return out
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	srcFlag := flag.String("src", "../prototype/_backup_production_2025", "2025 backup folder")
	dstFlag := flag.String("dst", "../prototype/data_2025", "output folder")
	flag.Parse()
	src, dst := *srcFlag, *dstFlag
	uploads := readCSV(filepath.Join(src, "uploads_202604080751.csv"))
	users := readCSV(filepath.Join(src, "users_202604080751.csv"))
	sid := map[string]string{}
	for _, u := range users {
		sid[u["id"]] = u["student_id"]
	}
	slots := map[string]string{"course": "Course", "nr": "NR", "ac": "AC", "sr": "SR"}

	type key struct{ user, task string }
	last := map[key]map[string]string{}
	count := map[key]int{}
	skipped := map[string]int{}
	for _, u := range uploads {
		if sid[u["user"]] == "" {
			skipped[u["user"]]++
			continue
		}
		k := key{u["user"], u["task"]}
		count[k]++
		if p, ok := last[k]; !ok || u["created"] > p["created"] {
			last[k] = u
		}
	}
	fmt.Println("skipped (no student_id):", skipped)

	for _, s := range slots {
		must(os.MkdirAll(filepath.Join(dst, s), 0o755))
	}
	keys := make([]key, 0, len(last))
	for k := range last {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].task != keys[j].task {
			return keys[i].task < keys[j].task
		}
		return sid[keys[i].user] < sid[keys[j].user]
	})

	mf, err := os.Create(filepath.Join(dst, "manifest.csv"))
	must(err)
	defer mf.Close()
	mf.WriteString("\ufeff")
	w := csv.NewWriter(mf)
	defer w.Flush()
	w.Write([]string{"file", "student_id", "slot", "attempts_2025", "score_2025", "original_name", "uploaded_2025", "orig_w", "orig_h", "out_w", "out_h", "orig_kb", "out_kb"})

	var inTotal, outTotal int64
	per := map[string]int{}
	for _, k := range keys {
		u := last[k]
		slot, ok := slots[k.task]
		if !ok {
			fmt.Println("unknown task", k.task)
			continue
		}
		in := filepath.Join(src, "backend/pb_data/storage/pbc_548313937", u["id"], u["image"])
		f, err := os.Open(in)
		must(err)
		img, _, err := image.Decode(f)
		f.Close()
		if err != nil {
			fmt.Println("DECODE FAIL", in, err)
			continue
		}
		b := img.Bounds()
		ow, oh := b.Dx(), b.Dy()
		nw, nh := ow, oh
		if m := max(ow, oh); m > maxEdge {
			nw, nh = ow*maxEdge/m, oh*maxEdge/m
		}
		out := image.NewRGBA(image.Rect(0, 0, nw, nh))
		xdraw.Draw(out, out.Bounds(), &image.Uniform{color.White}, image.Point{}, xdraw.Src) // flatten transparency on white
		xdraw.CatmullRom.Scale(out, out.Bounds(), img, b, xdraw.Over, nil)

		rel := filepath.ToSlash(filepath.Join(slot, sid[k.user]+".jpg"))
		op := filepath.Join(dst, rel)
		of, err := os.Create(op)
		must(err)
		must(jpeg.Encode(of, out, &jpeg.Options{Quality: 85}))
		of.Close()
		is, _ := os.Stat(in)
		osz, _ := os.Stat(op)
		inTotal += is.Size()
		outTotal += osz.Size()
		per[slot]++
		w.Write([]string{rel, sid[k.user], slot, fmt.Sprint(count[k]), u["weighted_score"], u["image"], u["created"],
			fmt.Sprint(ow), fmt.Sprint(oh), fmt.Sprint(nw), fmt.Sprint(nh), fmt.Sprint(is.Size() / 1024), fmt.Sprint(osz.Size() / 1024)})
	}
	fmt.Println("written per slot:", per)
	fmt.Printf("source %.1f MB -> output %.1f MB\n", float64(inTotal)/1e6, float64(outTotal)/1e6)
}
