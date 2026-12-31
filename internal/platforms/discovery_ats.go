package platforms

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func discoverGreenhouse(ctx context.Context, client *http.Client, b EmployerBoard) (DiscoveryBatch, error) {
	out := DiscoveryBatch{Requests: 1}
	endpoint := "https://boards-api.greenhouse.io/v1/boards/" + url.PathEscape(b.Board) + "/jobs?content=true"
	body, err := getPostingJSONLimited(ctx, client, endpoint, 32<<20)
	if err != nil {
		return out, err
	}
	var feed struct {
		Jobs []greenhouseJob      `json:"jobs"`
		Meta struct{ Total *int } `json:"meta"`
	}
	if err := json.Unmarshal(body, &feed); err != nil || feed.Jobs == nil {
		return out, fmt.Errorf("invalid Greenhouse board response")
	}
	invalid := 0
	for _, job := range feed.Jobs {
		id, err := greenhouseResponseID(job.ID)
		if err != nil {
			invalid++
			continue
		}
		// absolute_url may be the employer's custom careers site. The board
		// endpoint and posting ID also identify the vendor-hosted public URL.
		postingURL := b.URL() + "/jobs/" + id
		identity := PostingIdentity{Provider: b.Provider, Board: b.Board, PostingID: id}
		metadata, err := greenhouseMetadata(job, b.Board, id)
		if err != nil || identity.ValidateURL(postingURL) != nil {
			invalid++
			continue
		}
		location := greenhouseLocationName(job.Location)
		out.Postings = append(out.Postings, DiscoveredPosting{
			Identity: identity, URL: postingURL, Metadata: metadata, Location: location,
			Workplace:   normalizeWorkplace("", location, metadata.Title),
			PublishedAt: discoveryDate(job.Published), UpdatedAt: discoveryDate(job.Updated),
		})
	}
	if feed.Meta.Total != nil && *feed.Meta.Total != len(feed.Jobs) {
		return out, fmt.Errorf("Greenhouse reported %d entries and returned %d", *feed.Meta.Total, len(feed.Jobs))
	}
	return out, discoveryRowError("Greenhouse", invalid)
}

func discoverAshby(ctx context.Context, client *http.Client, b EmployerBoard) (DiscoveryBatch, error) {
	out := DiscoveryBatch{Requests: 1}
	body, err := fetchAshbyBoard(ctx, client, b.Board)
	if err != nil {
		return out, err
	}
	var board ashbyBoard
	if err := json.Unmarshal(body, &board); err != nil || board.Jobs == nil {
		return out, fmt.Errorf("invalid Ashby board response")
	}
	invalid := 0
	for _, job := range board.Jobs {
		if job.Listed != nil && !*job.Listed {
			continue
		}
		id, err := AshbyPostingIdentity(job.JobURL)
		if err != nil || !strings.EqualFold(id.Board, b.Board) || (job.ID != "" && job.ID != id.PostingID) {
			invalid++
			continue
		}
		postingURL := "https://jobs.ashbyhq.com/" + id.Board + "/" + id.PostingID
		metadata, err := ashbyMetadata(job, id)
		if err != nil || id.ValidateURL(postingURL) != nil {
			invalid++
			continue
		}
		metadata.Company = boardNameSuggestion(b.Board)
		location := ashbyDirectFact(string(job.Location))
		workplace := normalizeWorkplace(string(job.WorkplaceType), location, metadata.Title)
		if workplace == "" && job.Remote {
			workplace = "remote"
		}
		out.Postings = append(out.Postings, DiscoveredPosting{
			Identity: id, URL: postingURL, Metadata: metadata, Location: location, Workplace: workplace,
			PublishedAt: discoveryDate(job.Published), AnnualUSDMax: ashbyAnnualUSDMax(job.Compensation),
		})
	}
	return out, discoveryRowError("Ashby", invalid)
}

