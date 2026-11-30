# Frontend guide

Pathwise web app: `frontend/` · React 19 + TypeScript (strict) + Vite + Tailwind CSS v4 + TanStack Query +
React Router 7 + react-hook-form + openapi-fetch. Audience: Indian colleges (admin, faculty, students).
Many students use phones, so every screen must work at 390 px wide.

## Run it

```bash
cd backend && make db-up && make run      # API on :8000 (seeded demo data: make seed)
cd frontend && npm install && npm run dev  # app on http://127.0.0.1:3000 (proxies /api → :8000)
npm run api:types                          # regenerate src/api/schema.d.ts after backend contract changes
```

Demo sign-in: institute `AIT`, password `Pathwise@2026`, admin `admin@aranya.example`,
faculty `meera.iyer@aranya.example`, student `arjun.sharma@aranya.example`.

## Structure

```
src/
  api/          client.ts (typed `api` + `unwrap` + ApiError), session.ts, schema.d.ts (generated, never edit)
  auth/         AuthProvider (useAuth, useUser, RequireRole, HOME_FOR_ROLE)
  app/router.tsx  every route, lazy-loaded per page
  components/
    ui/         primitives.tsx (Button, ButtonLink, Card, CardHeader, Badge, Input, Select, Textarea, Field,
                Switch, Spinner, Skeleton, Callout, EmptyState, ErrorState, Meter, StatCard, Avatar, PageHeader)
                overlays.tsx (Modal, ConfirmDialog, Tabs, DataTable, Stepper, ToastProvider/useToast)
    charts.tsx  PatternBadge, Ring, BarList, heatClass, QuadrantScatter, LineChart, PathStrip
    layout/     AppShell (sidebar / mobile drawer + bottom bar), nav.ts
  features/<area>/  one file per page (default export), plus local components/hooks for that area
  lib/          format.ts (IST dates, pct, marks, durations, labels), patterns.ts, queries.ts (shared hooks + keys), csv.ts
```

## Conventions

- **Data**: `useQuery({ queryKey, queryFn: () => unwrap(api.GET("/api/v1/...", { params })) })`. Types come
  from `Schemas["UserOut"]` etc. After a mutation, `queryClient.invalidateQueries` for affected keys.
  The backend contract lives in `backend/src/pathwise/modules/*/router.py` and `schemas.py`, or at
  http://127.0.0.1:8000/docs.
- **Errors**: mutations use `onError: toast.error` (it shows `ApiError.friendly`); page loads use `<ErrorState>`.
  Loading uses `<Spinner/>` or `<Skeleton/>`. Lists that can be empty show `<EmptyState>` with the next action.
- **Forms**: react-hook-form. Every input sits in `<Field label htmlFor>` with a matching `id`, so it is
  accessible and Playwright can use `getByLabel`. Validate on the client too; show field errors inline.
- **Actions**: no dead buttons; every button does something real. Irreversible or high-impact actions
  (publish, close, release, deactivate, import) go through `<ConfirmDialog>`. Success shows a toast.
- **Copy**: Indian English (analyse, programme, enrolment), plain and encouraging, especially for students.
  Dates via `formatDate` / `formatDateTime` (DD Mon YYYY, IST). Marks as `40/50`. Use CO, BTL, PwD, DPDP terms.
- **Colour**: brand (indigo) for primary actions and selection; teal for growth and success; amber only for
  attention or flags; rose for errors and incorrect answers. Learning patterns always use
  `PatternBadge` / `patternMeta()` colours. Never encode meaning by colour alone; pair it with text.
- **Layout**: pages start with `<PageHeader title description actions breadcrumbs>`; content in `<Card>`s on a
  responsive grid (`grid gap-5 lg:grid-cols-3`). Tables use `DataTable` with `hideOnMobile` for minor columns.
- **Workflow ease**: each screen should make the next step obvious, with one primary button. Prefer
  checklists, steppers and inline actions over deep navigation.

## Testing

- Type check `npx tsc -b --noEmit` · lint `npx eslint src e2e` · unit `npm test`.
- **Everything, in parallel:** `npm run test:e2e:all` runs all four browser suites (student + sign-in, admin,
  faculty authoring, faculty insights) at once, each against its own seeded backend. It takes about 1 minute,
  covers 89 tests on desktop plus phone (Pixel 7) checks, and writes logs to `test-results/e2e-*.log`.
- After a write, refresh caches with `refreshQueries(qc, ...keys)` from `lib/queries.ts` (it cancels in-flight
  requests first, so a list never keeps a response fetched before the write committed).
- End-to-end: `npx playwright test` (Chromium). Global setup migrates and reseeds an isolated database, and
  Playwright starts its own backend and Vite on separate ports. Parallel runners use different values:
  `E2E_DB=pathwise_e2e_admin E2E_API_PORT=8002 E2E_WEB_PORT=4174 npx playwright test e2e/admin --project=desktop`.
- Specs live in `e2e/<area>/*.spec.ts`, use helpers from `e2e/helpers.ts` (`login`, `USERS`, `expectToast`,
  `trackPageErrors`), and should cover every flow and button on their screens, including validation and
  error paths. Tag one test per area with `@mobile` in its title to also run on the Pixel 7 project.
- Visual review: with the dev server running, `node scripts/screens.mjs <outDir> <admin|faculty|student> /path ...`.

## Seeded demo data (what tests can rely on)

Institute **AIT** (Aranya Institute of Technology, Bengaluru). Programme BTECH-CSE (PO1, PO2). Term
"Odd Semester 2026-27". Course **CY1101** Fundamentals of Chemistry (3-1-0-4), Units I–V, CO1–CO5,
taught by Dr. Meera Iyer in section A of the term. 60 students, roll numbers 24CSE1001–24CSE1060 (Arjun Sharma
24CSE1047, Ananya Rao 24CSE1012, Rahul Singh 24CSE1033, Sneha Patil 24CSE1051, Fatima Sheikh 24CSE1020);
student index 7 (24CSE1008) has PwD compensatory time 1.333×. Assessments: UT-1, UT-2, MSE-1 (results
released, analysed; MSE-1 item 19 flagged possibly ambiguous), QZ-3 Quiz 3 · Solutions (published, open
now for 7 days), MSE-2 (draft, no questions). Two consent notices are published.
