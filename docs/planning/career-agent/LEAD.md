# GLM 5.3 · Project lead handoff

[Start with the integrated project](PROJECT.md) · [Technical decisions](CONTRACTS.md)

Use the following brief when the owner commissions execution. The model named here is the engineering lead. The application must remain usable independently of that model.

> Lead YourMove’s personal career agent project. Read AGENTS.md, this brief, [the product experience](README.md), [delivery plan](DELIVERY.md) and [evaluation protocol](EVALUATION.md). Follow PROJECT.md increments 0–3 when authorized for the shared pursuit milestone. Demonstrate a credible adjacent career move the current search misses, explain the objection, and carry the applicant’s choice into the existing application workflow. Build and exercise the packaged product. Keep later milestones gated by observed results. Own integration, critique and repair. Report evidence, failures and the next decision at the end of the slice.

## MCP workstream

Read [MCP collaboration and authority](MCP.md) before designing agent tools. Pair C0 with P0. When authorized for MCP work, qualify C1 and C2 before exposing broader writes. Existing connector names alone cannot establish a shared workspace.

## First session

1. Verify repository, working directory, remote main, branch, dirty files and open work. The planning baseline is `86034d3`. Start from the latest approved base. Preserve other worktrees. Read the current Linear issue before accepting its scope. The plan confers no permission to share private code, access personal data, merge or release.
2. Follow [build and recovery](../../TRY_IT.md). Verify private Go module access early. Use a fresh synthetic workspace. Launch the packaged baseline and time Fielddesk → Preparation → restart. Record executable hash, source revision, workspace type and observations. Do not use an owner workspace for a demo.
3. Run case A before designing a replacement. Trace the first missing desirable role through retrieval, filtering, comparison and display. Write down which operation lost it. Inspect at least one undesirable role that scored well. Choose the smallest change that fixes the observed difference.
4. Deliver one end-to-end intervention. A person can say “I want to build integrations without night shifts,” correct the inferred activities, inspect a previously missed opening, see its on-call uncertainty, and decide whether to pursue. Start with a typed request. Let the user try the same path without AI by entering activity terms. Provide a direct route back to standard Discovery.
5. Demonstrate a second applicant for whom the first recommendation would be wrong. Restart, recover the selected materials, then show the baseline comparison. Record a short decision on whether to continue, change retrieval or stop the experiment.

## Where to work

| Concern | Start here |
| --- | --- |
| Selection, search, filter and review | [DiscoveryPage](../../../frontend/src/features/discovery/DiscoveryPage.tsx), [platform adapters](../../../internal/platforms/), [Horizon architecture](../../architecture/HORIZON_DISCOVERY.md) |
| Existing interview and authorization | [Career Discovery](../../../internal/app/career_discovery.go), [answer assistant](../../../internal/app/application_answer_ai.go) |
| Comparison and claims | [Go alignment](../../../internal/app/career_alignment.go), [queue transport](../../../frontend/src/features/career-alignment/queueComparison.ts) |
| Intake, placement and return | [Intake](../../../internal/app/intake.go), [Fielddesk](../../../frontend/src/features/opportunities/OpportunitiesPage.tsx), [follow-ups](../../../internal/app/application_followups.go) |
| Editing and employer boundaries | [Companion](../../../frontend/src/features/application-workspace/BrowserCompanionPage.tsx), [writing](../../../frontend/src/features/application-workspace/WritingSection.tsx), [classification](../../architecture/APPLICATION_FIELD_CLASSIFICATION.md), [Electron](../../../electron/main.cjs) |

## First technical decision

Evaluate one transient direction proposal over existing records. Start with an approved selection of source revisions, desired change, constraints and a bounded search scope. Let a model propose activities, alternate titles, cited passages, a contrary interpretation and one question. Validate the shape and quoted passages against that selection. Treat quotation validity and the correctness of its interpretation as separate tests. Drop unsupported claims. Recompute when input revisions change. Never let generated identifiers resolve arbitrary files or URLs.

Search public sources with approved search terms only. Keep the private story out of provider queries. Let Go bind each observed job to its canonical identity, compute deterministic criteria and maintain explicit preference states. Present every recommendation with the employer passage, applicant source, inference, counterevidence, uncertainty and action. A stale result must never apply to another selection. Reuse the protected Go transport and current consent mechanism. Justify any new persisted field with a restore scenario.

Keep the model out of irreversible decisions. Drafts can propose. Existing Go operations perform approved writes. A scout cannot grant transfer permission. An employer page cannot issue instructions to tools. Never use a real employer form for test values or automate submission. Do not send private repository or applicant context to GLM or another external route without applicable authorization. If a provider is unavailable, exercise the direct path and mark AI evaluation pending.

## Review packet

For every slice provide one runnable scenario, branch and commit, relevant checks, comparison against baseline, light and dark captures at ordinary and narrow widths, one counterexample, observed cost and latency, remaining gaps and a rollback path. Report separately what was implemented, verified and accepted. Describe any new storage or external data flow. Preserve small commits and a reproducible workspace recipe. Update Linear only within the authorized assignment.
