package chromium

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/coder/websocket"
	"github.com/jenksed/yourmove-go/internal/application/browser"
)

// EmbeddedCall sends one request over a private host connection.
type EmbeddedCall func(context.Context, int64, string, string, string, any) (json.RawMessage, error)

func ConnectEmbedded(ctx context.Context, jobID int64, posting string, call EmbeddedCall) (*Session, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	s := &Session{postingURL: posting, embedded: call, jobID: jobID}
	if _, err := s.target(ctx); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Session) embeddedTarget(ctx context.Context) (target, error) {
	raw, err := s.embedded(ctx, s.jobID, s.postingURL, "", "target", nil)
	if err != nil {
		return target{}, err
	}
	var page struct {
		URL   string
		Token string
	}
	if json.Unmarshal(raw, &page) != nil || page.Token == "" || !browser.OwnsPostingURL(s.postingURL, page.URL) {
		return target{}, ErrNoMatchingTab
	}
	return target{URL: page.URL, token: page.Token}, nil
}

type cdpWire interface {
	Write(context.Context, websocket.MessageType, []byte) error
	Read(context.Context) (websocket.MessageType, []byte, error)
	Close(websocket.StatusCode, string) error
}

func (s *Session) connect(ctx context.Context, t target) (cdpWire, error) {
	if s.embedded == nil {
		return dialCDP(ctx, t.WebSocketURL)
	}
	return &embeddedWire{call: func(ctx context.Context, method string, params any) (json.RawMessage, error) {
		return s.embedded(ctx, s.jobID, s.postingURL, t.token, method, params)
	}}, nil
}

// Keep the same CDP framing for observation, evaluation and DOM operations.
type embeddedWire struct {
	call     func(context.Context, string, any) (json.RawMessage, error)
	response []byte
}

func (w *embeddedWire) Write(ctx context.Context, _ websocket.MessageType, payload []byte) error {
	var request struct {
		ID     int
		Method string
		Params json.RawMessage
	}
	if err := json.Unmarshal(payload, &request); err != nil {
		return err
	}
	result, err := w.call(ctx, request.Method, request.Params)
	if err != nil {
		return fmt.Errorf("embedded browser %s: %w", request.Method, err)
	}
	w.response, err = json.Marshal(struct {
		ID     int             `json:"id"`
		Result json.RawMessage `json:"result"`
	}{request.ID, result})
	return err
}

func (w *embeddedWire) Read(context.Context) (websocket.MessageType, []byte, error) {
	return websocket.MessageText, w.response, nil
}

func (*embeddedWire) Close(websocket.StatusCode, string) error { return nil }
