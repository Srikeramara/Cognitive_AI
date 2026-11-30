# Pathwise: cognitive assessment platform

Don't just measure the answer; understand the path the student took to reach it.

| Folder | What it is |
|---|---|
| [`prototype/`](prototype/index.html) | Clickable static UI prototype (15 screens, localised for Indian institutions). Open `prototype/index.html`. |
| [`frontend/`](frontend/README.md) | The real web app (React + TypeScript) for admins, faculty and students, wired to the API. |
| [`backend/`](backend/README.md) | Production-structured FastAPI + PostgreSQL API. Runs fully locally. |
| [`docs/`](docs/architecture.md) | Architecture, decisions, analytics rules, roadmap. |

To run everything locally: start the API ([backend/README.md](backend/README.md)), then the web app ([frontend/README.md](frontend/README.md)), and open http://127.0.0.1:3000.
