# Pathwise frontend

React 19 + TypeScript + Vite + Tailwind CSS v4 web app for admins, faculty and students.

```bash
npm install
npm run dev          # http://127.0.0.1:3000 (needs the backend on :8000, see ../backend/README.md)
npm run typecheck    # strict TypeScript
npm run lint         # ESLint
npm test             # unit tests (Vitest)
npm run test:e2e:all # all 89 browser tests (admin, faculty, student; desktop + phone) in ~1 minute
npm run build        # production build in dist/ (serve as static files; proxy /api to the backend)
```

Conventions, structure, colour system and testing details: [../docs/frontend-guide.md](../docs/frontend-guide.md).
