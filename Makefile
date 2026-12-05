.PHONY: dev
dev:
	@test -r .env || { echo 'Copy .env.example to .env and set local database credentials first.'; exit 1; }
	@set -a; . ./.env && cd backend && exec python3 scripts/dev.py
