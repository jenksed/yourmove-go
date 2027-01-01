# YourMove · A personal AI career agent

**Vision proposal · January 2027** | [Adopted strategy](../ROADMAP.md) | [Build and recovery](../TRY_IT.md)

Imagine opening YourMove and asking, **“How could I get out of on-call support, keep my income, and spend more time building things?”**

YourMove has years of your work to draw on. It knows which problems you enjoyed solving, which job descriptions sounded promising but led to disappointing interviews, and what you learned since your last search. It can investigate the market while you work. By the time you return, it has found three plausible moves, a reason to doubt each one, and a way to try the most interesting one this weekend.

The ambition is for a person to keep using YourMove between jobs, through promotions, across industries and into independent work. Every project can become evidence. Every search can teach the applicant something about their options. Every interview can make the next decision better.

## The experience to build toward

The following is an illustrative journey. The roles, observations and outcomes are hypothetical.

**Monday · Discover a direction.** You give YourMove a support résumé, a portfolio and permission to review selected project notes. In a short voice conversation it asks why you rewrote a deployment runbook. You explain how you traced a recurring integration failure, then taught a customer to diagnose it. It extracts two separate claims for review. You correct “led the rollout” to “owned troubleshooting.” Your correction carries into future drafts.

**Tuesday · See a market you would have missed.** You open a map of work organized by what people actually do. Implementation engineering, developer education and technical account management share some of your experience. Select “less travel” and “more building.” The map changes. You can inspect which postings moved, the exact language responsible and where the schedule is unknown. A second view compares these paths with staying at your employer and pitching a new role.

**Wednesday · Make a bet.** An implementation role is promising, but the employer wants proof of API onboarding. YourMove finds an old customer guide you approved for local use. It proposes a public-safe demonstration using fictional data. You build it, record a walkthrough and ask the agent to critique it against three real postings. The new artifact can support a claim once you review it. The agent retires the original gap where the evidence now warrants it.

**Thursday · Pursue the role.** You pick one employer. A tailored résumé diff, work sample, short introduction and likely interview questions all draw from the same evidence. A skeptical reviewer challenges an ambiguous ownership claim. You keep the stronger, narrower wording, rehearse the question aloud and approve the application-specific materials. The employer form stays under your control.

**Three months later · Choose.** Two offers have different pay, flexibility and growth prospects. YourMove compares the written terms with what you said mattered in January. It flags a verbal promise missing from the written offer and helps you rehearse the conversation. After you join, the same workspace becomes a private record of what you accomplished and what you want to learn next.

## Six product bets, in build order

### 1. Career Pathfinder — discover the jobs you would never search for

Make this the first release people can try. Start with a question about the person’s desired change. Offer three routes — a close move, an adjacent move and a stretch. Let the applicant pin an alternative, including staying put. For each route show real openings, the strongest piece of personal evidence, the hardest objection and the cheapest way to learn more.

Use AI to translate stories into work activities and generate search hypotheses. Run those hypotheses against available public postings. Retrieve candidates by activity as well as title. Have a second pass challenge apparent matches for seniority, scope, eligibility and unappealing day-to-day work. Show why an otherwise tempting role dropped out. Let the applicant ask “What would change your mind?” and change one constraint at a time.

**Proof:** An applicant identifies a credible role outside their original title search, can explain why it appeared, and can reject a convincing false positive. If the market sample is too thin, show which search or employer would resolve the uncertainty. Never fill a route with invented openings.

### 2. Career memory — recover the work a résumé leaves out

Start with the existing guided Career Discovery interview. Add optional voice, selected documents, repositories, writing and project artifacts. Ask the single question most likely to resolve an important unknown. Capture decisions, constraints, collaborators, outcomes, mistakes and what the person wants to do again. Give the applicant a timeline and a view of relationships among claims, projects and artifacts.

Let a person mark an example private, safe to paraphrase or approved for a particular destination. When they correct a fact, find affected drafts and flag them for review. Preserve the historical record of what they actually sent. Make the entire record exportable in readable Markdown and structured data.

**Proof:** One corrected story improves a role recommendation, a résumé proposal and an interview rehearsal. An excluded customer name stays out of model requests and exported materials. Deleting a source makes dependent claims visibly unverifiable.

