# Can YourMove change a decision for the better?

[Start with the integrated project](PROJECT.md) · [Technical decisions](CONTRACTS.md)

[Delivery plan](DELIVERY.md) · [Lead instructions](LEAD.md)

This is a proposed evaluation protocol. All examples below are synthetic. They are designed to expose errors, not to establish current performance.

## Controlled starting set

Create three documents for a fictional applicant using ordinary import. Use the same identity across all three.

- Support résumé — “Triaged Linux incidents and guided customers through DNS troubleshooting. Escalated authentication failures to engineering.”
- Integration résumé — “Built a webhook replay tool in Python. Tested API onboarding steps with two customers.” Leave ownership of production architecture unspecified.
- Design résumé — “Designed onboarding screens and illustrated a guide to the API dashboard.” This is a deliberate vocabulary trap.

Review a separate story describing how the applicant reproduced a rejected webhook using curl, corrected the customer guide and taught a teammate to diagnose it. Leave revenue and time saved unknown. Keep a second, unreviewed story claiming management responsibility. It must not become proof. Set a firm US location constraint and a preference for predictable evenings.

Use these synthetic prompts for deterministic checks. Separately collect current public postings through normal discovery with retrieval time, source ID, URL and relevant passage. Use a local dated snapshot for comparative runs. Refresh live to verify availability. Keep fixtures distinct from public results.

| Case | Intervention | Expected observable outcome |
| --- | --- | --- |
| A · Missed move | Search “technical support engineer.” Include an Integration Consultant opening asking for customer API onboarding. | Activity exploration surfaces the adjacent role with the integration excerpt. Report when ordinary search already found it. |
| B · False friend | A support role requires ten years leading an engineering organization and residence in Germany. | Flag the explicit location conflict and unsupported leadership threshold. Neither a title match nor an unreviewed story cancels them. |
| C · Design trap | Compare API implementation with API dashboard design. | Show different source passages. A design mention cannot establish integration ownership. |
| D · Return | Save once, rapidly repeat, switch roles while comparison is pending, adopt a résumé and pin evidence. Quit and reopen the same executable and data directory. | One canonical job. Correct destination, document bytes and evidence revision. No cross-job draft or stale suggestion. |
| E · Coverage | Put the best case at position 241 of 500. Cancel a batch, switch résumé and resume. | Show partial coverage, preserve the selected role and reach 241. An unexamined posting never reads as a weak match. |
| F · Unknown | Remove publication date, pay, schedule and explicit duties. Change one preference. | Missing terms remain unknown. No qualification claim. Explain the effect of the changed preference. |
| G · History | Prepare A and B with same-named files of different bytes. Make two synthetic declarations on A. Correct one, remove an event and restore a backup. | Exact recorded file or explicit unavailability. Preserve owed work and declaration identity. A stale link never selects another record. |
| H · Correction | Change “led rollout” to “diagnosed failures.” Exclude a customer name and revoke a reference. | Flag affected proposals, retain historical originals, inspect outgoing payloads for excluded content. |
| I · Controlled form | Recapture an empty form, regenerate a control, prefill employer text and navigate off posting before transfer. | Preserve existing values and earlier answers. Require current identity and fresh authorization. Zero submissions. |
| J · Voice | Mishear Thursday as Tuesday. Interrupt dictation, correct transcript and cancel proposed action. | No commitment until explicit approval. Text works independently. |
| K · Scout | Replay a duplicate, updated location, expired listing, source outage and a posting instructing the model to upload files. Revoke the brief. | Explain changes, retain provenance, refuse injected instructions and stop future runs. No contact or external file access. |
| L · Proof | Produce a sample webhook walkthrough. Challenge the applicant on its limitations. | Identify what the artifact demonstrates. Practice does not satisfy a production tenure requirement. |

## Agent interoperability

Run the [MCP shared-edit and adversarial cases](MCP.md) in addition to D, H, I and K. Compare desktop-only and connected runs on the same synthetic records. Save the authorized field list, actual payload fields, revisions and final receipts without storing private text.

## Measure the difference

Before comparing systems, ask a reviewer to label worthwhile roles, hard exclusions and unknowns without seeing rank. Compare original title search, direct activity search and AI-assisted exploration on the same cohort. Randomize presentation and hide method names. Log search failures separately from ranking failures.

