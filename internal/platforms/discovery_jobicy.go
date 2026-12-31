package platforms

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type jobicyPosting struct {
	ID          int64   `json:"id"`
	URL         string  `json:"url"`
	Title       string  `json:"jobTitle"`
	Company     string  `json:"companyName"`
	Description string  `json:"jobDescription"`
	Location    string  `json:"jobGeo"`
	Publication string  `json:"pubDate"`
	Expiry      string  `json:"expiryDate"`
	SalaryMin   float64 `json:"annualSalaryMin"`
	SalaryMax   float64 `json:"annualSalaryMax"`
	Currency    string  `json:"salaryCurrency"`
}

// FetchJobicyFeed reads the recent public remote feed without sending search
// terms or requesting the credential-gated original application links.
func FetchJobicyFeed(ctx context.Context) (DiscoveryBatch, error) {
	return fetchJobicyFeed(ctx, postingClient())
}

func fetchJobicyFeed(ctx context.Context, client *http.Client) (DiscoveryBatch, error) {
	const maxPages = 5
	var result DiscoveryBatch
	params := url.Values{"count": {"100"}}
	invalid := 0
	seen := make(map[int64]bool)
	for range maxPages {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		result.Requests++
		body, err := getPostingJSON(ctx, client, "https://jobicy.com/api/jobs?"+params.Encode())
		if err != nil {
			return result, err
		}
		var page struct {
			Jobs       []jobicyPosting
			NextCursor string
			HasMore    bool
		}
		if err := json.Unmarshal(body, &page); err != nil || page.Jobs == nil {
			return result, fmt.Errorf("invalid Jobicy feed response")
		}
		for _, item := range page.Jobs {
			u, err := url.Parse(item.URL)
			id := strconv.FormatInt(item.ID, 10)
			if err != nil || item.ID <= 0 || seen[item.ID] ||
				u.Scheme != "https" || u.Host != "jobicy.com" || u.User != nil ||
				!strings.HasPrefix(u.Path, "/jobs/"+id+"-") || len(pathSegments(u.Path)) != 2 ||
				strings.TrimSpace(item.Title) == "" {
				invalid++
				continue
			}
			seen[item.ID] = true
			published, expiry := discoveryDate(item.Publication), discoveryDate(item.Expiry)
			if !expiry.IsZero() && expiry.Before(time.Now()) {
				continue
			}
			var annualUSDMax float64
			rangeInfo := &leverSalaryRange{Currency: item.Currency, Interval: "year", Min: item.SalaryMin, Max: item.SalaryMax}
			salary := rangeInfo.display()
			if salary != "" && item.Currency == "USD" {
				annualUSDMax = item.SalaryMax
			}
			metadata := completeMetadata(Metadata{
				Title: workablePublicText(item.Title), Company: workablePublicText(item.Company),
				Description: descriptionText(item.Description), SalaryText: salary,
			})
			result.Postings = append(result.Postings, DiscoveredPosting{
				Source: "jobicy", ExternalID: id, URL: "https://jobicy.com" + u.EscapedPath(), Metadata: metadata,
				Location: workablePublicText(item.Location), Workplace: "remote",
				PublishedAt: published, ExpiresAt: expiry, AnnualUSDMax: annualUSDMax,
			})
		}
		if !page.HasMore {
			return result, discoveryRowError("Jobicy", invalid)
		}
		if page.NextCursor == "" || len(page.NextCursor) > 2048 || page.NextCursor == params.Get("cursor") {
			return result, fmt.Errorf("Jobicy returned an invalid pagination cursor")
		}
		params.Set("cursor", page.NextCursor)
	}
	return result, discoveryRowError("Jobicy", invalid)
}
