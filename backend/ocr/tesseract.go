// Package ocr runs the tesseract CLI on evaluation screenshots.
//
// It is shared by the background worker (phase 4b) and the offline tools in backend/tools, so
// both see exactly the same OCR text. Keyword scoring lives elsewhere; this package only turns an
// image into text.
package ocr

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode"
)

// Defaults used when the matching Tesseract field is empty.
const (
	DefaultLangs   = "tha+eng"
	DefaultDPI     = 300
	DefaultTimeout = 60 * time.Second
)

// Tesseract calls the tesseract binary. The zero value is not usable: build one with New.
type Tesseract struct {
	Bin         string        // absolute path to the tesseract executable
	TessdataDir string        // folder holding *.traineddata; empty = binary's built-in default
	Langs       string        // e.g. "tha+eng"
	DPI         int           // passed as --dpi (screenshots carry no DPI; avoids a stderr warning)
	Timeout     time.Duration // per image
}

// Result is the output of one OCR run.
type Result struct {
	Text     string
	Duration time.Duration
}

// New finds tesseract and its tessdata folder.
//
// bin may be empty: then $TESSERACT_PATH is used, then the pixi env next to the working
// directory (./.pixi or ../.pixi), then PATH. $TESSDATA_PREFIX, if set, wins over the
// tessdata folder detected next to the binary.
func New(bin string) (*Tesseract, error) {
	if bin == "" {
		bin = os.Getenv("TESSERACT_PATH")
	}
	if bin == "" {
		bin = findPixiBinary()
	}
	if bin == "" {
		p, err := exec.LookPath("tesseract")
		if err != nil {
			return nil, errors.New("tesseract not found: set TESSERACT_PATH or run `pixi install`")
		}
		bin = p
	}
	abs, err := filepath.Abs(bin)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(abs); err != nil {
		return nil, fmt.Errorf("tesseract binary: %w", err)
	}
	t := &Tesseract{Bin: abs, Langs: DefaultLangs, DPI: DefaultDPI, Timeout: DefaultTimeout}
	if os.Getenv("TESSDATA_PREFIX") == "" {
		t.TessdataDir = findTessdata(abs)
	}
	return t, nil
}

// findPixiBinary looks for the pixi env from pixi.toml (Windows and Linux layouts).
func findPixiBinary() string {
	name := "bin/tesseract"
	if runtime.GOOS == "windows" {
		name = "Library/bin/tesseract.exe"
	}
	for _, root := range []string{".", ".."} {
		p := filepath.Join(root, ".pixi", "envs", "default", filepath.FromSlash(name))
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// findTessdata returns <env>/share/tessdata for a conda/pixi binary at <env>/bin or
// <env>/Library/bin. The Windows build does not find it on its own when called directly.
func findTessdata(bin string) string {
	dir := filepath.Dir(bin)
	for _, up := range []string{"..", filepath.Join("..", "..")} {
		p := filepath.Join(dir, up, "share", "tessdata")
		if _, err := os.Stat(filepath.Join(p, "tha.traineddata")); err == nil {
			return filepath.Clean(p)
		}
	}
	return ""
}

// Version returns the first line of `tesseract --version`, as a startup check.
func (t *Tesseract) Version(ctx context.Context) (string, error) {
	out, err := exec.CommandContext(ctx, t.Bin, "--version").CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("tesseract --version: %w: %s", err, bytes.TrimSpace(out))
	}
	line, _, _ := strings.Cut(string(out), "\n")
	return strings.TrimSpace(line), nil
}

// Recognize runs OCR on one image file and returns its text (UTF-8).
//
// Windows tesseract fails silently on non-ASCII file names, so such files are first copied to an
// ASCII temp path.
func (t *Tesseract) Recognize(ctx context.Context, imagePath string) (Result, error) {
	path := imagePath
	if !isASCII(imagePath) {
		tmp, err := copyToTemp(imagePath)
		if err != nil {
			return Result{}, err
		}
		defer os.Remove(tmp)
		path = tmp
	}

	timeout := t.Timeout
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	args := []string{path, "stdout"}
	if t.TessdataDir != "" {
		args = append(args, "--tessdata-dir", t.TessdataDir)
	}
	langs := t.Langs
	if langs == "" {
		langs = DefaultLangs
	}
	args = append(args, "-l", langs)
	if t.DPI > 0 {
		args = append(args, "--dpi", fmt.Sprint(t.DPI))
	}

	cmd := exec.CommandContext(ctx, t.Bin, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	start := time.Now()
	err := cmd.Run()
	// Windows writes \r\n; normalize so text is identical on the Linux server.
	res := Result{Text: strings.ReplaceAll(stdout.String(), "\r\n", "\n"), Duration: time.Since(start)}
	if ctx.Err() == context.DeadlineExceeded {
		return res, fmt.Errorf("tesseract timed out after %s", timeout)
	}
	if err != nil {
		return res, fmt.Errorf("tesseract: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	// Tesseract exits 0 with empty output when it cannot load a language or read the image.
	if strings.TrimSpace(res.Text) == "" && strings.Contains(stderr.String(), "Error") {
		return res, fmt.Errorf("tesseract: %s", strings.TrimSpace(stderr.String()))
	}
	return res, nil
}

func isASCII(s string) bool {
	for _, r := range s {
		if r > unicode.MaxASCII {
			return false
		}
	}
	return true
}

func copyToTemp(src string) (string, error) {
	in, err := os.Open(src)
	if err != nil {
		return "", err
	}
	defer in.Close()
	ext := filepath.Ext(src)
	if !isASCII(ext) {
		ext = ""
	}
	out, err := os.CreateTemp("", "ocr-*"+ext)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(out.Name())
		return "", err
	}
	if err := out.Close(); err != nil {
		os.Remove(out.Name())
		return "", err
	}
	return out.Name(), nil
}
