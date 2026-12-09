# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Investigators reviewing assigned digital-evidence cases. Supervisors and reviewers are secondary users in the demo authorization model.

## Product Purpose

ForensicIQ is a Rust-first digital evidence review application. It helps investigators work through synthetic cases and trace findings to sources so conclusions can be reviewed and corrected responsibly.

## Positioning

The product emphasizes source provenance, human review, and showing which conclusions need review when a source changes. It is not an autonomous attribution engine.

## Operating Context

The service covers creating a case, listing assigned cases, evidence ingestion with an evidence passport, and investigation views (typed lookup, source-linked graph, timeline, basic findings). The current API uses a local synthetic demo and SQLite.

## Capabilities and Constraints

The existing service supports authenticated case creation and membership-scoped case reads. Claim review and invalidation is the next planned increment. All access checks remain server-side. Development uses synthetic data only; local demo bearer tokens are not production identity management.

## Evidence on Hand

The repository contains the ForensicIQ Master Blueprint at `C:\Users\Lohith k\Downloads\ForensicIQ_Master_Blueprint.pdf` (kept outside Git), engineering and model-development plans, a Rust API, synthetic-data generator, and Kaggle model smoke notebook. No real case evidence or customer testimonials are available; do not fabricate them.

## Product Principles

- Link findings to reviewable sources.
- Preserve uncertainty; shared identifiers do not prove identity.
- Keep human reviewers in control of consequential conclusions.
- Enforce case scope in the server, not only in the interface.
- Keep real evidence, credentials, datasets, and model weights out of Git.