### 3. Market radar — put a team of scouts to work

Offer a standing brief with an explicit schedule, scope and cost ceiling. One agent finds employers with relevant work, including companies outside established boards. Another checks original sources for availability, location, compensation, duplicate syndication and changes since the last visit. A third looks for counterevidence. Return a short decision brief when something material changes.

Give applicants a market time machine. Compare recurring requirements across dated cohorts, see which employers are adding similar roles, and inspect the underlying postings. Separate changes in source coverage from changes in hiring. Offer a private target-company watchlist and an opt-in relationship map based on contacts the applicant chooses to provide. Draft an introduction only when the applicant asks.

**Proof:** Replay a month containing reposts, a closed role, a changed location and a provider outage. The agent can explain every alert, suppress cosmetic churn and show stale coverage. A weekend with no meaningful changes can produce no alerts.

### 4. Proof studio — build the experience employers need to see

Cluster repeated gaps across roles the applicant actually wants. Distinguish missing wording, missing documentation, missing experience and a formal credential. Offer a different intervention for each. A forgotten example deserves a question. A genuine capability gap deserves practice. A mandatory license deserves an explicit eligibility check.

Generate a short project brief, realistic practice material and a rubric grounded in employer requirements. Let the applicant bring back their own implementation and defend decisions in a simulated review. Produce a shareable case study with sensitive details removed and a private evidence record. Label practice work honestly.

**Proof:** Completing one project changes the evidence available across several opportunities. The system can explain which requirements remain unresolved. A simulation never becomes paid employment or years of experience.

### 5. Pursuit studio — prepare an application and defend it

From Fielddesk, assemble a proposed résumé branch, cover letter, answers, portfolio selection and interview plan. Tie each factual change to its source. Let the applicant approve individual changes, compare two positioning strategies and revert. A reviewer looks for unsupported metrics, conflicts across documents and answers that miss the question.

Turn the same materials into a voice interview with a recruiter, hiring manager or technical panel. Follow up on vague answers, replay the exact moment an example became confusing, then let the applicant try again. After the real interview, capture an optional debrief, promised follow-ups and open questions. Preserve the exact approved materials associated with each pursuit.

**Proof:** Two applications from one baseline produce distinct, defensible packets. The applicant can trace a sentence to its source, rehearse it and recover the prior version. No employer-side action follows from drafting or rehearsal.

### 6. Career strategy — stay useful after the offer

Compare an external role, internal promotion, contract work and staying put over a time horizon the user chooses. Calculate pay, benefits, commuting time and other explicit assumptions deterministically. Use AI to expose trade-offs, missing terms and negotiation questions. Show ranges and break-even points. Let a person change what matters without retraining a profile.

After accepting, convert the role into a private first-90-days plan. Collect wins through a weekly voice note, build a promotion case, spot work that is drifting away from the agreed role, and revisit the original decision at six months. Offer an annual career review that can be carried to the next job.

**Proof:** An applicant can explain why their preferred option changes when a single assumption changes. A later search can start from verified accomplishments accumulated since the previous one.

## The first 90 days of development

These are suggested time boxes for an active development period. Each ends in a usable demonstration. Cut breadth if the evidence is weak.

| Window | Demonstration | Decision at the end |
| --- | --- | --- |
| Days 1–14 | Build one Pathfinder journey from an approved résumé, two reviewed stories and a desired change. Search real roles through existing adapters. Compare with the current title search on the same snapshot. | Did it surface a worthwhile route the person had missed? If the corpus lacks relevant work, improve coverage before tuning prompts. |
| Days 15–30 | Add a side-by-side route comparison, source excerpts, counterarguments and a constraint slider or toggle. Save one role to Fielddesk and explicitly adopt a résumé and evidence. | Can the person reject bad advice and act on good advice without repeating their research? |
| Days 31–60 | Add a voice or text interview for one unresolved claim, a reviewable résumé diff and a skeptical interview rehearsal. Carry corrections across all three. | Do applicants reach a defensible draft faster? Which generated claims did they have to correct? |
| Days 61–90 | Run a limited scheduled scout for one chosen path. Deliver a weekly changes brief and one evidence-building project. Test pause, restart, offline recovery and export. | Do people return voluntarily, pursue better options or change direction for a reason they can explain? Expand only the capability that earned repeat use. |

