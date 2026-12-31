//go:build qualification

package chromium

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/schema"
)

func TestAshbyContactLabelsWithColons(t *testing.T) {
	if os.Getenv("YOURMOVE_QUALIFY_BROWSER") != "1" {
		t.Skip("opt-in local Chromium qualification")
	}
	fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<form class="ashby-application-form"><input type="file" name="resume">
<label>Full Name:<input name="ff5bb721-1230-4753-bb72-2f8324c0bf26__systemfield_name"></label>
<label>Email:<input name="ff5bb721-1230-4753-bb72-2f8324c0bf26__systemfield_email" type="email" value="manual@example.test"></label>
<label>Phone Number:<input id="ff5bb721-1230-4753-bb72-2f8324c0bf26_106ba651-5f51-4048-af0a-ef3195a66c55" type="tel"></label>
<label>Reference Phone Number:<input id="ff5bb721-1230-4753-bb72-2f8324c0bf26_206ba651-5f51-4048-af0a-ef3195a66c55" type="tel"></label>
<button type="submit">Submit</button></form><script>window.submitted=0;document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submitted++}</script>`)
	}))
	defer fixture.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	s, err := LaunchFixture(ctx, fixture.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for {
		observation, err := s.Observe(ctx)
		if err == nil && observation.Forms == 1 {
			break
		}
		if ctx.Err() != nil {
			t.Fatalf("fixture did not load: %v", err)
		}
		time.Sleep(30 * time.Millisecond)
	}
	result, err := s.FillContacts(ctx, browser.ContactValues{FirstName: "Casey", LastName: "Fixture", Email: "approved@example.test", Phone: "202-555-0104"})
	if err != nil || !result.Ready || len(result.Fields) != 3 || result.Fields[0].Status != "filled" || result.Fields[1].Status != "manual" || result.Fields[2].Status != "filled" {
		t.Fatalf("contact outcomes: %+v %v", result, err)
	}
	var state struct {
		Result struct {
			Value struct {
				Name, Email, Phone, Reference string
				Submitted                     int
			} `json:"value"`
		} `json:"result"`
	}
	err = s.FixtureCall(ctx, fixture.URL+"/application", "Runtime.evaluate", map[string]any{"returnByValue": true, "expression": `({Name:document.querySelector('[name$="systemfield_name"]').value,Email:document.querySelector('[name$="systemfield_email"]').value,Phone:document.querySelectorAll('[type=tel]')[0].value,Reference:document.querySelectorAll('[type=tel]')[1].value,Submitted:window.submitted})`}, &state)
	got := state.Result.Value
	if err != nil || got.Name != "Casey Fixture" || got.Email != "manual@example.test" || got.Phone != "202-555-0104" || got.Reference != "" || got.Submitted != 0 {
		t.Fatalf("form state: %+v; %v", got, err)
	}
}

func TestLeverProfileLinksPreserveExistingValues(t *testing.T) {
	if os.Getenv("YOURMOVE_QUALIFY_BROWSER") != "1" {
		t.Skip("opt-in local Chromium qualification")
	}
	fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<form><input type="file" name="resume"><label>GitHub URL<input name="urls[GitHub]"></label><label>Portfolio URL<input name="urls[Portfolio]" value="https://manual.example.test"></label><button type="submit">Submit</button></form><script>window.submitted=0;document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submitted++}</script>`)
	}))
	defer fixture.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	s, err := LaunchFixture(ctx, fixture.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var observed browser.Observation
	for {
		observed, err = s.Observe(ctx)
		if err == nil && observed.Forms == 1 {
			break
		}
		if ctx.Err() != nil {
			t.Fatalf("fixture did not load: %v", err)
		}
		time.Sleep(30 * time.Millisecond)
	}
	for _, control := range observed.Controls {
		if control.ID != "urls[GitHub]" && control.ID != "urls[Portfolio]" {
			continue
		}
		field := schema.Field{ID: "browser:" + control.ID, Label: control.Label, Kind: control.Kind, Required: control.Required, Sensitive: control.Sensitive, Options: control.Options}
		result, err := s.FillAnswer(ctx, browser.AnswerValue{Field: field, Value: "https://approved.example.test"})
		want := "filled"
		if control.ID == "urls[Portfolio]" {
			want = "manual"
		}
		if err != nil || result.Status != want {
			t.Fatalf("%s: %+v %v", control.ID, result, err)
		}
	}
	var state struct {
		Result struct {
			Value struct {
				GitHub, Portfolio string
				Submitted         int
			} `json:"value"`
		} `json:"result"`
	}
	err = s.FixtureCall(ctx, fixture.URL+"/application", "Runtime.evaluate", map[string]any{"returnByValue": true, "expression": `({GitHub:document.querySelector('[name="urls[GitHub]"]').value,Portfolio:document.querySelector('[name="urls[Portfolio]"]').value,Submitted:window.submitted})`}, &state)
	got := state.Result.Value
	if err != nil || got.GitHub != "https://approved.example.test" || got.Portfolio != "https://manual.example.test" || got.Submitted != 0 {
		t.Fatalf("form state: %+v; %v", got, err)
	}
}

