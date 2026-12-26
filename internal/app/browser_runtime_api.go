package app

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/jenksed/yourmove-go/internal/application/browser/chromium"
)

func (a *App) browserRuntimeStatusAPI(w http.ResponseWriter, r *http.Request) {
	state := chromium.BrowserProvisionState()
	if a.browsers.embedded != nil {
		state.Phase = "ready"
		state.Message = "YourMove’s embedded browser is ready."
	} else if chromium.ManagedRuntimeAvailable() {
		state.Phase = "ready"
		state.Message = "YourMove browser is ready."
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(struct {
		chromium.ProvisionState
		Embedded bool `json:"embedded"`
	}{state, a.browsers.embedded != nil})
}
func (a *App) browserRuntimeInstallAPI(w http.ResponseWriter, r *http.Request) {
	if a.browsers.embedded != nil {
		writeResumeError(w, http.StatusConflict, "Electron supplies the browser runtime")
		return
	}
	if err := chromium.StartBrowserProvision(context.Background()); err != nil {
		writeResumeError(w, http.StatusConflict, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(chromium.BrowserProvisionState())
}
