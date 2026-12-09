// Command ocrdump runs tesseract on last year's evaluation screenshots and writes the raw OCR text
// to one JSON file, so keyword matching can be tuned without running OCR again.
//
// Input is the folder made by tools/prepdata: <src>/{Course,NR,AC,SR}/<student_id>.jpg.
// Output is a JSON array sorted by type then file:
//
//	[{"file": "NR/650610748.jpg", "type": "NR", "student_id": "650610748",
//	  "text": "...", "ms": 612, "error": ""}, ...]
//
// type is COURSE, NR, AC or SR. OCR uses the same ocr package as the server worker.
//
// Usage (from backend/):
//
//	go run ./tools/ocrdump [-src ../prototype/data_2025] [-out ../prototype/ocr_2025.json]
//	                       [-workers 4] [-tesseract path] [-limit 0]
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"cms_prodsup_backend/ocr"
)

// slot folder -> type
var slotTypes = []struct{ dir, typ string }{
	{"Course", "COURSE"},
	{"NR", "NR"},
	{"AC", "AC"},
	{"SR", "SR"},
}

type item struct {
	File      string `json:"file"` // relative to src, forward slashes
	Type      string `json:"type"`
	StudentID string `json:"student_id"`
	Text      string `json:"text"`
	Ms        int64  `json:"ms"`
	Error     string `json:"error,omitempty"`
}

func main() {
	src := flag.String("src", "../prototype/data_2025", "folder with Course/NR/AC/SR subfolders")
	out := flag.String("out", "../prototype/ocr_2025.json", "output JSON file")
	workers := flag.Int("workers", max(1, runtime.NumCPU()/2), "parallel tesseract processes")
	bin := flag.String("tesseract", "", "tesseract binary (default: $TESSERACT_PATH, pixi env, PATH)")
	limit := flag.Int("limit", 0, "only the first N images per type (0 = all), for quick tests")
	flag.Parse()

	t, err := ocr.New(*bin)
	if err != nil {
		log.Fatal(err)
	}
	ver, err := t.Version(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("%s (%s), tessdata=%q, langs=%s, workers=%d", ver, t.Bin, t.TessdataDir, t.Langs, *workers)

	var items []*item
	for _, s := range slotTypes {
		files, err := filepath.Glob(filepath.Join(*src, s.dir, "*.jpg"))
		if err != nil {
			log.Fatal(err)
		}
		sort.Strings(files)
		if *limit > 0 && len(files) > *limit {
			files = files[:*limit]
		}
		for _, f := range files {
			name := filepath.Base(f)
			items = append(items, &item{
				File:      s.dir + "/" + name,
				Type:      s.typ,
				StudentID: strings.TrimSuffix(name, filepath.Ext(name)),
			})
		}
	}
	if len(items) == 0 {
		log.Fatalf("no images found under %s", *src)
	}

	jobs := make(chan *item)
	var wg sync.WaitGroup
	var done, failed atomic.Int32
	start := time.Now()
	for range *workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for it := range jobs {
				res, err := t.Recognize(context.Background(), filepath.Join(*src, filepath.FromSlash(it.File)))
				it.Text, it.Ms = res.Text, res.Duration.Milliseconds()
				if err != nil {
					it.Error = err.Error()
					failed.Add(1)
				}
				if n := done.Add(1); n%50 == 0 || int(n) == len(items) {
					log.Printf("%d/%d done (%d errors)", n, len(items), failed.Load())
				}
			}
		}()
	}
	for _, it := range items {
		jobs <- it
	}
	close(jobs)
	wg.Wait()

	if err := writeJSON(*out, items); err != nil {
		log.Fatal(err)
	}
	var total int64
	for _, it := range items {
		total += it.Ms
	}
	fmt.Printf("wrote %d results to %s in %s (avg %d ms/image, %d errors)\n",
		len(items), *out, time.Since(start).Round(time.Second), total/int64(len(items)), failed.Load())
}

func writeJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	enc := json.NewEncoder(f)
	enc.SetEscapeHTML(false) // keep OCR text readable
	enc.SetIndent("", "  ")
	if err := enc.Encode(v); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