func ashbyAnnualUSDMax(raw json.RawMessage) float64 {
	type component struct {
		Type     string  `json:"compensationType"`
		Currency string  `json:"currencyCode"`
		Interval string  `json:"interval"`
		Min      float64 `json:"minValue"`
		Max      float64 `json:"maxValue"`
	}
	var comp struct {
		Tiers []struct{ Components []component } `json:"compensationTiers"`
	}
	_ = json.Unmarshal(raw, &comp)
	var best float64
	for _, tier := range comp.Tiers {
		for _, part := range tier.Components {
			if strings.EqualFold(part.Type, "salary") && part.Currency == "USD" &&
				(part.Interval == "YEAR" || part.Interval == "YEARLY") && part.Min > 0 && part.Max >= part.Min {
				best = max(best, part.Max)
			}
		}
	}
	return best
}

func discoverLever(ctx context.Context, client *http.Client, b EmployerBoard) (DiscoveryBatch, error) {
	const pageSize, maxPages = 100, 10
	var out DiscoveryBatch
	api := "api.lever.co"
	if b.Region == "eu" {
		api = "api.eu.lever.co"
	}
	seen := make(map[string]bool)
	invalid := 0
	for page := range maxPages {
		if err := ctx.Err(); err != nil {
			return out, err
		}
		out.Requests++
		endpoint := fmt.Sprintf("https://%s/v0/postings/%s?mode=json&skip=%d&limit=%d", api, url.PathEscape(b.Board), page*pageSize, pageSize)
		body, err := getPostingJSONLimited(ctx, client, endpoint, 16<<20)
		if err != nil {
			return out, err
		}
		var jobs []leverPosting
		if err := json.Unmarshal(body, &jobs); err != nil || jobs == nil {
			return out, fmt.Errorf("invalid Lever board response")
		}
		for _, job := range jobs {
			id := PostingIdentity{Provider: b.Provider, Board: b.Board, Region: b.Region, PostingID: job.ID}
			if !safeToken(job.ID) || seen[job.ID] || id.ValidateURL(job.HostedURL) != nil {
				invalid++
				continue
			}
			seen[job.ID] = true
			metadata, err := leverMetadata(job, b.Board, job.ID, api)
			if err != nil {
				invalid++
				continue
			}
			location := leverDirectFact(job.Categories.Location)
			var annualUSDMax float64
			if pay := job.SalaryRange; pay.display() != "" && pay.Currency == "USD" && pay.Interval == "per-year-salary" {
				annualUSDMax = pay.Max
			}
			out.Postings = append(out.Postings, DiscoveredPosting{
				Identity: id, URL: b.URL() + "/" + job.ID, Metadata: metadata, Location: location,
				Workplace: normalizeWorkplace(job.WorkplaceType, location, metadata.Title), AnnualUSDMax: annualUSDMax,
			})
		}
		if len(jobs) < pageSize {
			return out, discoveryRowError("Lever", invalid)
		}
	}
	return out, fmt.Errorf("Lever exceeded %d pages", maxPages)
}

func discoverPersonio(ctx context.Context, client *http.Client, b EmployerBoard) (DiscoveryBatch, error) {
	out := DiscoveryBatch{Requests: 1}
	data, err := fetchPersonioFeed(ctx, client, b.Board, b.Region)
	if err != nil {
		return out, err
	}
	positions, err := parsePersonioFeed(data)
	if err != nil {
		return out, err
	}
	seen := make(map[string]bool)
	invalid := 0
	for _, position := range positions {
		postingURL := "https://" + b.Board + "/job/" + position.ID
		if b.Region != "" {
			postingURL += "?language=" + b.Region
		}
		id := PostingIdentity{Provider: b.Provider, Board: b.Board, Region: b.Region, PostingID: position.ID}
		if seen[position.ID] || id.ValidateURL(postingURL) != nil {
			invalid++
			continue
		}
		seen[position.ID] = true
		metadata, err := personioMetadata(position, id)
		if err != nil {
			invalid++
			continue
		}
		location := workablePublicText(position.Office)
		out.Postings = append(out.Postings, DiscoveredPosting{
			Identity: id, URL: postingURL, Metadata: metadata, Location: location,
			Workplace: normalizeWorkplace("", location, metadata.Title),
		})
	}
	return out, discoveryRowError("Personio", invalid)
}

