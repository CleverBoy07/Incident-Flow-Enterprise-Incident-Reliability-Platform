.PHONY: up down logs ps test integration

up:
	docker compose up --build -d

# Stops containers and KEEPS volumes. Deleting volumes destroys data and is
# never part of a routine workflow.
down:
	docker compose down

logs:
	docker compose logs -f --tail=200

ps:
	docker compose ps

test:
	pnpm -r build && pnpm -r test

# Real Postgres + RabbitMQ in throwaway containers (see scripts/integration.sh).
integration:
	sh scripts/integration.sh