// Local fixtures exercise the real CDP operations without sending applicant
// material to an employer. Live tenant variants still need read-only qualification.
func TestHostedPlatformForms(t *testing.T) {
	if os.Getenv("YOURMOVE_QUALIFY_BROWSER") != "1" {
		t.Skip("opt-in local Chromium qualification")
	}
	for _, platform := range []string{"greenhouse", "lever"} {
		t.Run(platform, func(t *testing.T) {
			nameControls := `<label for="first_name">First Name*</label><input id="first_name" name="first_name"><label for="last_name">Last Name*</label><input id="last_name" name="last_name">`
			if platform == "lever" {
				nameControls = `<li class="application-question awli-application-row"><div class="awli-button-container"><input type="file" aria-label="Resume" name="linkedin_resume"><button type="button" class="awli-button" onclick="window.linkedinClicks++">Apply with LinkedIn</button></div></li><li class="application-question"><label><div class="application-label">Full name<span>✱</span></div><div class="application-field"><input type="text" name="name" required></div></label></li>`
			}
			fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				fmt.Fprint(w, `<h1>Local application fixture</h1><form>`+nameControls+`
<label>Email<input name="email" type="email" value="manual@example.test"></label>
<label>Phone<input name="phone" type="tel"></label>
<label>Manager email<input name="manager_email" type="email"></label>
<label>Work authorization<input name="sponsorship"></label>
<li class="application-question resume"><label><div class="application-label">Resume/CV <span>✱</span></div><div class="application-field"><a href="#" class="visible-resume-upload"><span class="filename"></span><span>ATTACH RESUME/CV</span><input class="application-file-input invisible-resume-upload" id="resume-upload-input" name="resume" type="file" style="opacity:0;position:absolute"></a></div></label></li>
<section class="application-question"><div class="application-label">Cover Letter</div><input type="file" name="cover_letter" accept=".pdf" style="display:none"></section>
<label>Why this team?<textarea name="motivation"></textarea></label>
<button type="submit">Submit application</button></form>
<script>window.submitted=0;window.linkedinClicks=0;window.resumeChanges=0;document.querySelector("[name=resume]").addEventListener("change",()=>window.resumeChanges++);document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();window.submitted++})</script>`)
			}))
			defer fixture.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
			defer cancel()
			posting := fixture.URL + "/fixture/job"
			s, err := LaunchFixture(ctx, posting)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			var observed browser.Observation
			for {
				observed, err = s.Observe(ctx)
				if err == nil && observed.Forms == 1 {
					break
				}
				if ctx.Err() != nil {
					t.Fatalf("fixture did not load: %v", err)
				}
				time.Sleep(30 * time.Millisecond)
			}
			for _, action := range observed.Actions {
				if action.Label == "Apply with LinkedIn" {
					t.Fatal("social authentication offered as an application action")
				}
			}
			contacts, err := s.FillContacts(ctx, browser.ContactValues{FirstName: "Casey", LastName: "Fixture", Email: "approved@example.test", Phone: "202-555-0104"})
			if err != nil || !contacts.Ready {
				t.Fatalf("contacts: %+v %v", contacts, err)
			}
			data := []byte("%PDF-1.4\nlocal fixture only\n%%EOF")
			resume := filepath.Join(t.TempDir(), "Casey_Fixture_Resume_Support.pdf")
			letter := filepath.Join(t.TempDir(), "Casey_Fixture_Cover_Letter_Support.pdf")
			for _, path := range []string{resume, letter} {
				if err := os.WriteFile(path, data, 0600); err != nil {
					t.Fatal(err)
				}
			}
			if out, err := s.AttachResume(ctx, resume); err != nil || !out.Verified {
				t.Fatalf("resume: %+v %v", out, err)
			}
			if out, err := s.AttachCoverLetter(ctx, letter, fmt.Sprintf("%x", sha256.Sum256(data))); err != nil || !out.Verified {
				t.Fatalf("letter: %+v %v", out, err)
			}
			if _, err := s.AttachResume(ctx, resume); !errors.Is(err, ErrExistingDocument) {
				t.Fatalf("existing resume was not preserved: %v", err)
			}
			var field schema.Field
			for _, c := range observed.Controls {
				if c.ID == "motivation" {
					field = schema.Field{ID: "browser:" + c.ID, Label: c.Label, Kind: c.Kind, Required: c.Required, Options: c.Options}
				}
			}
			out, err := s.FillAnswer(ctx, browser.AnswerValue{Field: field, Value: "I enjoy resolving technical support incidents."})
			if err != nil || out.Status != "filled" {
				t.Fatalf("answer: %+v %v", out, err)
			}
			var state struct {
				Result struct {
					Value struct {
						Name, Email, Manager, Phone, Sensitive, Resume, Cover string
						Submitted, LinkedinClicks, ResumeChanges              int
					} `json:"value"`
				} `json:"result"`
			}
			err = s.FixtureCall(ctx, posting+"/application", "Runtime.evaluate", map[string]any{"returnByValue": true, "expression": `({Name:document.querySelector('[name=name]')?.value||[document.querySelector('[name=first_name]')?.value||'',document.querySelector('[name=last_name]')?.value||''].join(' '),Email:document.querySelector('[name=email]').value,Phone:document.querySelector('[name=phone]').value,Manager:document.querySelector('[name=manager_email]').value,Sensitive:document.querySelector('[name=sponsorship]').value,Resume:document.querySelector('[name=resume]').files[0]?.name,Cover:document.querySelector('[name=cover_letter]').files[0]?.name,Submitted:window.submitted,LinkedinClicks:window.linkedinClicks,ResumeChanges:window.resumeChanges})`}, &state)
			got := state.Result.Value
			if err != nil || got.Name != "Casey Fixture" || got.Email != "manual@example.test" || got.Phone != "202-555-0104" || got.Manager != "" || got.Sensitive != "" || got.Submitted != 0 || got.LinkedinClicks != 0 || got.ResumeChanges != 1 || got.Resume != filepath.Base(resume) || got.Cover != filepath.Base(letter) {
				t.Fatalf("form state: %+v contacts=%+v %v", got, contacts, err)
			}
		})
	}
}

