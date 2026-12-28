package chromium

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

type ProvisionState struct {
	Phase    string `json:"phase"`
	Message  string `json:"message"`
	Version  string `json:"version,omitempty"`
	Progress int64  `json:"progress"`
	Total    int64  `json:"total"`
}

var provision = struct {
	sync.Mutex
	state ProvisionState
}{state: ProvisionState{Phase: "missing", Message: "YourMove browser is not installed."}}

func BrowserProvisionState() ProvisionState {
	provision.Lock()
	defer provision.Unlock()
	return provision.state
}
func StartBrowserProvision(ctx context.Context) error {
	provision.Lock()
	if provision.state.Phase == "downloading" || provision.state.Phase == "installing" {
		provision.Unlock()
		return errors.New("Browser setup is already running")
	}
	provision.state = ProvisionState{Phase: "downloading", Message: "Checking for a supported browser…"}
	provision.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	go func() { defer cancel(); provisionBrowser(ctx) }()
	return nil
}
func provisionBrowser(ctx context.Context) {
	set := func(s ProvisionState) { provision.Lock(); provision.state = s; provision.Unlock() }
	defer func() {
		if v := recover(); v != nil {
			set(ProvisionState{Phase: "failed", Message: fmt.Sprint(v)})
		}
	}()
	if runtime.GOOS != "darwin" {
		set(ProvisionState{Phase: "failed", Message: "Browser setup is currently available on macOS only."})
		return
	}
	arch := "mac-arm64"
	if runtime.GOARCH == "amd64" {
		arch = "mac-x64"
	}
	var latest struct {
		Channels map[string]struct {
			Version   string `json:"version"`
			Downloads map[string][]struct {
				Platform string `json:"platform"`
				URL      string `json:"url"`
			} `json:"downloads"`
		} `json:"channels"`
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		set(ProvisionState{Phase: "failed", Message: "Could not check the official Chrome for Testing release: " + err.Error()})
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&latest) != nil {
		set(ProvisionState{Phase: "failed", Message: "Could not read the official browser release information."})
		return
	}
	stable := latest.Channels["Stable"]
	downloads := stable.Downloads["chrome"]
	var source string
	for _, d := range downloads {
		if d.Platform == arch {
			source = d.URL
			break
		}
	}
	if source == "" {
		set(ProvisionState{Phase: "failed", Message: "No stable browser build is available for this Mac."})
		return
	}
	home, _ := os.UserHomeDir()
	root := os.Getenv("YOURMOVE_BROWSER_HOME")
	if root == "" {
		root = filepath.Join(home, "Library", "Application Support", "YourMove", "BrowserRuntime")
	}
	if !filepath.IsAbs(root) {
		set(ProvisionState{Phase: "failed", Message: "Browser runtime location must be absolute."})
		return
	}
	if err = os.MkdirAll(root, 0700); err != nil {
		set(ProvisionState{Phase: "failed", Message: "Could not prepare YourMove browser folder: " + err.Error()})
		return
	}
	set(ProvisionState{Phase: "downloading", Message: "Downloading Chrome for Testing " + stable.Version + " from Google…", Version: stable.Version})
	req, _ = http.NewRequestWithContext(ctx, http.MethodGet, source, nil)
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		set(ProvisionState{Phase: "failed", Message: "Browser download failed: " + err.Error()})
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		set(ProvisionState{Phase: "failed", Message: fmt.Sprintf("Browser download failed (HTTP %d).", res.StatusCode)})
		return
	}
	zipPath := filepath.Join(root, "chrome-download.zip")
	f, err := os.OpenFile(zipPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		set(ProvisionState{Phase: "failed", Message: "Could not create browser download: " + err.Error()})
		return
	}
	buf := make([]byte, 128*1024)
	var done int64
	for {
		n, e := res.Body.Read(buf)
		if n > 0 {
			if _, err = f.Write(buf[:n]); err != nil {
				break
			}
			done += int64(n)
			set(ProvisionState{Phase: "downloading", Message: "Downloading Chrome for Testing…", Version: stable.Version, Progress: done, Total: res.ContentLength})
		}
		if e == io.EOF {
			break
		}
		if e != nil {
			err = e
			break
		}
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(zipPath)
		set(ProvisionState{Phase: "failed", Message: "Browser download was interrupted. Choose Install to retry."})
		return
	}
	set(ProvisionState{Phase: "installing", Message: "Installing the YourMove browser…", Version: stable.Version, Progress: done, Total: done})
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		_ = os.Remove(zipPath)
		set(ProvisionState{Phase: "failed", Message: "Downloaded browser archive is invalid. Choose Install to retry."})
		return
	}
	defer zr.Close()
	stage := filepath.Join(root, ".installing")
	_ = os.RemoveAll(stage)
	if err = os.Mkdir(stage, 0700); err != nil {
		set(ProvisionState{Phase: "failed", Message: "Could not prepare browser installation."})
		return
	}
	for _, z := range zr.File {
		name := filepath.Clean(z.Name)
		if strings.HasPrefix(name, "..") || filepath.IsAbs(name) {
			err = errors.New("unsafe path in browser archive")
			break
		}
		dst := filepath.Join(stage, name)
		if z.FileInfo().IsDir() {
			err = os.MkdirAll(dst, 0700)
		} else {
			if err = os.MkdirAll(filepath.Dir(dst), 0700); err == nil {
				var in io.ReadCloser
				in, err = z.Open()
				if err == nil {
					mode := os.FileMode(0600)
					if z.Mode()&0111 != 0 {
						mode = 0700
					}
					var out *os.File
					out, err = os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, mode)
					if err == nil {
						_, err = io.Copy(out, in)
						if e := out.Close(); err == nil {
							err = e
						}
					}
					_ = in.Close()
				}
			}
		}
		if err != nil {
			break
		}
	}
	_ = os.Remove(zipPath)
	if err != nil {
		_ = os.RemoveAll(stage)
		set(ProvisionState{Phase: "failed", Message: "Could not install browser files: " + err.Error()})
		return
	}
	if err = os.Rename(stage, filepath.Join(root, "chromium-"+stable.Version)); err != nil {
		_ = os.RemoveAll(stage)
		set(ProvisionState{Phase: "failed", Message: "Could not activate installed browser: " + err.Error()})
		return
	}
	set(ProvisionState{Phase: "ready", Message: "YourMove browser is ready.", Version: stable.Version, Progress: 1, Total: 1})
}
