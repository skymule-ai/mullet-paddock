.PHONY: install dev ros2-dev ros2-down frontend-dev gateway-dev test lint build

install:
	cd gateway && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"
	cd frontend && npm install

dev:
	docker compose -f docker/docker-compose.dev.yaml up --build

ros2-dev:
	@if [ ! -f .env.ros2 ]; then echo "Missing .env.ros2. Copy .env.ros2.example to .env.ros2."; exit 1; fi
	docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml up --build

ros2-down:
	@if [ ! -f .env.ros2 ]; then echo "Missing .env.ros2. Copy .env.ros2.example to .env.ros2."; exit 1; fi
	docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml down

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
