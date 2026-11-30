# Pathwise architecture

Status: phase 1 (backend foundation) · Last updated: 28 Nov 2026

## Context

Pathwise turns assessments into learning evidence. It records *how* a student reached an answer
(time per question, navigation, revisits, answer changes, optional confidence) alongside *what* they
answered, ties every question to the syllabus (units, topics, Course Outcomes), and produces
indicators for students and faculty. It is designed for Indian higher education: Outcome-Based
Education (CO/PO mapping, Bloom's levels, NBA/NAAC CO attainment), UGC PwD provisions, and the
Digital Personal Data Protection (DPDP) Act, 2023.

## System overview

```
                ┌──────────────────────── FastAPI app (pathwise.main) ────────────────────────┐
  Browser ──►   │ RequestContext middleware (request id, access log) → CORS → v1 routers       │
  (future UI)   │                                                                               │
                │  identity  academics  question_bank  assessments  attempts  analytics  privacy │
                │      │          │            │             │           │         │        │    │
                │      └──────────┴────── service layer (rules, authorisation, audit) ──────┘    │
                └───────────────┬───────────────────────────────┬──────────────────────────────┘
                                │ SQLAlchemy 2 (async, asyncpg)  │ local filesystem
                         ┌──────▼───────┐                ┌───────▼────────┐
                         │ PostgreSQL 16│                │ var/log  (JSON) │
                         │ (Docker, local)               │ var/storage     │
                         └──────────────┘                └────────────────┘
```

## Core flow

1. **Course setup**: an admin creates the programme, term and course. Faculty add units, topics,
   Course Outcomes (with Bloom's level), CO–PO strengths and topic prerequisites, and upload material.
2. **Question bank**: each question carries its *assessment profile*: topic, CO, difficulty,
   concept vs application, Bloom's level, expected time, skills, distractor rationales. It moves
   through draft → in review → approved.
3. **Assessment**: faculty build a paper; `blueprint-check` reports unit × difficulty coverage,
   CO coverage, application share and expected effort. Publishing freezes question versions.
4. **Delivery**: a student starts an attempt (consent captured per DPDP; declining still lets them sit
   the test, with capture off). PwD compensatory time extends the deadline. Answers are saved per
   item; interaction events are uploaded in idempotent batches.
5. **Submission**: grading (`attempts/grading.py`) and behaviour aggregation
   (`attempts/aggregation.py`) turn the event log into per-item time, visits and changes. Closing an
   assessment auto-submits attempts still in progress.
6. **Analysis**: `analytics/engine.py` (pure functions) produces per-attempt indicators, item
   statistics and CO attainment; `narrative.py` writes the summaries. Results are persisted, and
   re-running preserves faculty feedback.
7. **Release**: students see marks and their feedback only after results are released (configurable
   per assessment). Faculty can confirm or dismiss each insight.

## Cognitive analytics (rules-v1)

| Concept | Rule |
|---|---|
| Time ratio | time on items ÷ (expected time × PwD multiplier) |
| Pattern | accuracy ≥ 0.70 and ratio ≤ 1.20 → fluent; accurate and slow → correct-but-slow; inaccurate and fast → fast-but-error-prone; inaccurate and slow → slow-and-incorrect; under 5 items or no consent → insufficient data |
| Personal baseline | mean time ratio of the student's earlier assessments in the same class |
| Difficulty index | proportion correct (p) |
| Discrimination | p(upper 27 %) − p(lower 27 %) |
| Possibly ambiguous item | a distractor draws ≥ 25 % of the upper group and ≥ half the key's share |
| CO attainment | share of students scoring ≥ 60 % of a CO's marks → level 1/2/3 at 50/60/70 % |
| Course attainment | `modules/attainment`: the same rule across a class's closed tests, plus the end-semester exam and the course-exit survey, rolled up to POs through the CO-PO matrix; the percentages are the institute's own rules (see `docs/analytics-engine.md`, section J) |

Thresholds are settings (`PATHWISE_ANALYTICS_*`). Every insight carries its evidence and alternative
explanations and is labelled an indicator for faculty review, not a diagnosis.

## Architecture decisions

**ADR-001 Modular monolith.** One deployable with strict module boundaries (one package per bounded
context, each with models / schemas / service / router). It is simple to run on a single
institutional server, and modules can be split out later if load demands it.

**ADR-002 PostgreSQL, local first.** PostgreSQL 16 in Docker, bound to localhost only. We use JSONB
for evidence and distributions, arrays for item order, and constraints to enforce invariants
(Bloom range, CO–PO strength, window ordering). Enums are stored as VARCHAR with CHECK constraints,
not native PG enums, so adding values needs no type migration.

**ADR-003 Append-only interaction log.** Raw events are never updated; aggregates are derived at
submission and can be recomputed. `(attempt_id, sequence_no)` is unique, so client retries are safe.

**ADR-004 Deterministic engine, AI as a narrative layer.** Indicators come from transparent,
unit-tested rules. A future AI provider can only implement the `Narrator` protocol (wording) and
must not replace the numbers.

**ADR-005 Consent is optional and purpose-specific.** Interaction capture requires DPDP consent tied
to a versioned notice. Declining never blocks an assessment; analytics fall back to accuracy only.

**ADR-006 Multi-tenant by institution.** Every user and course belongs to an institution; access
helpers in `academics/access.py` enforce tenant and role scoping. Cross-tenant ids return 404.

**ADR-007 Observability.** structlog JSON logs on local disk, a request id on every request (also in
error bodies and audit rows), an audit table for privacy-relevant reads (insight views, replays,
exports), and liveness/readiness endpoints.

## Security

- Argon2id password hashing; constant-time behaviour for unknown accounts.
- Short-lived JWT access tokens (HS256, 60 min), with issuer and required claims validated.
- Role guards per endpoint plus object-level checks (faculty must teach the class; students must be enrolled).
- Answer keys never leave staff endpoints; options are relabelled after shuffling.
- Errors use RFC 7807 problem JSON, and internal errors expose no stack traces.
- Secrets and passwords are redacted from logs.

## AI phase (not started)

Planned only after explicit approval. Candidate features: syllabus → topic/CO extraction from
uploaded material, question and distractor generation, and richer narrative feedback. The
integration points already exist: `QuestionSource.AI_GENERATED`, `MaterialStatus.PROCESSED`, and the
`Narrator` protocol. Before enabling, we'll agree on the provider, what data may be sent (likely
de-identified only), consent wording, and an off-switch per institution.

## Next phases

1. ~~Frontend~~ done: React + Vite SPA in `/frontend` (see docs/frontend-guide.md).
2. Refresh tokens and SSO (Google Workspace / Microsoft 365), plus LMS/ERP integration (Moodle, Google Classroom).
3. Manual evaluation workflow for short answers; partial credit for multi-select.
4. Background jobs for analysis on large cohorts; retention job for behavioural data.
5. AI phase (with approval).
