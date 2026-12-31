# Horizon opportunity discovery

Horizon adds a local Discovery workspace upstream of Fielddesk. An applicant can save search criteria, refresh watched employer boards and a public remote jobs feed, review matches, and import a recognized employer posting explicitly. The existing opportunity then opens in Preparation. Electron retains its existing navigation and embedded employer-browser boundary. Go owns search, identity, data and intake. React renders and filters the Go-projected results and keeps unsaved form edits in memory.

## Continuation revision

The initial checkout was M4X `d2ec450`. PR #26's content tip `15a4dcd`, M4X `d2ec450`, VT-01A `67737fb` and FC-01B `7354afb` are successive ancestors. Remote main's PR #26 merge `6a33aac` has the same tree as `15a4dcd`. Horizon joined that merge history to FC-01B with the tree-preserving merge `0cd815b194ca3301ef44bd9ad48366e1af21438d`. The development branch is `initiative/horizon` in its own worktree. The unrelated local Codex config edits in the M4X and VT-01A worktrees remained there.

The FC-01B packaged owner walkthrough and VT-01A owner/package acceptance are pending. A controlled Electron qualification on both the reconciled baseline and the Horizon build reached capture, draft retention, authorized fixture Fill, existing-value protection and zero submissions. Both runs then timed out on the fixture's switch-back question-progress assertion. Treat that checkpoint and subsequent cases in that fixture as unqualified.

## Operation and authority

- `internal/platforms` validates board URLs and supplies normalized observations. Each adapter is responsible for its provider's fixed transport target, pagination, date semantics and response bounds. It reuses the existing posting identity parsers, metadata normalization and source sealing where supported.
- `internal/app` coordinates refreshes through the protected local HTTP router. A refresh plans sources once from the enabled searches, runs up to four source checks concurrently and sets a 45-second network deadline. A second refresh or settings edit receives a conflict while the first refresh commits. Successful observations and source status commit together in the existing SQLite database.
- `internal/storage/discovery.go` adds sources, saved searches, posting observations and search matches. A posting's first observation and review state survive refresh. A source records its last attempt and last complete successful check separately. Individual observations in a partial check still advance their own last-observed time. Missing postings are retained; a board list cannot close an opportunity.
- The posting key uses the existing intake URL normalization. Supported ATS aliases use the validated provider, tenant, region where applicable and posting ID. Personio's language view does not change position identity. Jobicy IDs stay in a separate external namespace. The free Jobicy response does not establish equivalence with an employer posting. Similar roles are never combined by company or title.
- Import uses the same Go intake operation and transaction as pasting a posting URL. A fresh (up to one hour), sealed observation can supply metadata after identity and description validation. Older, summary-only or unsealed observations use the existing detail request. Duplicates return the original opportunity before a detail request. Discovery does not write to an existing opportunity or grant any capture, Fill or submission authority.

## Search behavior

- Comma-separated include phrases are alternatives. The default scope is the title or description, and `title:` limits a phrase to the title. Exclusions default to the title. Prefix an exclusion with `keyword:` to also check descriptions. Matching is case-insensitive and token-boundary aware.
- Location is a phrase in the provider's location text. Work arrangement uses the provider's reported value or a cue in the supplied location or title. Unspecified work arrangement does not pass a specific Remote, Hybrid or On-site filter. Geographic eligibility still warrants checking the listing.
- Freshness may be unrestricted, within an employer publication window or within a first-observed window. Update and observation times never substitute for publication. Daily radar counts each saved search's first matches for the local day. One result can match several searches.
- The annual USD preference compares the maximum of a structured employer range in the correct currency and pay period. Other currencies, periods, text-only excerpts and missing pay are unknown for comparison. An explicit search setting governs inclusion of unknown pay.
- The Jobicy feed is a shared remote-only scan of up to the five latest 100-listing pages within its rolling seven-day API window. Horizon avoids repeating it within an hour, keeps attribution and the source URL, and removes an explicitly expired listing from active results. External searches use the first include phrase and applicable location/remote selection, then open the provider. The provider receives those terms only when the applicant opens the link.

## Provider capability matrix

