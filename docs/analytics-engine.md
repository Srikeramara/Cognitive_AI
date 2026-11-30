# Pathwise analytics engine v2

Status: implemented and validated (deterministic engine) · AI layer built but switched off · 29 Nov 2026

## Design principles

1. **Every metric must change what someone does next.** If a number can't drive an action for a
   student, faculty member or admin, it isn't computed or shown.
2. **Trust the evidence before judging the student.** Low-effort attempts, unreached questions and
   missing consent are detected *first*. Ability, habits and diagnoses are only computed on
   trustworthy evidence, and every conclusion carries a confidence level.
3. **Explain marks, not people.** Findings are worded as observations with evidence ("chose the
   distractor that ignores the mole ratio on 5 of 7 questions"), never as labels ("weak student").
4. **Deterministic code does the heavy lifting; AI only words it.** All statistics, diagnoses, impact
   estimates and rankings are computed by tested code. An AI model, when enabled, receives a small,
   anonymised packet of already-ranked findings and may only rephrase and connect them. It cannot
   introduce numbers or claims (a guard rejects its output if it does).
5. **No surveillance metrics.** No tab-switch tracking, webcam, keystroke dynamics or time-on-platform.
   They break the consent promise and don't help learning.

## Pipeline

```
interaction events ─► per-item behaviour (dwell, visits, first-answer latency, answer trajectory)
                     │
responses + paper ──►│ 1. Evidence quality   rapid-guess flags, effort (RTE), reach, consent
                     │ 2. Measurement        Rasch ability θ ± SE and item difficulty b (effort-filtered)
                     │ 3. Diagnosis          slips vs gaps (person-fit), misconceptions, prerequisite root causes
                     │ 4. Habits             calibration, answer changes, pacing, stamina
                     │ 5. Knowledge          topic mastery across assessments (Bayesian, recency-weighted), Bloom profile
                     │ 6. Impact             every lost mark attributed to one cause → "where your marks went"
                     │ 7. Findings           typed, ranked, evidence-backed, audience-tagged
                     ▼
            student report · faculty report · class report · test-quality report · admin roll-up
                     │
                     └─► narrator: deterministic templates (default) or AI over a ≤400-token findings packet
```

Code: `backend/src/pathwise/modules/analytics/engine/` (pure functions, no I/O, unit-tested).

## Metric catalogue

Each entry lists **what it is**, **why it matters**, **who sees it**, **what it changes**, and **guards**
(when the engine refuses to conclude).

### A. Evidence quality: can we trust this attempt?

| Metric | Definition | Who / action | Guards |
|---|---|---|---|
| **Rapid-guess flag** (per answer) | Answered with total dwell below a per-item threshold: max(3 s, 10% of expected time × PwD multiplier). Based on the normative-threshold method from the response-time-effort research (Wise & Kong, 2005). | Engine: excluded from ability, mastery and habit estimates | Needs interaction-capture consent |
| **Response-time effort (RTE)** | Share of answered items showing solution behaviour (not rapid guesses). | Faculty: "talk to this student before reading the marks". Student: gentle note. Admin: low-effort share per assessment. | Under 0.80 the attempt is marked **low effort** and no ability or knowledge diagnosis is made |
| **Selective give-up** | Rapid guesses concentrated on hard items (p < 0.5), with normal behaviour elsewhere. | Faculty/student: persistence coaching, not content re-teaching | At least 3 rapid answers |
| **Reach** | Questions never viewed, and questions left blank. | Feeds pacing and marks impact | Needs capture for "never viewed" |

### B. Knowledge: what does the student know?

| Metric | Definition | Who / action | Guards |
|---|---|---|---|
| **Effort-adjusted ability θ ± SE** | Rasch (1-parameter IRT) estimate, fitted by penalised joint maximum likelihood on non-rapid answers. Puts questions of different difficulty on one scale. | Faculty sees a band (well above / around / below the class), never a rank. Students don't see θ. | Fewer than 5 trustworthy answers → not estimated |
| **Topic mastery with evidence** | Beta posterior per topic over *all* assessments in the course; recency-weighted (each older assessment counts 0.7×) and effort-filtered. Labels: **Secure** (mean ≥ 0.80 and lower 80% bound ≥ 0.60), **Developing**, **Not yet** (mean < 0.50), **Not enough evidence**. **Trend** (improving / slipping) only when the change is sizeable, passes a one-sided Fisher exact test (P ≤ 0.05 slipping, ≤ 0.10 improving) and beats the class's own shift on that topic (this test's questions may simply be harder). | Student: what to revise. Faculty: who needs what. Unlike a raw %, it knows the difference between 1/1 and 9/10. | Fewer than 2 trustworthy answers on a topic → "not enough evidence" |
| **Bloom profile** | Accuracy by Bloom's level (Remember/Understand · Apply · Analyse+). | "Knows the facts but struggles to apply them" → practice type changes | At least 2 items per band |
| **CO profile and attainment** | Share of each Course Outcome's marks obtained; class attainment level 0–3 (NBA rule). | Faculty/admin: NBA/NAAC evidence, CO-wise re-teaching | Untagged items excluded and reported |