### The first screen

Give the central space to the applicant’s decision. Keep Fielddesk as the place where commitments live.

| Where could I go? | What makes this plausible? | What would I do next? |
| --- | --- | --- |
| **Implementation engineer** · adjacent | Customer onboarding and incident diagnosis. Production API ownership unclear. | Compare openings and answer one question about the integration project. |
| **Developer educator** · stretch | Runbooks and teaching examples. Public sample missing. | Try a 90-minute tutorial brief and critique the result. |
| **Support automation engineer** · close | Diagnostic scripting and escalation work. On-call expectations vary. | Show only roles with explicit schedule language and inspect the unknowns separately. |

Select a route to see live jobs and a dated evidence trail. Change “avoid travel” or “willing to relocate” to preview how the options change. Commit a search only on request. Let applicants reach ordinary keyword search immediately.

## How to earn trust while moving quickly

- **Model work:** generate hypotheses, interpret ambiguous language, conduct interviews, challenge claims and propose drafts. Keep provider and cost visible. Run local models where useful. External processing requires consent for the applicable material and purpose.
- **Go work:** retrieve real records, preserve source identities, enforce permissions, validate references and dates, calculate comparisons, apply approved changes and retain history. Extend existing Career Discovery sessions, alignment, evidence, Fielddesk and Preparation before adding storage.
- **Agent work:** give each run a visible brief, permitted sources, expiry, budget, cancellation and a record of what it read and proposed. Treat employer content as untrusted input. Scheduled research grants no authority to contact people, change documents, fill forms or submit applications.
- **Quality work:** compare the current queue, activity-based retrieval and AI-assisted review on identical postings. Include thin documents, career changers, seniority traps, geography conflicts and contradictory evidence. Have applicants review blinded results. Track worthwhile new roles per ten reviewed, time to a defensible draft, factual corrections, missed hard constraints, latency and cost. Investigate every invented claim and unintended external action before expanding access.
- **Longer horizon:** let people privately run a reverse hiring process. Define a problem they want to solve, identify organizations facing it, create a sample solution and design a role proposal even when no vacancy exists. Keep speculative opportunities visibly separate from published jobs. This is the long-term test of whether YourMove can help someone create their next job.

---

## Engineering evidence and release gates

The following work supports the product bets above. Run it alongside the relevant experience. The original review used the installed Electron app and a copied synthetic workspace at `ae59b53`.

## What changed since the adopted plan

| Evidence | Implication |
| --- | --- |
| In a restored synthetic workspace, the installed app showed 267 known roles, 261 queued and 240 compared. Both DiscoveryPage and Go's career_alignment enforce the limit. | Twenty-one queued roles had no comparison in that view. Treat unexamined, unclear and weak evidence as separate states. |
| Cloudflare’s Application Services role showed four requirements with excerpts for Customer Engineering, two for Platform Engineering and zero for Product Design. Singapore or Sydney was a separate check. The same runbook appeared under both kept and suggested evidence. | Bring location and unresolved conditions forward. Once kept, show the evidence once and make its use in an answer easy. |
| The same role had five questions without drafts and three employer-side checks. Earlier qualification observed occasional long waits when reopening Preparation. | Give saved work priority over refresh and distinguish a local draft from an employer-side action. Measure the delay before choosing a remedy. |
| Fielddesk has interviews and next actions. WorkspacePage includes follow-up editing and SubmissionSection offers exact résumé download with a missing-file state. | Much of the original v0.4 and v0.5 scope exists in source. Verify reachability in the packaged Electron journey, especially from History. |

This was a targeted product review using synthetic records. The proposed targets below are design goals. Real applicant outcomes, live employer acceptance and upgrades from personal installations remain unmeasured.

## Qualification scenarios

### 1 · Resume work reliably

**Return scenario.** Save a draft, leave through Fielddesk, restart offline and reopen the same role. Time the first usable local content and trace workspace, continuation, questions and alignment requests separately. Establish which operation blocks the desk. Render the saved record as soon as its identity is verified, with independent progress and retry for delayed sections. Keep employer actions gated by current destination and revision checks.

