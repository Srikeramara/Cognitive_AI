# Pathwise backend

FastAPI + PostgreSQL API for the Pathwise cognitive assessment platform. Everything runs locally:
the database in a Docker container on `127.0.0.1:5544`, logs and uploaded files under `backend/var/`.
No cloud services are used, and AI features are not enabled (see [docs/architecture.md](../docs/architecture.md#ai-phase-not-started)).

## Quick start

Prerequisites: Python 3.12+, Docker (Docker Desktop or Colima).

```bash
cd backend
make install        # virtualenv + dependencies
make db-up          # local PostgreSQL (creates `pathwise` and `pathwise_test` databases)
make migrate        # apply Alembic migrations
make seed           # demo data: fictional institute, CY1101, 60 students, 3 analysed assessments
make run            # http://127.0.0.1:8000/docs
```

Without `make`, run the commands in the [Makefile](Makefile) directly.

### Demo sign-in (local seed data only)

| Role | Institute code | Email | Password |
|---|---|---|---|
| Admin | `AIT` | `admin@aranya.example` | `Pathwise@2026` |
| Faculty | `AIT` | `meera.iyer@aranya.example` | `Pathwise@2026` |
| Student | `AIT` | `arjun.sharma@aranya.example` | `Pathwise@2026` |

All 60 seeded students share the demo password; emails follow `first.last@aranya.example`.
The seed refuses to run when `PATHWISE_ENVIRONMENT` is `staging` or `production`.

In Swagger UI (`/docs`), call `POST /api/v1/auth/login`, copy `access_token`, then press **Authorize**.

### Sign-in sessions and exam length

Who decides what:
- **Faculty** choose each test's length (presets 30 min to 3 h, or any number of minutes).
- **The institute admin** sets the ceiling (default 4 h, up to 10 h) and a suggested length per test
  type (quiz 30 min, unit test 1 h, mid-sem 2 h, end-sem 3 h), under *Settings → Exams and sign-in*.
- **PwD compensatory time** always comes on top of the faculty's length (3 h at 1.33× = 4 h).

How long people stay signed in:

| Device | Cookie | Ends after | Hard limit |
|---|---|---|---|
| "Keep me signed in" ticked (own phone or laptop) | persistent | `remember_me_days` without use (default 30; admin: off, 7–90) | 90 days from sign-in |
| Not ticked (shared or lab computer, the default) | deleted when the browser closes | `idle_timeout_minutes` without activity (default 60; admin: 15 min–4 h) | 12 hours from sign-in |
| **A test is running** | — | **never before the test's deadline + 15 min**, whatever the above say | — |

- Only real activity (typing, tapping, scrolling) keeps a shared-computer session alive. An open but
  abandoned tab on a lab PC signs out on time. A running test keeps its session alive even when the
  student works on rough paper without touching the screen.
- **Access token**: 15 minutes, `Authorization: Bearer …`, refreshed silently a minute before expiry.
- **Refresh token**: an `httpOnly`, `SameSite=Strict` cookie scoped to `/api/v1/auth` (`Secure` in
  production). Stored server-side only as a SHA-256 hash (`auth_sessions`) and rotated on every use.
- **Theft detection**: an old refresh token reused more than 30 s after rotation revokes the session
  and writes `auth.refresh_reuse_detected` to the audit log. Within 30 s it's treated as two tabs.
- **Signed-in devices** (Account page; `GET /auth/sessions`): device, last active, whether it's kept
  signed in or has a test running. Sign out one device or all others remotely.
- **Revocation**: signing out ends the session on the server. Changing your password signs out your
  other devices. An admin password reset or deactivation signs out all of them.
- **Mid-test fallback**: if a session ends during a test anyway (say an admin reset the password), the
  test page asks for the password in place. Nothing typed is lost.

## Everyday commands

| Command | What it does |
|---|---|
| `make test` | Unit + integration tests (integration uses the separate `pathwise_test` database) |
| `make lint` | ruff lint, format check, mypy `--strict` |
| `make check` | Everything CI runs |
| `make migration m="add x"` | Autogenerate a migration after changing models |
| `make seed` | Rebuild demo data (wipes the local database) |
| `make storage` | What takes space: biggest tables, rows, log files |
| `make maintenance` | Daily housekeeping: archive raw interaction events a year after results, prune ended sign-in sessions (add `--dry-run` via `python -m pathwise.cli.maintenance run --dry-run`) |
| `python3 ../scripts/test_failures.py list` | Open test failures (every failing test is recorded; see `test-failures/README.md`) |
| `python -m pathwise.cli.bootstrap …` | Onboard a real institute and its first admin (password prompted) |

## Project layout

```
backend/
├── src/pathwise/
│   ├── main.py              # app factory: middleware, routers, health checks
│   ├── core/                # config, logging, errors (RFC 7807), security, storage, pagination
│   ├── db/                  # declarative base, naming conventions, async session, model registry
│   ├── api/                 # dependencies (auth, role guards), v1 router aggregation
│   ├── modules/             # one package per bounded context
│   │   ├── identity/        # institutions, users, roles, sign-in
│   │   ├── academics/       # programmes, terms, courses, units/topics, CO/PO (OBE), offerings, PwD provisions
│   │   ├── question_bank/   # questions + assessment profile, review workflow
│   │   ├── assessments/     # papers, blueprint check, lifecycle
│   │   ├── attempts/        # delivery, answers, interaction events, grading, aggregation
│   │   ├── analytics/       # rule engine, item analysis, CO attainment, insights, replay, notes
│   │   ├── privacy/         # DPDP consent notices, consent records, data export
│   │   └── audit/           # append-only audit trail
│   └── cli/                 # seed (demo data) and bootstrap (onboarding)
├── migrations/              # Alembic (async)
├── tests/unit|integration/
└── scripts/dev-db.sh        # local PostgreSQL helper (works with or without docker compose)
```

Each module follows the same shape: `models.py` (SQLAlchemy), `schemas.py` (Pydantic API contracts),
`service.py` (business rules, authorisation, audit), `router.py` (thin HTTP layer).

## Where data lives

| Data | Location |
|---|---|
| Relational data | PostgreSQL container `pathwise-postgres`, Docker volume `pathwise_pgdata` |
| Application logs | `backend/var/log/pathwise.log` (JSON lines; rotated at midnight, older days gzip-compressed to about 1/8 the size, 30 days kept; successful health probes aren't logged) |
| Interaction events | `interaction_events` table (append-only, idempotent per attempt + sequence number). Each attempt's active time is saved at submission and the device once per attempt, so reports never need the raw events again; `make maintenance` archives them a year after results are released (the replay then says so) |
| Large report payloads | `student_insights.details`, `assessment_reports.report` and `ai_generations.output` (JSONB, LZ4-compressed by PostgreSQL) |
| Audit trail | `audit_logs` table (who viewed or changed what, with request id) |
| Uploaded course material | `backend/var/storage/courses/<course_id>/` |

Every HTTP response carries an `X-Request-ID` header; the same id appears in log lines, audit
entries and error bodies, so a user-reported problem can be traced end to end.

## Question types and marking

| Type | Marked by | Notes |
|---|---|---|
| Single- / multi-correct MCQ, true/false, assertion–reason | Automatically | Per-question negative marks (NEET/JEE Main style); optional JEE Advanced partial credit for multi-correct |
| Numeric | Automatically | Tolerance and unit |
| Short answer | Automatically when it matches an accepted answer (case, spacing, full stops ignored), otherwise by faculty | Optional rubric |
| Long answer | Faculty, against a rubric (criteria earn points; common mistakes may deduct) | Points are relative and scale to the question's marks in each paper |

Written answers are marked question by question on anonymous scripts (`/faculty/assessments/<id>/marking`).
Results can't be released while any answer is unmarked. Papers can offer internal choice ("answer 11(a)
OR 11(b)"): the better alternative counts once, alternatives are numbered as printed (5(a), 5(b), then 6) on every
screen and in the analysis text, and shuffled papers keep them together. **Paper tests** (written in the exam hall) get question-wise
marks entry (`…/marks`: paste from Excel, absentees, either/or totals); they are analysed like online tests,
without timing.

## After the exam: paper, records, revaluation, moderation, integrity

| Feature | Where | Notes |
|---|---|---|
| **Printable question paper** | `/print/assessments/<id>` (`GET …/print`) | A4, institute header, CO and Bloom's (K) level per question, "OR" between internal choices. `?scheme=1` adds answer keys, accepted answers and the rubric in marks; asking for the scheme is audited |
| **Marks register** | `GET …/exports/marks.csv` | Question-wise marks per student (roll order), totals, absentees, answers still to mark. UTF-8 with BOM so Excel opens it correctly. Audited |
| **CO attainment sheet** | `GET …/exports/co-attainment.csv` | One test's sheet. Per CO: questions, students assessed, average %, students attaining, level 1-3, by the institute's attainment rules (default 60% of the CO's marks; 50/60/70% of students). Internal choice counts the alternative the student was credited for. For the whole course see the next section |
| **Revaluation** | Student feedback page → faculty `/faculty/assessments/<id>/revaluation` | Written answers and any paper-test question, within the institute's window after results (admin setting, default 7 days, 0 = off). One request per answer; faculty re-mark with the same rubric and reply; marks may go up or down |
| **Moderation** | Assessment page → moderator `/faculty/assessments/<id>/moderation` | The teacher assigns a colleague. A stable sample (10% of marked scripts, 3-10) is second-marked blind. Agreement within 10% of the marks; a gap of 15% or more (the usual third-valuation rule) is settled by the teacher. Audited |
| **Writing integrity** | `/faculty/assessments/<id>/integrity`, admin `/admin/integrity` | Evidence that a written answer wasn't written in the exam box: pasted text (counts recorded with consent, never keystrokes), rare wording shared between students, chatbot leftovers. Levels: strong / some / weak, each with its reason; never a verdict, never changes marks. See `docs/analytics-engine.md` |

## Attainment and the course file (NBA / NAAC)

What an evaluator asks of a course, built from the marks Pathwise already holds. Nothing is stored: every
figure is recomputed from the current marks on each request (`modules/attainment`).

| Piece | Where | Notes |
|---|---|---|
| **Course attainment** | Faculty `/faculty/attainment/<class>`, admin `/admin/attainment/<class>` (`GET /offerings/<id>/attainment`) | Per CO: each test, internal (marks pooled per student across closed, fully marked tests), end-semester, direct, survey, final against the target; the mistakes several students shared on a CO below target; PO attainment through the CO-PO matrix |
| **End-semester marks** | "Enter end-semester marks" (`PUT …/end-semester-marks`) | University totals pasted as roll number and marks; the same level then applies to every CO. A college that sets its own paper enters it as a paper test of type end-semester and gets CO-wise figures instead |
| **Course-exit survey** | Faculty opens and closes it; students answer from their home page (`/student/surveys/<class>`) | One 1-5 rating per CO ("After this course I can…"). Agree or Strongly agree counts as attaining. Faculty see counts only, and nothing below 5 responses |
| **Actions taken** | On the attainment page (`…/attainment-actions`) | What the results showed and what was done, planned or done with a date: the "closing the loop" record |
| **Course file** | `/print/classes/<class>/course-file` | A4: syllabus, COs, CO-PO matrix, tests held, CO and PO attainment with the method, actions, signature lines. Class figures only, no student names |
| **Download** | `GET …/exports/attainment.csv` | The same tables for Excel. Audited |
| **Institute roll-up and rules** | Admin `/admin/attainment` (`GET /institution/attainment`) | Each programme's POs averaged over its courses; every class against the target. "Change the rules" sets the student target (default 60% of a CO's marks), level cut-offs (50 / 60 / 70% of students), internal share of direct (40%), direct share of final (80%) and the target level (2 of 3). The rules are data because institutes differ and report formats change; a single test's CO sheet follows them too |

A test counts once it is closed and every written answer is marked; practice tests never count. Programme-level
surveys (graduate exit, employer, alumni) and anything a lesson plan or attendance register holds are outside
Pathwise: the course file covers assessment and attainment only.

## AI (Gemini on Vertex AI)

Off unless `backend/.env` turns it on (see `.env.example`). Only anonymised findings packets are sent; every
answer is checked by the guard and cached, and the template wording is used whenever AI is off, over budget,
unreachable or rejected.

```bash
gcloud auth login
gcloud auth application-default login
gcloud auth application-default set-quota-project <your-project>   # local file only; nothing in the cloud changes
# Gemini 3.x is served from GOOGLE_CLOUD_LOCATION=global in our project (regional endpoints return 404)
.venv/bin/python -m pathwise.cli.ai_check              # settings, sign-in, models available (read-only)
.venv/bin/python -m pathwise.cli.ai_check --generate   # plus one small call with invented data
```

| Where AI is used | When |
|---|---|
| Student feedback summary and next steps | The first time a student opens their feedback; cached by findings |
| Class briefing | When the faculty presses "Write the briefing with AI" |