### C. Diagnosis: why were marks lost?

| Metric | Definition | Who / action | Guards |
|---|---|---|---|
| **Slips** | Wrong answers on items the student very likely knew: P(correct \| θ, b) ≥ 0.80, or a rushed error on an item most of the class got right by a student who is otherwise steadily accurate (≥ 70%). Reported only when there are more than chance alone would produce. | Student: "checking routine" (marks are recoverable). Faculty: not a content gap. | θ must be estimable; rapid answers are counted as effort, not slips |
| **Lucky / fragile successes** | Correct answers on items with P ≤ 0.25, or answered "not sure". | Student: "revise even what you got right" | As above |
| **Person-fit lz\*** | Standardised log-likelihood of the response pattern (Drasgow, Levine & Williams, 1985). Strongly negative means an unusual pattern for the student's level. | Faculty only: look closer (slips, guessing, a bad day) | At least 10 trustworthy answers |
| **Systematic misconception** | The student picks distractors sharing the same rationale (e.g. "ignores the mole ratio") on ≥ 2 questions and ≥ 40% of the questions where that trap was offered, **and** a binomial test says that is unlikely by chance. Chance = the share of that question's wrong options carrying the tag (a tag on every wrong option says nothing). Bonferroni-corrected across the traps tested for that student (α 0.05/k, relaxed to 0.10/k when ≥ 2 picks were "very sure"). | Student: names the exact trap and the questions. Faculty: **auto-formed re-teach groups** of students sharing it. | Needs distractor rationales on questions (the editor asks for them) |
| **Prerequisite root cause** | A weak topic whose prerequisite chain (from the course's prerequisite graph, traced transitively through topics that aren't clearly mastered) is also weak. The fix starts at the deepest weak ancestor. **Chain test**: the student's level is estimated from everything *outside* the chain (leave-chain-out Rasch θ), and the chain's answers pooled must be unlikely at that level (Poisson-binomial P ≤ 0.01). Each topic is screened individually (≤ 50% correct, ≥ 20 points below the class, P ≤ 0.25), because prerequisite topics often have only 3–4 questions. | Student: "start with Mole ratios before Limiting reagent". Faculty: re-teach order and a list of who. | A gap that covers most of the paper can't hide itself (the leave-out estimate prevents that); if a fatigue reading competes, the stricter fatigue-aware rule is not applied |
| **Topic gap** | A topic under 50% correct, ≥ 30 points below the class on the same questions, with ≥ 3 questions, and unlikely given the student's level on every other topic (leave-topic-out Poisson-binomial, P ≤ 0.05 Bonferroni-corrected across topics). Shown only if no root cause or misconception already explains it. | Student: what to revise first. Faculty: small-group revision lists | A student who is behind everywhere gets the headline pattern, not a list of "gaps" |
| **Application gap** | Concepts ≥ 80% correct, application ≤ 60%, and *most application misses not already explained* by a trap, a prerequisite gap or slips. | Guided multi-step practice | If a misconception explains the misses, that's the finding instead |

