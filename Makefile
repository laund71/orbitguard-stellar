.PHONY: demo ui ui-build test test-rust test-ts build-contract lint docker-demo

demo:
	./demo.sh

ui:
	cd web && ( [ -d node_modules ] || npm ci --no-audit --no-fund ) && npm run dev

ui-build:
	cd web && ( [ -d node_modules ] || npm ci --no-audit --no-fund ) && npm run build

test: test-rust test-ts

test-rust:
	cargo test -- --nocapture

test-ts:
	npm run typecheck
	npm test

lint:
	cargo fmt --check
	cargo clippy --all-targets -- -D warnings

build-contract:
	stellar contract build

docker-demo:
	docker compose up --build --abort-on-container-exit
