.PHONY: up down reset logs smoke config

up:
	@if [ ! -f .env ] && [ -f .env.example ]; then cp .env.example .env; fi
	docker compose up -d --build

down:
	docker compose down

reset:
	docker compose down -v

logs:
	docker compose logs -f --tail=100

smoke:
	python scripts/smoke_test.py

config:
	docker compose config -q
