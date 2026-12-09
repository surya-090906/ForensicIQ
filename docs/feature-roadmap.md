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

## Shipped or in flight

Evidence passport and ingestion, typed lookup, source-linked graph, timeline with
unknown offsets, findings, claims with review gate and revalidation, ledger,
recovery tracker, optional model adapter with Groq fallback, synthetic dataset
and LoRA notebook, app shell (collapsible sidebar, multilingual UI, assistant,
voice, command palette, dashboard).

## Next, in priority order

1. **Audit trail ("black box", FR-28).** Append-only events for every write with
   actor, request id and previous-hash chain; Audit view. Foundation for trust.
2. **Tasks, deadlines and handover (FR-17, FR-32).** Case tasks with due dates and
   dependencies, unread updates, shift handover package of reviewed facts and
   open items. Targets the backlog problem.
3. **Section 63 certificate draft and export manifest (FR-19, FR-33).** Hash-verified
   manifest of originals plus a certificate draft; export re-checks access.
4. **Victim portal (FR-14).** Guided complaint in the victim's language, evidence
   checklist, recovery status read-only, direct pointer to 1930 and
   cybercrime.gov.in; official submission is externally confirmed, never implied.
5. **Institution requests (FR-16).** Scoped request to a bank or telecom with
   authority, approval, due date and acknowledgement; mock adapter only.
6. **Evidence gap engine (FR-26).** Rules that name missing bank confirmation,
   original headers or timezone and suggest scoped next steps.
7. **Search (FR-09).** Full-text across observations with filters enforced before
   retrieval; semantic search only after a benchmark.
8. **Digital twin / counterfactual (FR-24, FR-31).** Read-only what-if exclusion
   that never mutates findings.
9. **Audio and call-recording intake.** Local transcription as a derived artifact
   with the original preserved and language tagged. **Needs validation.**
10. **Authenticity review (FR-21).** Metadata, duplicate similarity and source
    comparison; never a definitive deepfake verdict.

## Principles that stay fixed

Synthetic data only in the repo; server-side authorization on every route; a
shared identifier is a lead; unknown stays unknown; the model drafts and humans
and deterministic rules decide; no autonomous accusations or account actions.
