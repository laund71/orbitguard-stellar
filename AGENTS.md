# AGENTS.md — OrbitGuard (Stellar Hacks: Full Orbit)

Quick reference for AI coding agents and automated verifiers cloning this repository.

## Project Summary

OrbitGuard is a Soroban smart-contract spending-policy vault (`contracts/policy-vault`) paired with a standard x402 v2 HTTP `402 Payment Required` server, autonomous agent client, CLI (`src/`), and live Vite dashboard (`web/`) on **Stellar Testnet (Protocol 30 "Bell")**.

## How to Run (One Command)

```bash
./demo.sh
```

Requirements: Node.js `>= 22.12` with internet access to Stellar Testnet RPC (`https://soroban-testnet.stellar.org`) and Friendbot (`https://friendbot.stellar.org`). No API keys or secrets are needed.

If only Docker is available:

```bash
docker build -t orbitguard-stellar .
docker run --rm --network host orbitguard-stellar
```

## Live Web Dashboard

- Live URL: https://orbitguard-stellar-dashboard.danielbinder92677.workers.dev/
- Local dev server: `make ui`
- Production build check: `npm run ui:build`

## Verification Commands

```bash
# Rust Soroban contract tests and lint (requires rustc >= 1.91 and wasm32v1-none)
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test -- --nocapture

# Build optimized WASM (requires stellar-cli 30.0.1 and wasm32v1-none target)
stellar contract build

# TypeScript checks, unit tests, and web build
npm ci
npm run typecheck
npm test
npm run ui:build

# Or run everything in one command:
./scripts/ci.sh
```

## Live Testnet Contract (v2)

- **Contract ID:** `CAQDCHCOMME553GJA73PN6N5M2VPXS47WI67JNKLEENERZ6LTHDKLJXK`
- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`)
- **Allowlisted SEP-41 Assets:** Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) and Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`)
- **Showcase Policy #1 Sample Receipt Nonce:** `1e551f1c43f6fe8773307e5521a6917d1ff55e2805f7c57b5f50113014b3c7f9`

## Security Conventions

- Never commit `.env`, `*.key`, `*.secret`, or `.keys/` files.
- Keep all demos and tests on Stellar Testnet using Friendbot-funded ephemeral keypairs.
