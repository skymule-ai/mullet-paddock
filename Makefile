.PHONY: install dev frontend-dev gateway-dev test lint build

install:
	cd gateway && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"
	cd frontend && npm install

dev:
	docker compose -f docker/docker-compose.dev.yaml up --build

frontend-dev:
	cd frontend && npm run dev

gateway-dev:
	cd gateway && .venv/bin/python -m uvicorn mullet_control_gateway.main:app --reload --host 0.0.0.0 --port 8000

test:
	cd gateway && .venv/bin/python -m pytest
	cd frontend && npm test

lint:
	cd frontend && npm run lint

build:
	cd frontend && npm run build
