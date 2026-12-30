# AGENTS.md — OrbitGuard (Stellar Hacks: Full Orbit)

Quick reference for AI coding agents and automated verifiers cloning this repository.

## Project Summary

OrbitGuard is a Soroban smart-contract spending-policy vault (`contracts/policy-vault`, v3) paired with a standard x402 v2 HTTP `402 Payment Required` server, autonomous agent client, CLI (`src/`), and live Vite dashboard (`web/`) on **Stellar Testnet (Protocol 30 "Bell")**.

## How to Run (One Command)

```bash
./demo.sh
```

Requirements: Node.js `>= 22.12` with internet access to Stellar Testnet RPC (`https://soroban-testnet.stellar.org`) and Friendbot (`https://friendbot.stellar.org`). No API keys or secrets are needed.

## Live Web Dashboard

- Live URL: https://orbitguard-stellar-dashboard.danielbinder92677.workers.dev/
- Local dev server: `make ui`
- Production build check: `npm run ui:build`

## Verification Commands

```bash
# Run everything in one command (requires rustc >= 1.91 and Node >= 22.12):
./scripts/ci.sh
```

## Live Testnet Contract (v3)

- **Contract ID:** `CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR`
- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`)
- **Allowlisted SEP-41 Assets:** Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) and Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`)
- **Showcase Policy #1 Sample Receipt Nonce:** `01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f`

## Security Conventions

- Never commit `.env`, `*.key`, `*.secret`, or `.keys/` files.
- Keep all demos and tests on Stellar Testnet using Friendbot-funded ephemeral keypairs.