| Provider | Existing posting intake | Horizon discovery, access and dates |
| --- | --- | --- |
| Greenhouse | Public posting details and sealed source | Public employer board, one bounded listing request. Uses `updated_at` and an explicit `first_published` when supplied. [Job Board API](https://docs.greenhouse.io/job-board.html) |
| Ashby | Public employer board selects a validated posting, with sealed source | Same full-board request, including compensation, and shared normalization. Respects the listing flag. `publishedAt` is the employer's latest publication. [Public Job Postings API](https://developers.ashbyhq.com/docs/public-job-posting-api) |
| Lever | Public detail in global or EU region, with sealed source | Public employer listings, up to 10 pages of 100 via `skip` and `limit`. The creation timestamp is not used as publication, so publication and update are unknown. [Postings API](https://github.com/lever/postings-api) |
| Personio | Public XML and sealed source | Same employer XML and parser, bounded to 8 MiB. A creation date alone leaves publication unknown. Requires an employer with the XML feed enabled. [Personio XML feed](https://developer.personio.de/docs/retrieving-open-job-positions) |
| Teamtailor | Public RSS and sealed source | Same employer feed, up to two pages of 100, with RSS `pubDate`. The employer must expose the feed. [Teamtailor RSS](https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide) |
| SmartRecruiters | Public details and sealed source | Public employer listing endpoint, up to 10 pages of 100, using `releasedDate`. Matches listing title and location. Existing detail fetch supplies description at import. [Posting API endpoints](https://developers.smartrecruiters.com/docs/endpoints) |
| Jobicy | External listing, employer identity unresolved | Credential-free, cursor-paged remote feed with publication and expiry. Direct ATS links require commercial access. The free path opens the attributed listing on Jobicy. [Jobicy Jobs API](https://jobicy.com/jobs-rss-feed) |
| Indeed and LinkedIn | Existing manual intake for a supported direct posting URL | External search links only. The reviewed partner APIs publish jobs or support apply integrations. [Indeed Job Sync](https://docs-plus.indeed.com/job-sync-api/job-sync-api-guide), [LinkedIn Job Posting API](https://learn.microsoft.com/en-us/linkedin/talent/job-postings/api/overview) |
| Recruitee | Existing employer XML detail path | No consolidated adapter. The company Careers Site JSON API is a separate integration with an announced employer-token requirement. [Careers Site API](https://docs.recruitee.com/reference/offers) |
| Workable | Supported public posting detail | No consolidated adapter. The public careers widget is a per-account candidate for future work. The authenticated SPI is separate. [Workable widget](https://help.workable.com/hc/en-us/articles/115012771647) |
| Jobvite | Existing public posting detail | No consolidated adapter. The official Job Feed API requires a company key and secret. [Jobvite Job Feed](https://careers.jobvite.com/careersite/job_feed_api.html) |
| Workday | Existing supported public detail and validated tenant identity | No consolidated adapter. The examined CXS listing endpoint is undocumented. |
| iCIMS | Existing recognized posting and public feed path | No consolidated adapter. The official Job Portal API is a vendor integration. [iCIMS Job Portal API](https://developer-community.icims.com/applications/applicant-tracking/job-portal) |
| Paylocity | Employer posting metadata where structured data is exposed | No consolidated adapter. The official employer feed is credentialed. [Paylocity job feed](https://recruiting.paylocity.com/recruiting/api/feed/documentation) |

Arbeitnow is a second broad option with an accessible, credential-free feed geared toward European markets. Jobicy was selected for its documented public reuse terms, remote focus and separate publication and expiry fields. [Arbeitnow Job Board API](https://www.arbeitnow.com/blog/job-board-api)

The starter boards cover Kinsta, Contentful, Customer.io, Fueled, Pantheon, Vercel, Webflow, Help Scout, Sanity and Ashby. Their live counts and open roles change. They are seed data the applicant can disable. Newly saved supported postings offer an explicit watch action in Fielddesk. Discovery also suggests unwatched boards from saved opportunities. Recognition validates the board address, while its first refresh establishes whether it returns usable data.

## Add a discovery-capable provider

1. Confirm the provider's supported public read API, typical response size, pagination, identity and publication semantics. Identify what the user must supply, such as a board URL. Add its board recognition and bounded reader to `internal/platforms/discovery.go`, or follow the fixed public feed operation in `discovery_jobicy.go`.
2. Reuse the provider's existing identity parser and `Metadata` and `PostingSource` projection. Keep the provider client independent of saved searches, storage and the applicant. Return usable observations alongside an error for a partial check. Leave missing dates unset.
3. Update Go's Discovery availability description and wire the source into refresh. An existing supported URL uses the normal intake path. Keep the feed ID and source link external when identity is unresolved. Add a fixture for the wire format and a material malformed, incomplete or identity-mismatch case.
4. Probe a public source and verify a search, persisted observation and explicit import in an isolated workspace. Check the actual accepted operation before making a coverage claim. Discovery, posting retrieval, application capture and Fill have separate capabilities and verification.

Deferred coverage includes remote keyword queries, additional public employer feeds and explicit stale versus closed status checks. The current aggregated feed scans a bounded recent catalog and evaluates the local saved searches against it. The initial package is for local Apple Silicon qualification. Distribution signing, notarization and owner acceptance remain separate.