func TestAutomaticLetterAmbiguity(t *testing.T) {
	if os.Getenv("YOURMOVE_QUALIFY_BROWSER") != "1" {
		t.Skip("opt-in local Chromium qualification")
	}
	fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<form><label>Cover Letter<input type="file" name="cover" accept=".pdf"></label><label>Cover Letter<textarea name="letter"></textarea></label><button>Submit</button></form><script>window.writes=0;window.submits=0;document.querySelector('form').onchange=()=>writes++;document.querySelector('form').onsubmit=e=>{e.preventDefault();submits++}</script>`)
	}))
	defer fixture.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	s, err := LaunchFixture(ctx, fixture.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for {
		observed, err := s.Observe(ctx)
		if err == nil && observed.Forms == 1 {
			break
		}
		if ctx.Err() != nil {
			t.Fatalf("fixture did not load: %v", err)
		}
		time.Sleep(30 * time.Millisecond)
	}
	path := filepath.Join(t.TempDir(), "letter.pdf")
	data := []byte("%PDF-fixture")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	_, err = s.AttachCoverLetterAuto(ctx, path, fmt.Sprintf("%x", sha256.Sum256(data)))
	if !errors.Is(err, ErrAmbiguousCoverInput) {
		t.Fatalf("competing controls not refused: %v", err)
	}
	target, err := s.target(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := dialCDP(ctx, target.WebSocketURL)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	var values []any
	if err := evaluateRead(ctx, ws, 1, `[document.querySelector('[name=cover]').files.length,document.querySelector('[name=letter]').value,writes,submits]`, &values); err != nil || fmt.Sprint(values) != "[0  0 0]" {
		t.Fatalf("ambiguous form mutated: %v %v", values, err)
	}
	t.Logf("Ambiguous file/text form: files, text, writes, submits = %v", values)
}
