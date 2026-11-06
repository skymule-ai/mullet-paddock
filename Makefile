.PHONY: install dev dev-open ros2-dev ros2-down sim-dev sim-down frontend-dev test test-sitl lint build

# Development runs against the sibling mullet-sim flies real PX4 SITL drones with mullet_core, headless.
MULLET_SITL_DIR ?= ../mullet-sim
SIM_CONFIG ?= config/paddock.yaml
ROS2_DOMAIN = $(shell sed -n 's/^ROS_DOMAIN_ID=//p' .env.ros2 2>/dev/null)

install:
	cd gateway && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"
	cd frontend && npm install

ros2-dev:
	@if [ ! -f .env.ros2 ]; then echo "Missing .env.ros2. Copy .env.ros2.example to .env.ros2."; exit 1; fi
	docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml up --build

ros2-down:
	@if [ ! -f .env.ros2 ]; then echo "Missing .env.ros2. Copy .env.ros2.example to .env.ros2."; exit 1; fi
	docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml down

sim-dev:
	@if [ ! -f .env.ros2 ]; then echo "Missing .env.ros2. Copy .env.ros2.example to .env.ros2."; exit 1; fi
	$(MULLET_SITL_DIR)/run.sh --headless --config $(SIM_CONFIG) --domain $(or $(ROS2_DOMAIN),42)
	docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml up --build

sim-down:
	-docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml down
	$(MULLET_SITL_DIR)/stop.sh

# Gateway (ros2-dev) and vite together in one terminal; Ctrl-C stops both.
# Once both answer, dev-open prints the UI link and opens it (NO_OPEN=1 to skip the browser).
dev:
	$(MAKE) -j3 ros2-dev frontend-dev dev-open

dev-open:
	@until curl -sf localhost:8000/api/health >/dev/null && curl -sf localhost:5173 >/dev/null; do sleep 1; done; \
	  echo; echo "  Paddock UI ready: http://localhost:5173"; echo; \
	  [ -n "$(NO_OPEN)" ] || xdg-open http://localhost:5173 >/dev/null 2>&1 || true

frontend-dev:
	cd frontend && npm run dev

test:
	cd gateway && .venv/bin/python -m pytest
	cd frontend && npm test

# Simulator up, gateway detached, live test, everything down again whatever the result.
test-sitl:
	@if [ ! -f .env.ros2 ]; then echo "Missing .env.ros2. Copy .env.ros2.example to .env.ros2."; exit 1; fi
	$(MULLET_SITL_DIR)/run.sh --headless --config $(SIM_CONFIG) --domain $(or $(ROS2_DOMAIN),42) \
	  && docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml up -d --build \
	  && timeout 60 sh -c 'until curl -sf localhost:8000/api/health >/dev/null; do sleep 1; done' \
	  && (cd gateway && MULLET_SITL_LIVE=1 .venv/bin/python -m pytest tests/test_sitl_live.py); \
	  status=$$?; docker compose --env-file .env.ros2 -f docker/docker-compose.ros2.yaml down; \
	  $(MULLET_SITL_DIR)/stop.sh; exit $$status

lint:
	cd frontend && npm run lint

build:
	cd frontend && npm run build