func discoverTeamtailor(ctx context.Context, client *http.Client, b EmployerBoard) (DiscoveryBatch, error) {
	const maxPages = 2 // Same initial request and size bound as single-posting retrieval.
	var out DiscoveryBatch
	seen := make(map[string]bool)
	invalid := 0
	for page := range maxPages {
		out.Requests++
		data, err := fetchTeamtailorPage(ctx, client, b.Board, page)
		if err != nil {
			return out, err
		}
		channel, err := parseTeamtailorFeed(data)
		if err != nil {
			return out, err
		}
		for _, item := range channel.Items {
			id, err := TeamtailorPostingIdentity(item.Link)
			if err != nil || id.Board != b.Board || seen[id.PostingID] {
				invalid++
				continue
			}
			seen[id.PostingID] = true
			u, _ := url.Parse(item.Link)
			metadata, err := teamtailorMetadata(item, channel.Title, id)
			if err != nil {
				invalid++
				continue
			}
			location, workplace := "", ""
			if source := metadata.Source.Source; source != nil {
				location = source.Location
				workplace = normalizeWorkplace(source.WorkplaceType, location, metadata.Title)
			}
			published, err := time.Parse(time.RFC1123Z, item.Published)
			if err != nil {
				published, _ = http.ParseTime(item.Published)
			}
			out.Postings = append(out.Postings, DiscoveredPosting{
				Identity: id, URL: "https://" + id.Board + u.EscapedPath(), Metadata: metadata, Location: location,
				Workplace: workplace, PublishedAt: published.UTC(),
			})
		}
		if len(channel.Items) < 100 {
			return out, discoveryRowError("Teamtailor", invalid)
		}
	}
	return out, fmt.Errorf("Teamtailor exceeded %d pages", maxPages)
}

func discoverSmartRecruiters(ctx context.Context, client *http.Client, b EmployerBoard) (DiscoveryBatch, error) {
	const pageSize, maxPages = 100, 10
	var out DiscoveryBatch
	seen := make(map[string]bool)
	invalid := 0
	for page := range maxPages {
		if err := ctx.Err(); err != nil {
			return out, err
		}
		out.Requests++
		endpoint := fmt.Sprintf("https://%s/v1/companies/%s/postings?limit=%d&offset=%d",
			smartRecruitersAPIHost, url.PathEscape(b.Board), pageSize, page*pageSize)
		body, err := getPostingJSON(ctx, client, endpoint)
		if err != nil {
			return out, err
		}
		var feed struct {
			Content    []smartRecruitersPosting
			TotalFound *int
		}
		if err := json.Unmarshal(body, &feed); err != nil || feed.Content == nil {
			return out, fmt.Errorf("invalid SmartRecruiters board response")
		}
		for _, item := range feed.Content {
			if !strings.EqualFold(item.Visibility, "public") {
				continue
			}
			title := workablePublicText(item.Name)
			id := PostingIdentity{Provider: b.Provider, Board: b.Board, PostingID: item.ID}
			postingURL := "https://" + smartRecruitersJobHost + "/" + b.Board + "/" + item.ID
			if title == "" || !decimalPostingID.MatchString(item.ID) || seen[item.ID] ||
				!strings.EqualFold(item.Company.Identifier, b.Board) || id.ValidateURL(postingURL) != nil {
				invalid++
				continue
			}
			seen[item.ID] = true
			location := smartRecruitersLocationName(item.Location)
			workplace := smartRecruitersWorkplaceType(item.Location.Remote, item.Location.Hybrid)
			out.Postings = append(out.Postings, DiscoveredPosting{
				Identity: id, URL: postingURL,
				Metadata: Metadata{Title: title, Company: workablePublicText(item.Company.Name)},
				Location: location, Workplace: normalizeWorkplace(workplace, location, title),
				PublishedAt: discoveryDate(item.ReleasedDate),
			})
		}
		read := page*pageSize + len(feed.Content)
		if feed.TotalFound != nil && read >= *feed.TotalFound {
			return out, discoveryRowError("SmartRecruiters", invalid)
		}
		if len(feed.Content) < pageSize {
			if feed.TotalFound != nil {
				return out, fmt.Errorf("SmartRecruiters returned an incomplete listing page")
			}
			return out, discoveryRowError("SmartRecruiters", invalid)
		}
	}
	return out, fmt.Errorf("SmartRecruiters exceeded %d pages", maxPages)
}