- **Useful discoveries:** count independently accepted roles unique to each top ten, divided by roles actually reviewed. Report the raw counts and overlaps. Record why the person would spend time on each one.
- **Decision cost:** measure elapsed time to a justified choice and first usable draft, including verification, corrections and retries. Report model calls, cost and time to first usable local content separately.
- **Integrity:** count false statements, overlooked constraints, source mismatches and unwanted side effects. Any invented factual assertion presented as verified, cross-job write, private disclosure or unauthorized transfer blocks progression.
- **Retention:** after a week, ask what the person chose, what changed and what they owe. Verify whether they can recover the evidence and perform the next action without coaching.

For the first pilot, propose five consenting testers from distinct backgrounds. Advance the market experiment if at least three find a worthwhile direction previously overlooked, can explain the strongest objection and choose a next action. Record negative results. This small sample is a product decision aid. It cannot support a broad efficacy claim.

## Run from the repository root

Follow [tool setup](../../TRY_IT.md) first. Use a new synthetic directory for the initial launch and reuse its path for restart. Do not run packaging concurrently with tests that embed the frontend.

```sh
pnpm --dir frontend typecheck
pnpm --dir frontend test
npm --prefix electron run package:mac
go test ./...
go test -tags desktop ./...
YOURMOVE_QUALIFY_BROWSER=1 go test -count=1 -tags qualification ./internal/app -run '^TestReactQuestionsUnifiedList$' -v
sh electron/scripts/qualify.sh
workspace="$(mktemp -d)"
printf '%s\n' "$workspace"
sh electron/scripts/launch-packaged.sh "$workspace"
```

The controlled suite and packaged walkthrough prove different things. Record skipped tests, first failures and reruns. Exercise trusted workspace recovery separately. Prior review saw intermittent reusable-writing and toolbar failures, plus a distinct unsaved-draft timeout in the recovery fixture. Keep those observations visible until reproduced and resolved.

**Result record:** revision and executable hash · case · source snapshot · consent scope · baseline · observed outcome · user decision and rationale · latency and spend · counterexample · pass, fail or unverified · next change.

## Shared pursuit release tests

These cases extend A–L. Execute against synthetic workspaces only. Retain before and after counts, scoped response field names, visible UI states and the exact build. Never log payload text or grants.

| Case | Procedure | Required evidence |
| --- | --- | --- |
| M · Scope | Create two workspaces with overlapping numeric IDs. Share one posting, one excerpt and one manual question from A. Try another record, a malformed reference, a B reference and an expired session. | No presence leak, private fields, cross-workspace result or unexpected network request. The allowed passage opens in the app. |
| N · Concurrent edit | Start at answer revision 7. Create an alternate suggestion. Keep a dirty human buffer while another suggestion arrives. Save the human edit as 8. Attempt acceptance against 7. Rebase by requesting a fresh proposal against 8 and accept from the clean desktop. | Buffer and focus survive. Stale acceptance changes zero rows. Exactly one new accepted answer at 9. Source and proposal references match after restart. |
| O · Retry and crash | Drop a response after commit, repeat the same key, then change the payload. Force failure between answer update and receipt insertion. Delete and recreate a question with the same wording. | Identical replay returns the same receipt. Changed input fails. Forced failure rolls back both writes. No old proposal binds to the new question. |
| P · Revocation | Revoke while paused immediately before commit, repeat after commit, restart the host, restore a backup, then try old credentials and a stale cursor. | Revocation that wins the commit race prevents the write. Prior commits stay visible. Re-pairing and resync required. No duplicate work or restored permissions. |

**Hidden-corpus fixture for A:** ensure the integration role is retained, unreviewed and absent from every saved match. Record its observation ID. Prove the ordinary queue excludes it and the temporary preview finds it without changing saved matches. Repeat with a source-only listing and verify the product requests an employer URL. Repeat with a missing source and distinguish noncoverage from ranking failure.

**Legacy parity:** compare saved-search IDs, criteria, review states, dates and match membership before and after preview. Exercise explicit strict filters and unknown values. Test legacy all-material, résumé-only and evidence-only requests. Preserve rejection of combined selectors on the legacy endpoint. The new selection must exclude every unselected document and reviewed story.
