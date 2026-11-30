.DEFAULT_GOAL := help
VENV := .venv
PY := $(VENV)/bin/python

help: ## Show available commands
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

install: ## Create the virtualenv and install dependencies
	python3 -m venv $(VENV)
	$(VENV)/bin/pip install --upgrade pip
	$(VENV)/bin/pip install -e ".[dev]"

db-up: ## Start local PostgreSQL (Docker)
	./scripts/dev-db.sh up

db-down: ## Stop local PostgreSQL
	./scripts/dev-db.sh down

migrate: ## Apply database migrations
	$(VENV)/bin/alembic upgrade head

migration: ## Create a migration: make migration m="describe change"
	$(VENV)/bin/alembic revision --autogenerate -m "$(m)"

seed: ## Load demo data (wipes the local database)
	$(PY) -m pathwise.cli.seed --reset

run: ## Run the API with auto-reload on http://127.0.0.1:8000 (docs at /docs)
	$(VENV)/bin/uvicorn pathwise.main:app --reload --port 8000

test: ## Run the test suite
	$(VENV)/bin/pytest

lint: ## Lint, format check and type check
	$(VENV)/bin/ruff check src tests migrations
	$(VENV)/bin/ruff format --check src tests migrations
	$(VENV)/bin/mypy src

fmt: ## Auto-format and fix lint
	$(VENV)/bin/ruff format src tests migrations
	$(VENV)/bin/ruff check --fix src tests migrations

maintenance: ## Archive old raw events, prune ended sessions (safe daily; see cli/maintenance.py)
	$(PY) -m pathwise.cli.maintenance run

storage: ## What takes space in the database and logs
	$(PY) -m pathwise.cli.maintenance report

check: lint test ## Everything CI runs

.PHONY: help install db-up db-down migrate migration seed run test lint fmt check maintenance storage
