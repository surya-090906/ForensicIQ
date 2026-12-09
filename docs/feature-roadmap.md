# Feature roadmap from field research

Researched 10 December 2026 from public sources. Findings are summaries of those
sources, not verified statistics; vendor surveys are commercially sponsored and
news items are secondary. Nothing here is legal advice. Items marked **needs
validation** require interviews with real investigators before commitment.

## Problems the research supports

| Problem | Evidence | What it means for ForensicIQ |
| --- | --- | --- |
| Data volume and backlog dominate examiner workloads | [Exterro survey](https://www.exterro.com/resources/3-findings-from-survey-of-digital-forensic-investigators) (70% rank volume top-two); [Cellebrite 2025 survey](https://cellebrite.com/en/industry-trends-survey-2025/) (reported multi-week backlogs, limited review time) | Triage first: fast ingest, dedupe by hash, prioritized review queues, "what changed" views. Measure time-to-first-lead. |
| Mule accounts and bank insiders move proceeds across states | [CyberPeace](https://cyberpeace.org/resources/blogs/inside-indias-cyber-fraud-economy-bank-insiders-crypto-and-mule-accounts), [Hyderabad arrests](https://www.moneylife.in/article/hyderabad-police-bust-mule-account-racket-32-bank-staff-among-52-arrested-in-operation-octopus-20/80255.html), [The Week](https://www.theweek.in/theweek/current/2026/08/14/how-gaps-in-banking-and-policing-are-fuelling-cyber-fraud.amp.html) | Cross-case, case-authorized account and identifier matching; an account-recurrence view across a user's own cases; shared identifiers stay leads. |
| Frozen money stays stuck; victims report delays | [Gujarat Samachar](https://english.gujaratsamachar.com/news/national/cybercrime-in-india-rs-1600-crore-frozen-in-bank-accounts-as-victims-allege-bribery-delays) (allegations, not findings) | Recovery tracker already separates hold from refund; add release-request tracking with deadlines and an auditable status trail visible to the victim. |
| Victims complain in local languages, sometimes only with a call recording | [Telangana multilingual 1930 assistant](https://the420.in/telangana-cyber-crime-ai-helpline-1930-money-recovery/), [Bhashini overview](https://www.impriindia.com/?p=62546), [MeitY on Indian-language services](https://www.outlookbusiness.com/start-up/digital-services-in-indian-languages-essential-to-combat-cyber-frauds-says-meity-secretary) | Multilingual UI and voice dictation (this release); audio and call-recording intake with transcript as a *derived* artifact; translation shown beside the original, never replacing it. |
| Electronic evidence needs a hash and an expert-completed certificate in court | [Supreme Court on s.63(4) BSA](https://www.livelaw.in/top-stories/supreme-court-rejects-challenge-to-s634-bsa-mandating-hash-value-disclosure-for-electronic-evidence-535950), [explainer](https://blog.ipleaders.in/electronic-evidence-under-the-bsa-2023/) | Draft (not issue) a section 63 certificate pre-filled with the hash, collection method and custody trail; authorized expert completes Part B. Needs legal review. |
| Vendors are adding AI triage, transcription, authenticity checks | [Magnet Copilot](https://magnetforensics.com/blog/magnet-axiom-8-6-magnet-copilot-offline-ai-capabilities-and-more), [Cellebrite Spring 2026](https://www.forensicfocus.com/webinars/inside-the-cellebrite-spring-2026-release/) | Our differentiator stays provenance and invalidation, not model power. Offline model with citation checks. |

## Shipped

Backend routes and web views for each, covered by tests, an offline end-to-end
acceptance test, a real-server smoke job and browser end-to-end tests in CI:

1. Evidence passport and ingestion, typed lookup, source-linked graph, timeline with
   unknown offsets, findings, full-text search.
2. Claims, corrections that mark dependents stale, reviewer approval gate, revalidation.
3. Canonical transactions (duplicate receipts), recovery tracker (hold is never recovery).
4. Hash-chained audit trail; verified manifest and section 63 drafting aid (never issued
   or certified); independence and gap rules; authenticity review (always unresolved);
   read-only what-if scenarios.
5. Tasks with dependencies, handover package, institution requests (simulated sending only).
6. Victim portal (guided intake, reviewer-approved updates, points to 1930 and
   cybercrime.gov.in, never files official reports).
7. Optional model assistant (local or opt-in hosted for synthetic data) with deterministic
   fallback; collapsible sidebar, hash routing, command palette, dashboard, 8-language
   UI and browser voice input.
8. Seeded synthetic training-dataset generator and an unexecuted LoRA notebook.

## Still open

| Item | Why it is not done |
| --- | --- |
| Kaggle baseline result and LoRA experiment | The smoke kernel has not left Kaggle's queue; LoRA waits on a passing baseline. |
| Audio and call-recording intake (roadmap 9) | Needs validation with real investigators and a local transcription benchmark first. |
| Native-speaker review of the 7 non-English UI languages and of playbooks | Needs people; translations are marked unreviewed in code and UI. |
| Legal and domain review (section 63 wording, playbooks, institution requests) | Needs authorized legal review; the software only drafts. |
| Production identity, PostgreSQL, isolated parser workers, signed audit checkpoints, restore drills | Out of scope for the synthetic demo build; see the blueprint's production gates. |
| Accuracy metrics on labelled cases | Needs a reviewed evaluation set; synthetic acceptance runs are not metrics. |

## Principles that stay fixed

Synthetic data only in the repo; server-side authorization on every route; a
shared identifier is a lead; unknown stays unknown; the model drafts and humans
and deterministic rules decide; no autonomous accusations or account actions.