### D. Thinking habits: how does the student work?

| Metric | Definition | Who / action | Guards |
|---|---|---|---|
| **Confidence calibration** | Bias = mean confidence − accuracy (+ overconfident); Brier score; resolution = accuracy when "very sure" − accuracy when unsure. Labels: well calibrated / overconfident / underconfident / confidence not informative. | Student: "trust your 'not sure' instinct and re-check those". Faculty: misconceptions held with confidence are urgent. | At least 6 rated answers |
| **Answer-change intelligence** | Counts of wrong→right, right→wrong and wrong→wrong changes, plus the **net marks effect**. Research (Kruger, Wirtz & Miller, 2005) shows changes usually help, so we measure each student's own record rather than advising "trust your first instinct". | Student: "your second thoughts earned +4 marks, keep reviewing", or "cost 3 marks: change only with a clear reason" | At least 2 changes |
| **Pacing** | Time used vs allowed; **time-allocation fit** (Spearman ρ between time spent and each question's expected time); early over-investment; end-of-test rush (rapid-answer rate in the last 25% vs the rest); unreached questions → **time trouble**. | Student: concrete pacing plan. Faculty: if many students are in time trouble, the paper is too long. | Needs capture; ρ needs 6 viewed items |
| **Stamina** | Difficulty-adjusted residual (observed − Rasch expected), by the order the student saw the questions: a halves test (drop ≥ 20 points, z ≤ −1.8) or a steadier position-trend test (t ≤ −2.3). Then a **joint model** (logistic regression with item difficulty as offset, holding a position effect *and* an effect for the student's shaky topics) separates fatigue from a topic gap that happened to sit late: fatigue stands only if the position effect is still clear (z ≤ −1.5). Between −1.5 and −2.3 both readings fit, so the drop is shown to faculty only, at low confidence, naming the competing topics. | Student: practise full-length papers. Faculty: shorter sections, or a short check to tell fatigue and a gap apart. | ≥ 16 trustworthy answers; topics must appear in both halves (otherwise topic order confounds position) |
| **Slow on multi-step problems** | Application questions take ≥ 1.5× the expected time (≥ 1.25× when it explains a "correct but slow" headline) while still mostly right, *and* clearly slower than on concept questions (≥ 1.2×). | Timed fluency practice, not re-teaching | Someone slow at everything is a different conversation |
| **Speed–accuracy profile** | Accuracy × effort-filtered time ratio → fluent / correct-but-slow / fast-but-error-prone / slow-and-incorrect, plus **low effort**. | Headline pattern; always shown with evidence | Low effort overrides the others |

### E. Impact and priorities: what to do next

| Metric | Definition | Who / action |
|---|---|---|
| **Where your marks went** | Every lost mark is attributed to exactly one cause, in this order: not reached → rapid guess → changed a right answer → slip → misconception → prerequisite gap → not yet learned. The parts add up to the total marks lost. | Student and faculty: the clearest single view of what to fix |
| **Recoverable marks** | Not reached + rapid guess + changed-right + slip + misconception: losses a habit change or one targeted lesson can recover. | Student: motivation ("6 of your 12 lost marks are within quick reach") |
| **Top actions** | Findings ranked by marks at stake × confidence; at most 3 for students, with the questions to revisit. | Student: a plan, not a dashboard |

### F. Class and faculty

| Metric | Definition | Action |
|---|---|---|
| **Teaching moves** | Class-wide findings ranked by total marks lost × students affected, e.g. "Re-teach 'ignores the mole ratio': 14 students, 52 marks". Every move lists the students and questions behind it. | What to do in the next lecture |
| **Re-teach groups** | Students sharing a systematic misconception, or the same recurring mistake in written answers ("from your marking"), grouped with their questions. | A 15-minute targeted session instead of re-teaching everyone |
| **Talk to first** | Low-effort attempts, stamina drops, unusual response patterns. Reasons shown; no ranking. | Mentoring conversations |
| **Test reliability** | KR-20 (Cronbach's α for right/wrong items) and standard error of measurement. | Is this paper precise enough to grade on? |
| **Speededness** | Share of students who didn't reach the last 10% of questions or rushed them. | Paper too long, or expected times wrong |
| **Item health** | Corrected point-biserial, difficulty p, Rasch b vs tagged difficulty, distractor efficiency (distractors chosen by under 5% don't work), ambiguity, and **time calibration** (observed median vs expected, with a suggested expected time). | Fix or retire questions; better blueprints |

### G. Institution (admin)

| Metric | Action |
|---|---|
| **Assessment quality index** per assessment (reliability, speededness, flagged items, low-effort share) | Spot papers that can't support fair grading, across courses |
| **PwD adequacy**: time trouble and unreached rate for students with provisions vs others | Is compensatory time enough? |
| **Evidence coverage**: share of attempts with interaction capture | How much of the analytics is timing-informed |
| **Engagement health**: low-effort share over time | Early sign of assessment fatigue |
| **CO attainment roll-up** | NBA/NAAC reporting |

### H. Written answers, paper exams and Indian marking schemes

Most college internals and university exams in India are written by hand, and competitive exams use
negative marking. The engine treats all of it as evidence on the same scale.

| Metric / rule | Definition | Who / action | Guards |
|---|---|---|---|
| **Credit** | Every answer carries a credit from 0 to 1: marks awarded ÷ marks (an MCQ is 0 or 1; a long answer marked 9.1/13 is 0.7). Mastery, item difficulty p, Bloom and CO profiles use credit, so a mostly-right derivation isn't counted as "wrong". Negative marks count as 0 for knowledge (the penalty is a strategy cost, below). | Everyone: "3.9 of 5" instead of "4 right, 1 wrong" | Statistical tests that need right/wrong (Fisher, chain tests) count credit ≥ 0.5 as right |
| **Partly right** (marks-impact cause) | Marks dropped in written answers that earned some credit. | Student/faculty: what the rubric shows was missing | Not counted as recoverable: it may need re-teaching |
| **Recurring written error** | A common mistake from the rubric (e.g. "missing or wrong units", "compares masses instead of moles") ticked by the marker on **≥ 2 answers and on at least half** of the answers whose rubric lists it. Mistakes are matched across questions by their wording. | Student: names the habit and the questions (recoverable marks). Faculty: a re-teach group "from your marking" and a teaching move ("show one marked script, have them correct their own") | Only where the mistake was possible; a single occurrence is not a pattern |
| **Cost of guessing** (negative marking) | Marks lost to penalties, and how many penalised answers were rapid or rated "not sure". Flagged when ≥ 2 marks were lost, ≥ 2 were unsure guesses, and unsure guesses are at least half of the penalised answers. | Student: "skip when you can't eliminate two options" (JEE/NEET strategy, not knowledge) | Only on papers with negative marks |
| **Internal choice** | "Answer 11(a) OR 11(b)": the better alternative counts once towards marks and maximum; the alternative not chosen is not "left blank". Alternatives are labelled as printed (5(a), 5(b), then 6) in findings, the class plan and every screen; payloads carry `question_labels` only where a label differs from the position. | Totals and analysis stay fair; students see "not attempted: you answered 5(a)" | Per either/or group; shuffling moves a group as one block |
| **Paper tests** | Faculty enter question-wise marks (or paste them from a spreadsheet). They become ordinary attempts: mastery, prerequisite gaps, CO attainment and class plans all work. There is no timing, so pace patterns read "not enough data" and timing findings simply don't appear; such tests are skipped (not counted as a break) when a pace pattern's streak is reported. | NBA-ready CO attainment from question-wise marks | An unattempted cell is "left blank" (0) |

Results can't be released while any written answer is unmarked; the assessments list shows "Mark N
answers" as the next step.

### I. Writing integrity (online written answers)

Not an "AI detector". Published detectors are unreliable and biased against non-native English writers
(OpenAI withdrew its own classifier for low accuracy; Liang et al., 2023, *Patterns*), and most of our
students write in their second language. So the engine reports evidence it can stand behind, each signal with
its strength and its reason, and text style alone is never more than a weak sign.

| Signal | Family | Rule | Level |
|---|---|---|---|
| Pasted | Process | ≥ 80% of the inserted text was pasted, one paste ≥ 200 characters | Strong |
| Partly pasted | Process | ≥ 30% pasted, one paste ≥ 100 characters | Moderate |
| Text arrived untyped | Process | ≥ 200 characters, but typed + pasted < half of it (an extension or tool) | Moderate |
| No corrections | Process | ≥ 80 words, nothing pasted, < 2% deleted (copying from another screen looks like this; so does a careful writer) | Weak |
| Shared wording | Similarity | Two answers ≥ 40 words sharing rare 5-word phrases (not in the question, model answer or rubric, and used by fewer than max(3, 5% + 1) scripts): ≥ 50% of the shorter answer and ≥ 36 shared phrases strong; ≥ 30% and ≥ 20 moderate | Strong / moderate |
| Chatbot text | Text | "As an AI language model", "I hope this helps", "Certainly! Here's…" | Strong |
| Chat formatting | Text | Markdown **bold** or ### headings, LaTeX in a plain answer box | Moderate |
| Chatbot words, typography | Text | ≥ 2 words chatbots overuse (delve, tapestry…) in ≥ 60 words; ≥ 3 subscripts, arrows or em dashes. Taught phrases ("furthermore", "in conclusion") never count | Weak |

An answer's level is its strongest signal; moderate signals from two different families corroborate into
strong; weak signs never add up. Students with exam provisions are capped at moderate on process signals
(dictation and assistive keyboards can look like pasting). The writing record is counts only (typed,
pasted, deleted, pastes, largest paste), kept only with interaction-capture consent, sent as increments and
summed on the server so a reload doesn't erase it. Paper tests have no record. Viewing the report is audited.

### J. Course attainment (NBA / NAAC)

Arithmetic, not inference: `modules/attainment/calc.py` is pure and unit-tested figure by figure.

| Figure | Rule | Why this way |
|---|---|---|
| A student attains a CO | Their marks on the CO's questions, pooled across every counted internal test they sat, are at least the target share (default 60%) | Pooling per student is steadier than averaging test-wise levels when a test has only two or three questions on a CO. An absent student is judged on the tests they sat |
| Class level 0-3 | Share of assessed students attaining, against the cut-offs (default 50 / 60 / 70%) | The usual NBA convention; the cut-offs are the institute's |
| Internal choice | Only the alternative the student was credited for is assessed for its CO | Alternatives can test different COs |
| End-semester | University totals: one level for every CO. A question-wise end-semester paper: a level per CO | Affiliated colleges receive totals only |
| Direct | Internal x 40% + end-semester x 60% (defaults) | A missing part drops out and the other carries its weight, so mid-semester figures still mean something and are labelled provisional |
| Indirect | Course-exit survey: share answering Agree or Strongly agree, by the same cut-offs | One rule for marks and opinions. Hidden below 5 responses |
| Final | Direct x 80% + indirect x 20% (defaults), compared with the target level (default 2) | A survey alone never establishes attainment |
| PO from a course | Mean of the mapped COs' final levels, weighted by mapping strength 1-3 | A PO with nothing behind it is blank, not 0 |
| Programme PO | Mean over the programme's classes that have a figure | Programme-level surveys stay outside Pathwise |

A test is counted only when closed and fully marked: on the demo class a quiz with 22 answers still to mark
had been counted with those answers at 0, which pulled one CO to 36% for a reason that had nothing to do with
the students. For each CO below target the page lists the mistakes several students shared (from the class
reports of section F), which is where the "action taken" usually starts.

### Deliberately not computed

Leaderboards and percentile ranks for students, "learning styles" (not supported by evidence), personality
labels, single-test "at-risk" predictions, raw click counts, time-on-platform, tab-switch or focus
tracking.

## AI layer: spoon-fed, budgeted, guarded

Code: `backend/src/pathwise/modules/analytics/ai/`. **Default provider: `disabled`.** With
`PATHWISE_AI_PROVIDER=gemini` it uses **Gemini on Vertex AI** (Google's `google-genai` SDK) in the project
and region from `GOOGLE_CLOUD_PROJECT` / `GOOGLE_CLOUD_LOCATION`, signed in with Application Default
Credentials (`gcloud auth application-default login`). Pathwise only calls `generate_content` (and a
read-only model list in `python -m pathwise.cli.ai_check`); it never deploys, enables or creates anything
in Google Cloud. Responses are requested as JSON with a low thinking level and a 20 s timeout; thinking
tokens count as output for the budget. Tests and end-to-end runs never call a model.

**Where AI earns its tokens**, and where it doesn't:

| Use | Calls | Why AI | Fallback |
|---|---|---|---|
| Faculty class briefing | 1 per assessment | Connects 6–8 ranked class findings into a lecture plan | Template |
| Student narrative | 1 per student per assessment, generated lazily when the student first opens feedback, then cached | Turns 3–5 findings into one encouraging paragraph | Template (always available) |

Everything else (statistics, diagnoses, rankings, marks impact, item quality, attainment) is
deterministic. AI never sees raw events, names, roll numbers or answers.

**Packet** (what the model would see): ≤ 400 tokens of compact JSON containing the course code,
assessment code, score, the top findings with codes, numbers, impact and question numbers, topic
mastery labels and strengths. Identity is pseudonymised.

**What the first real runs taught us** (12 demo students on Gemini 3.8 Flash): every answer passed the
original guard, yet some named the engine's pattern ("a fast but error-prone pattern"), quoted raw
statistics ("accuracy of 0.69", "a positive bias of 0.32"), wrote "6.0 marks", and a class briefing opened with
"Sir". So the student packet no longer carries the pattern label, sends proportions as whole percentages and
whole marks as integers, and uses the student's wording for where marks went; the guard rejects pattern names,
statistics jargon and decimals in student text, and gendered forms of address in any text.

**Guard**: the output must be valid JSON matching the schema and cite only finding ids that exist.
Every number in the text must appear in the packet, and diagnostic or labelling words ("lazy",
"dyslexic", "weak student") are rejected. On any failure the template narrative is used, and the
call is logged.

**Cost control**:
- Packets are hashed and outputs cached, so re-running analysis with unchanged findings costs nothing.
- The static system prompt sits first, so provider prompt caching applies.
- Each institution has a monthly token budget; once it is reached, generation pauses and templates are used.
- Usage is recorded per call (input/output tokens).

**Preview**: `GET /attempts/{id}/ai-preview` and `GET /assessments/{id}/ai-preview` show the exact
packet, a token estimate and an estimated cost from the configured prices, without calling any model.

## Validation: how often is each diagnosis right, and how often wrong?

A strict teacher shouldn't have to take the engine's word for it. `python -m pathwise.cli.validate_engine`
simulates whole classes taking a 28-question diagnostic paper (stoichiometry, with a real prerequisite
chain: mass ↔ moles → mole ratios → limiting reagent). Each class has 40 ordinary students plus 10
students with one planted behaviour each. Every student gets their own random question order. Answers
and interaction events go through the same grading and aggregation code the platform uses, then the
engine runs. The simulator's knobs (`cli/simulation.py`) are explicit: ability, pace, rapid guessing,
traps, slips, answer changes, confidence, fatigue, early over-investment, topic penalties.

**Sensitivity**: share of runs where the planted student received the expected diagnosis, and nothing
contradicting it. **False-alarm rate**: share of the 4,000 ordinary students who received that concern.
100 simulated classes (5,000 students), seed 1000:

| Planted behaviour | Detected | | Finding (on ordinary students) | False alarms |
|---|---|---|---|---|
| Fluent (no concerns) | 100% | | Low effort | 0.0% |
| Correct but slow on multi-step | 97% | | Misconception | 0.3% |
| Rapid guessing → low effort | 100% | | Prerequisite root cause | 1.3% |
| Misconception, held confidently | 99% | | Topic gap | 2.1% |
| Prerequisite gap (root identified) | 96% | | Slips | 3.2% |
| Careless slips | 93% | | Second-guessing | 4.3% |
| Second-guessing (right → wrong) | 100% | | Time trouble | 0.1% |
| Time trouble (over-invests early) | 100% | | Second-half drop | 2.6% |
| Fatigue | 89% | | Slow on multi-step | 4.6% |
| PwD student with 1.33× time (must *not* look slow) | 100% | | Unusual response pattern | 1.5% |

Cross-diagnosis confusion (a planted student also getting another scenario's signature) is ≤ 5% for
every pair (a misconception is never reported a second time as a prerequisite gap). A regression test (`tests/unit/test_engine_validation.py`) fails the build if any diagnosis
drops below 70% detection or any concern rises above 7% false alarms.

**Where the remaining misses come from**, honestly:
- *Fatigue (11%)*: in some runs, simulated fatigue doesn't show up in the answers (the late questions
  happened to be easy), or a late-sitting topic explains the drop as well as fatigue does. In the second
  case the engine now says "uncertain: could be a gap in X" to faculty rather than guessing.
- *Prerequisite (4%)*: with 4 questions on the root topic, a student guessing 2 right is ambiguous. The
  engine then names the next topic up as the root (still the right chain, one level off).
- *Slips (7%)*: a strong student who slips only twice is statistically indistinguishable from bad luck.

**Seeded demo class** (`make seed`, Unit Test 3 · Diagnostic, 60 students, shuffled papers): 9 of the 10
scenario students get exactly the planted diagnosis. The tenth (Swathi Singh, prerequisite gap) gets the
chain one level up (Mole ratios → Limiting reagent) because her root-topic questions happened to come
at Q2 and Q5 (right) and Q18 and Q22 (wrong). That also looks like fatigue, so faculty see an uncertain
"second-half drop: could also be a gap", hidden from the student.

### Lessons for question papers

- Put **at least 4 questions on each prerequisite topic**; with 3, a weak student guessing 2 right hides
  the gap.
- For misconception detection, the trap must be **offered on several questions** (a ratio that isn't
  1 : 1, so "ignores the mole ratio" is a distinct option) and tagged in the distractor rationale.
- **Interleave topics** in the paper or shuffle per student. If topics come in blocks, fatigue and a
  late topic gap can't be told apart, and the engine says so instead of guessing.

## Where it shows up

| Screen | What's there |
|---|---|
| Student · Feedback | The short version, where your marks went (quick wins marked), a numbered plan tied to findings, "start here" chain, recurring traps, exam habits, topic mastery with uncertainty, question strip coloured by cause. No pattern names, no comparisons with classmates. |
| Faculty · Student insight | Ranked findings with severity, confidence and an "how the engine decided" panel; can these marks be trusted (effort, ability band, person-fit); where the marks went; habits; mastery with ranges; what an AI model would see. |
| Faculty · Class insights | Teaching plan (moves with the students and questions behind each), where the class lost marks, is this test fair and reliable (KR-20, SEM, speededness, PwD), re-teach groups with names, talk to first, class AI-briefing preview with whole-class token estimate. |
| Admin · Assessment quality | Every analysed test: verdict, reliability ± SEM, ran out of time, low effort, PwD time trouble vs others, questions to review, top teaching move. |
| Faculty · Attainment | Per class: CO attainment test by test, internal, end-semester, survey and final against the target; shared mistakes behind each gap; actions taken; PO attainment; the printable course file. |
| Admin · Attainment | Programme outcomes averaged over courses, every class against the target, and the rules everything is calculated with. |
| Student · Home | The course-exit survey while it is open. |
