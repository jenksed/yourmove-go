//go:build !desktop

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
)

type electronReply struct {
	ID     uint64
	Result json.RawMessage
	Error  string
}

func electronConnection() func(context.Context, int64, string, string, string, any) (json.RawMessage, error) {
	var sequence atomic.Uint64
	var pending sync.Map
	closed := make(chan struct{})
	go func() {
		defer close(closed)
		input := bufio.NewScanner(os.Stdin)
		input.Buffer(make([]byte, 4096), (2<<20)+4096)
		for input.Scan() {
			var reply electronReply
			if json.Unmarshal(input.Bytes(), &reply) == nil {
				if waiter, ok := pending.LoadAndDelete(reply.ID); ok {
					waiter.(chan electronReply) <- reply
				}
			}
		}
	}()
	return func(ctx context.Context, jobID int64, posting, token, method string, params any) (json.RawMessage, error) {
		id := sequence.Add(1)
		waiter := make(chan electronReply, 1)
		pending.Store(id, waiter)
		defer pending.Delete(id)
		request, err := json.Marshal(map[string]any{
			"id": id, "jobID": jobID, "posting": posting, "token": token, "method": method, "params": params,
		})
		if err != nil {
			return nil, err
		}
		if _, err := fmt.Printf("Electron CDP %s\n", request); err != nil {
			return nil, err
		}
		select {
		case reply := <-waiter:
			if reply.Error != "" {
				return nil, errors.New(reply.Error)
			}
			return reply.Result, nil
		case <-closed:
			return nil, errors.New("Electron host disconnected")
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func protectElectronAPI(next http.Handler, key string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-YourMove-Host") != key {
			http.Error(w, "YourMove desktop access required", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}
