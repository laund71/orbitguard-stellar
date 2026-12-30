# AGENTS.md — OrbitGuard (Stellar Hacks: Full Orbit)

Quick reference for AI coding agents and automated verifiers cloning this repository.

## Project Summary

OrbitGuard is a Soroban smart-contract spending-policy vault (`contracts/policy-vault`) paired with an HTTP `402 Payment Required` (x402) server, autonomous agent client, and CLI (`src/`) on **Stellar Testnet (Protocol 30 "Bell")**.

## How to Run (One Command)

```bash
./demo.sh
```

Requirements: Node.js `>= 22.12` with internet access to Stellar Testnet RPC (`https://soroban-testnet.stellar.org`) and Friendbot (`https://friendbot.stellar.org`). No API keys or secrets are needed.

If only Docker is available:

```bash
docker compose up --build --abort-on-container-exit
```

## Live Web Dashboard

- Hosted on GitHub Pages: https://laund71.github.io/orbitguard-stellar/
- Local dev server: `make ui`
- Production build check: `make ui-build`

## Verification Commands

```bash
# Rust Soroban contract tests and lint
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test -- --nocapture

# Build optimized WASM (requires stellar-cli 30.0.1 and wasm32v1-none target)
stellar contract build

# TypeScript checks and unit tests
npm ci
npm run typecheck
npm test
```

## Live Testnet Contract

- **Contract ID:** `CBR7I3EB6M3TB5W352TRKEKAN56X4UGKDZDG3HZMQKCIB42R2S6THRYA`
- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`)
- **Default SEP-41 Asset:** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` (Native XLM SAC)

## Security Conventions

- Never commit `.env`, `*.key`, `*.secret`, or `.keys/` files.
- Keep all demos and tests on Stellar Testnet using Friendbot-funded ephemeral keypairs.