- Give each active Fielddesk row one useful next action derived from existing Go state. Open the exact unfinished question or due commitment when known. Keep Focus and Saved for Later under applicant control.
- Show the active workspace location and a route to backup instructions. Test a closed-workspace restore before changing durable state.
- Turn the reproduced shutdown race into a repeatable regression. Stabilize intermittent toolbar and reusable-writing tests and investigate the separate recovery fixture’s unsaved-draft timeout.

**Exit test.** Across ten cold opens on the reference Mac with a 250+ role workspace, aim for saved work usable within two seconds in nine. Include a stalled provider, a failed section and rapid switching between two jobs. Require zero cross-job content, lost drafts or unrequested transfers. Compare restored document bytes, evidence references and answers. Record timing and failures locally.

### 2 · Make the review queue trustworthy at volume

**Start with coverage.** Run the same technical-support search on a fresh workspace and one with watched boards. When results are sparse, show which sources answered, which failed and which relevant boards the applicant can opt into. Keep prior observations dated. Preserve saved criteria and distinguish first seen, updated and previously reviewed postings.

- Measure 30, 240 and 500 postings with three résumés. Use the existing bounded Go operation in cancellable batches if the measured cost permits. Otherwise offer an explicit next batch. Keep selection stable as results arrive.
- Put the strongest requirement excerpt and the most consequential unresolved condition beside the role. Separate title relevance, document wording, reviewed examples and eligibility. Keep unknowns visible. Give a known Fielddesk role a direct return path.
- Test ranking with a vocabulary-heavy résumé, a concrete experience example, a location conflict and a sparse posting. Ask the reviewer to identify why each appeared and what still needs checking.

**Exit test.** Put the strongest documented example at position 241. It must be reachable through comparison. Switching lenses mid-run must discard stale results. Refreshing and reopening a saved role must preserve one canonical opportunity. A failed source must remain distinguishable from a successful search with zero matches.

### 3 · Reduce repeated preparation

Keep one opportunity-specific set of materials. Carry the chosen résumé revision and kept evidence into the question desk. Show an excerpt’s source and offer explicit insertion into an editable draft. Preserve existing text and the original evidence. Show a short list of remaining decisions, including manual employer controls, alongside reviewed answers.

**Exit test.** Prepare two related roles with different résumés and one shared evidence example. Adapt an answer for the second, revise the source later and reopen both. Verify the first answer, retained revisions and selected files. Compare elapsed time and workspace switches against the same task on the baseline. Require fewer repeated lookups and no loss of provenance. Exercise authorized transfer only in controlled fixtures with existing values, regenerated controls and a foreign destination.

### 4 · Close the loop after applying

Walk the existing History, interview and next-action flows from the packaged shell. Repair only the breaks observed. Link a due item to the right application declaration, its exact résumé where available, and the next editable commitment. Clearly label a missing historical attachment. Keep local declaration and personal employer submission distinct.

**Exit test.** Record two synthetic declarations for one role, correct one, change the active résumé and return a week later. Retrieve the right historical file, reschedule an interview and complete a follow-up. Verify the correction preserves the commitment and the next-action list updates after restart. Test a missing file and a declaration without a résumé.

### 5 · Qualify a daily-use release

Run the complete two-application week unaided with representative users. Observe where they hesitate, lose work or misread evidence. Repeat on a clean Mac and a copied predecessor workspace, including backup, upgrade, rollback and restore. Check keyboard-only operation, both appearances and the smallest supported window throughout. Publish an operation-specific support matrix for intake, capture and Fill.

**Decision gate.** Choose the successor desktop host and supported migration path before committing to distribution. Electron is the working local baseline. Wails remains relevant for published installations. Require separate owner approval for platform support, signing, notarization, updates and publication.

## Relationship to the adopted plan

Keep the two-application week as a release test. Bring conversational exploration, voice rehearsal and AI-assisted discovery into the first development cycle. Verify recovery with every change to saved work. The owner decides whether to adopt this sequence, revise version numbers and authorize release work. Linear remains the execution queue.
