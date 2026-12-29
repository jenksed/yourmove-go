//go:build qualification

package chromium

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/schema"
)

func TestEncodedPostingBoundariesAndFocusChanges(t *testing.T) {
	if os.Getenv("YOURMOVE_QUALIFY_BROWSER") != "1" {
		t.Skip("opt-in controlled Chromium qualification")
	}
	fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `<div class="ashby-application-form-container"><form>
 <label>Email<input type="email" name="email"></label>
 <label>Why are you interested in this role?<textarea id="answer" name="answer"></textarea></label>
 <label>Cover Letter<textarea id="letter" name="cover_letter"></textarea></label>
 <input type="file" name="resume">
 </form></div><script>
 window.focusAction='';
 for (const el of document.querySelectorAll('input,textarea')) el.addEventListener('focus',()=>{
   if(window.focusAction==='populate') { window.focusAction=''; el.value='Employer focus value'; }
   if(window.focusAction==='replace') { window.focusAction=''; const replacement=el.cloneNode(true); el.replaceWith(replacement); replacement.focus(); }
 });
 window.submissions=0; document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();window.submissions++});
 </script>`)
	}))
	defer fixture.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	posting := fixture.URL + "/Scale%20Army%20Careers/fd35fc9f-8658-4394-94b0-beac551ec9ec"
	s, err := LaunchFixture(ctx, posting)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	var observed browser.Observation
	for ctx.Err() == nil {
		observed, err = s.Observe(ctx)
		if err == nil && len(observed.Controls) >= 3 {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if err != nil || len(observed.Controls) < 3 {
		t.Fatalf("observe encoded application: %v (%d controls)", err, len(observed.Controls))
	}
	if observed.URL != posting+"/application" {
		t.Fatalf("unexpected encoded fixture URL: %q", observed.URL)
	}
	saved, err := url.Parse(posting)
	if err != nil {
		t.Fatal(err)
	}
	origin := saved.Scheme + "://" + saved.Host
	predicate := `(origin,base)=>location.origin===origin&&(location.pathname===base||location.pathname.startsWith(base+'/'))`
	ownsWith := func(base string) bool {
		t.Helper()
		args, err := json.Marshal([]string{origin, strings.TrimRight(base, "/")})
		if err != nil {
			t.Fatal(err)
		}
		var result struct {
			Result struct {
				Value bool `json:"value"`
			} `json:"result"`
		}
		if err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
			"expression":    "(" + predicate + ")( ..." + string(args) + ")",
			"returnByValue": true,
		}, &result); err != nil {
			t.Fatal(err)
		}
		return result.Result.Value
	}
	if ownsWith(saved.Path) {
		t.Fatal("reproduced pre-fix decoded Go path unexpectedly matched encoded browser pathname")
	}
	if !ownsWith(saved.EscapedPath()) {
		t.Fatal("escaped posting path did not match the encoded browser pathname")
	}

	contacts, err := s.FillContacts(ctx, browser.ContactValues{Email: "casey@example.test"})
	if err != nil || contactStatus(contacts, "email") != "filled" {
		t.Fatalf("encoded-path contact transfer: %+v %v", contacts, err)
	}
	answer := answerField(observed)
	if answer.ID == "" {
		t.Fatal("captured answer control was not observed")
	}
	answerOutcome, err := s.FillAnswer(ctx, browser.AnswerValue{Field: answer, Value: "Approved synthetic answer"})
	if err != nil || answerOutcome.Status != "filled" {
		t.Fatalf("encoded-path answer transfer: %+v %v", answerOutcome, err)
	}
	letter, err := s.FillCoverLetter(ctx, "Approved synthetic letter")
	if err != nil || !letter.Selected || !letter.Verified {
		t.Fatalf("encoded-path cover-letter transfer: %+v %v", letter, err)
	}

	// Focus handlers can synchronously write to or replace a control after the
	// initial empty/current identity check. The authorized operation must stop.
	var state struct {
		Result struct {
			Value struct {
				Email, Answer, Letter string
				Submissions           int
			} `json:"value"`
		} `json:"result"`
	}
	read := func() struct {
		Email, Answer, Letter string
		Submissions           int
	} {
		t.Helper()
		state = struct {
			Result struct {
				Value struct {
					Email, Answer, Letter string
					Submissions           int
				} `json:"value"`
			} `json:"result"`
		}{}
		err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
			"returnByValue": true,
			"expression":    `({Email:document.querySelector('[name=email]').value,Answer:document.querySelector('#answer').value,Letter:document.querySelector('#letter').value,Submissions:window.submissions})`,
		}, &state)
		if err != nil {
			t.Fatal(err)
		}
		return state.Result.Value
	}
	if err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
		"expression": `document.querySelector('#answer').value='';window.focusAction='populate'`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	answerOutcome, err = s.FillAnswer(ctx, browser.AnswerValue{Field: answer, Value: "Approved synthetic answer"})
	if err != nil || answerOutcome.Status != "manual" {
		t.Fatalf("answer focus value was not refused: %+v %v", answerOutcome, err)
	}
	if got := read().Answer; got != "Employer focus value" {
		t.Fatalf("answer focus value overwritten: %q", got)
	}

	if err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
		"expression": `document.querySelector('[name=email]').value='';window.focusAction='populate'`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	contacts, err = s.FillContacts(ctx, browser.ContactValues{Email: "replacement@example.test"})
	if err != nil || contactStatus(contacts, "email") != "manual" {
		t.Fatalf("contact focus value was not refused: %+v %v", contacts, err)
	}
	if got := read().Email; got != "Employer focus value" {
		t.Fatalf("contact focus value overwritten: %q", got)
	}

	if err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
		"expression": `document.querySelector('[name=email]').value='';window.focusAction='replace'`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	contacts, err = s.FillContacts(ctx, browser.ContactValues{Email: "replacement@example.test"})
	if err != nil || contactStatus(contacts, "email") != "manual" {
		t.Fatalf("replaced contact control was not refused: %+v %v", contacts, err)
	}
	if got := read().Email; got != "" {
		t.Fatalf("replacement contact control was mutated: %q", got)
	}

	if err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
		"expression": `document.querySelector('#answer').value='';window.focusAction='replace'`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	answerOutcome, err = s.FillAnswer(ctx, browser.AnswerValue{Field: answer, Value: "Approved synthetic answer"})
	if err != nil || answerOutcome.Status != "manual" {
		t.Fatalf("replaced answer control was not refused: %+v %v", answerOutcome, err)
	}
	got := read()
	if got.Answer != "" || got.Submissions != 0 {
		t.Fatalf("replacement answer or form submission observed: %+v", got)
	}

	if err := s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{
		"expression": `history.pushState({},'', '/Scale%20Army%20Careers/fd35fc9f-8658-4394-94b0-beac551ec9ed/application')`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FillAnswer(ctx, browser.AnswerValue{Field: answer, Value: "Must not transfer"}); err == nil || err.Error() != "saved application is not the current browser page" {
		t.Fatalf("unrelated encoded posting was not refused before dispatch: %v", err)
	}
}

func answerField(observed browser.Observation) schema.Field {
	for _, control := range observed.Controls {
		if control.ID == "answer" {
			return schema.Field{ID: "browser:" + control.ID, Label: control.Label, Kind: control.Kind, Required: control.Required, Options: control.Options}
		}
	}
	return schema.Field{}
}

func contactStatus(result browser.ContactResult, key string) string {
	for _, field := range result.Fields {
		if field.Key == key {
			return field.Status
		}
	}
	return "missing"
}
