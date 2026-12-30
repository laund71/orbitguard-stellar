# OrbitGuard

**On-chain spending-policy vault & x402 payment rails for AI agents on Stellar (Protocol 30 "Bell").**

OrbitGuard lets an AI agent pay HTTP `402 Payment Required` APIs autonomously on Stellar without ever holding custody of the owner's treasury. Every payment is enforced on-chain by a Soroban smart contract before a single stroop moves: per-transaction cap, rolling UTC daily budget, merchant allowlist, 32-byte nonce replay protection, policy expiration, and an instant owner kill-switch.

---

## Problem

AI agents (coding assistants, MCP tools, research bots, trading agents) increasingly need to pay for data and API calls per request using **x402**. Today, giving an autonomous agent a raw Stellar keypair creates an unacceptable blast radius: a prompt injection, a runaway retry loop, or a malicious `402` server can drain the entire wallet in seconds. Off-chain client-side limits are not enough because the agent itself controls the client runtime.

## Market Fit

OrbitGuard targets two immediate audiences in Stellar's 2026 agentic-payments ecosystem:

- **AI agent builders and operators** who want to fund an agent with XLM, USDC, EURC, or any SEP-41 token and sleep soundly knowing the agent can only spend up to $X per call, $Y per day, and only to approved merchants.
- **Paid API providers (x402 sellers)** who want trustless, zero-intermediary settlement verification by querying a single on-chain `get_receipt(nonce)` view call on Stellar RPC.

---

## Live Web Dashboard (Read-Only Demo Mode + Optional Freighter)

- **Live GitHub Pages App:** https://laund71.github.io/orbitguard-stellar/
- **Run locally:** `make ui` (starts Vite dev server at `http://127.0.0.1:5173`)

The dashboard reads live **Stellar Testnet** contract state directly from Soroban RPC with zero wallet required: inspect any policy ID, view vault balance, per-tx cap, remaining daily budget with UTC reset countdown, pause status, run live on-chain `is_merchant_allowed` and `get_receipt(nonce)` checks, browse live `pay_x402` RPC events with `stellar.expert` links, or optionally connect Freighter / Varial for owner pause controls.

| Desktop (1440px) | Mobile (390px) |
| --- | --- |
| ![OrbitGuard Desktop Dashboard](docs/screenshots/desktop-1440.png) | ![OrbitGuard Mobile Dashboard](docs/screenshots/mobile-390.png) |

---

## Architecture

```mermaid
sequenceDiagram
    autonumber
    participant Owner as Owner Wallet
    participant Vault as OrbitGuard Soroban Vault (Testnet)
    participant Agent as AI Agent x402 Client
    participant API as Paid HTTP x402 API Server

    Owner->>Vault: create_policy(agent, token, per_tx, daily, deposit, allowlist)
    Agent->>API: GET /api/v1/market-signal
    API-->>Agent: HTTP 402 + PAYMENT-REQUIRED (amount, payTo, asset, nonce)
    Agent->>Vault: pay_x402(policy_id, payTo, amount, nonce) [signed by agent]
    Note over Vault: On-chain checks: agent auth, not paused,<br/>not expired, unused nonce, merchant allowed,<br/>amount <= per_tx, daily_spent + amount <= daily
    Vault->>Vault: SEP-41 token.transfer(vault -> merchant) + save PaymentReceipt(nonce)
    Vault-->>Agent: Confirmed Tx Hash + PaymentReceipt
    Agent->>API: GET /api/v1/market-signal + X-PAYMENT (txHash, nonce, policyId)
    API->>Vault: RPC simulate get_receipt(nonce)
    Vault-->>API: PaymentReceipt { merchant, token, amount, paid_at }
    API-->>Agent: HTTP 200 OK + PAYMENT-RESPONSE + paid JSON payload
```

### Repository Layout

- `contracts/policy-vault/` — Soroban Rust smart contract (`soroban-sdk 30.0.0`, Protocol 30) and 22 unit tests
- `web/` — Polished Vite + TypeScript live Testnet dashboard (Read-Only Demo Mode + optional Freighter)
- `src/stellar/vaultClient.ts` — Typed `@stellar/stellar-sdk 17.4.0` Soroban RPC client and contract error mapper
- `src/server/x402Server.ts` — HTTP `402 Payment Required` API server with live on-chain `get_receipt(nonce)` verification
- `src/agent/agentClient.ts` — Autonomous x402 agent HTTP client backed by the Soroban policy vault
- `src/cli/orbitguard.ts` — CLI (`demo`, `status`, `receipt`, `serve`)
- `src/demo/runDemo.ts` — End-to-end 7-step live Stellar Testnet demo
- `tests/x402.test.ts` — Automated TypeScript unit and HTTP 402 protocol tests

---

## How to Run

### Prerequisites

- **Option A (fastest):** Node.js `>= 22.12` and npm (zero secrets required; ephemeral Testnet accounts are funded automatically via Friendbot).
- **Option B (Docker only):** Docker + Docker Compose.
- **For rebuilding/testing the Soroban contract:** Rust stable + `wasm32v1-none` target + Stellar CLI `30.0.1`.

### One-Command Live Testnet Demo

```bash
./demo.sh
```

Equivalent commands:

```bash
make demo
# or with Docker only:
docker compose up --build --abort-on-container-exit
```

What `./demo.sh` executes live on **Stellar Testnet**:

1. Generates and Friendbot-funds 4 ephemeral Testnet accounts (owner, agent, approved merchant, untrusted merchant).
2. Owner calls `create_policy` on the deployed OrbitGuard contract with a **3.0 XLM** vault, **1.0 XLM** per-tx cap, **1.2 XLM** daily cap, and 1 allowlisted merchant.
3. Starts the local x402 HTTP API server.
4. **Allowed payment:** Agent calls `/api/v1/market-signal` (0.5 XLM) -> receives `402` -> executes `pay_x402` on Testnet -> API verifies the on-chain `PaymentReceipt` via Soroban RPC -> returns `200 OK`.
5. **Replay blocked:** Re-sending the same `X-PAYMENT` header returns `409 Conflict` (and on-chain reuse fails with `NonceAlreadyUsed`).
6. **Guardrails enforced on-chain:**
   - `/api/v1/premium-report` (5.0 XLM > 1.0 XLM cap) -> rejected on-chain with `ExceedsPerTxLimit (#7)`.
   - `/api/v1/untrusted-feed` (non-allowlisted merchant) -> rejected on-chain with `MerchantNotAllowed (#6)`.
   - `/api/v1/alpha-feed` (0.5 + 0.8 = 1.3 XLM > 1.2 XLM daily cap) -> rejected on-chain with `ExceedsDailyLimit (#8)`.
7. **Kill-switch & sweep:** Owner calls `set_paused(true)` -> agent call rejected with `PolicyPaused (#4)` -> owner calls `withdraw` to recover the remaining 2.5 XLM.

### CLI Commands

```bash
npm run cli -- status --policy 1
npm run cli -- receipt --nonce <64-char-hex>
npm run cli -- serve --port 4020
```

### Environment Variables (Optional)

All defaults point to the live Stellar Testnet deployment (see `.env.example`). No secrets are required to run the demo:

- `STELLAR_RPC_URL` (default: `https://soroban-testnet.stellar.org`)
- `ORBITGUARD_CONTRACT_ID` (default: `CBR7I3EB6M3TB5W352TRKEKAN56X4UGKDZDG3HZMQKCIB42R2S6THRYA`)
- `STELLAR_TOKEN_CONTRACT_ID` (default: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`, Native XLM SAC; also supports Testnet USDC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`)

---

## Verified Stellar Testnet Deployment

| Artifact | ID / Hash | Explorer |
| --- | --- | --- |
| **OrbitGuardPolicyVault Contract** | `CBR7I3EB6M3TB5W352TRKEKAN56X4UGKDZDG3HZMQKCIB42R2S6THRYA` | [stellar.expert](https://stellar.expert/explorer/testnet/contract/CBR7I3EB6M3TB5W352TRKEKAN56X4UGKDZDG3HZMQKCIB42R2S6THRYA) · [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CBR7I3EB6M3TB5W352TRKEKAN56X4UGKDZDG3HZMQKCIB42R2S6THRYA) |
| **WASM Hash** | `60fcd3bed3f5dbcb2f1950026fca2db4d9445045a771bc59c2cf2b651ff19f42` | 13,925 bytes optimized (`stellar-cli 30.0.1`) |
| **WASM Upload Tx** | `8229dab76076b2a9deae3d858f9f85357e3929680c52f001ba6836ab39eddb16` | [View tx](https://stellar.expert/explorer/testnet/tx/8229dab76076b2a9deae3d858f9f85357e3929680c52f001ba6836ab39eddb16) |
| **Contract Deploy Tx** | `ef0ef4efa22c6fde400732ee95b85ca1fc78e910902d228e800e5d809ae36c1a` | [View tx](https://stellar.expert/explorer/testnet/tx/ef0ef4efa22c6fde400732ee95b85ca1fc78e910902d228e800e5d809ae36c1a) |
| **Sample `create_policy` Tx (Policy #1)** | `05fe68501266d3f1f5507e8bc851bcf15eabde95962eff428357628109bf1e05` | [View tx](https://stellar.expert/explorer/testnet/tx/05fe68501266d3f1f5507e8bc851bcf15eabde95962eff428357628109bf1e05) |
| **Sample `pay_x402` Settlement Tx (0.5 XLM)** | `6b5d7de5c183b377a442e9726ca87349bd564e7ccab08310d97ed477f67c113c` | [View tx](https://stellar.expert/explorer/testnet/tx/6b5d7de5c183b377a442e9726ca87349bd564e7ccab08310d97ed477f67c113c) |
| **Sample Emergency `set_paused` Tx** | `894b456ba597f4d7112358acacf07462a130d222d3dffbd6fa7f05dc02ee7404` | [View tx](https://stellar.expert/explorer/testnet/tx/894b456ba597f4d7112358acacf07462a130d222d3dffbd6fa7f05dc02ee7404) |
| **Sample Owner `withdraw` Tx (2.5 XLM)** | `a6530358fcdb1df0ed5c76a375d97ed9f2d3fbfaada23b97c29b053ba6d78a8b` | [View tx](https://stellar.expert/explorer/testnet/tx/a6530358fcdb1df0ed5c76a375d97ed9f2d3fbfaada23b97c29b053ba6d78a8b) |

---

## Tests

Run all Rust Soroban tests and TypeScript x402 protocol tests:

```bash
cargo test -- --nocapture
cargo clippy --all-targets -- -D warnings
npm run typecheck
npm test
```

- **Soroban contract unit tests (22/22 passing):** happy-path policy creation & x402 payment, zero/negative amount rejection, exact per-tx & daily cap boundaries, exact UTC day rollover boundary, exact expiry timestamp boundary, nonce replay protection, merchant allowlist revocation & mid-day re-approval, idempotent double pause/unpause, over-balance withdrawal rejection, `i128::MAX` overflow guards, multi-policy isolation (including shared agent), and strict unauthorized-caller rejection for every owner/agent method without mocked auth.
- **TypeScript x402 tests (10/10 passing):** Soroban error-code mapping, 32-byte hex nonce validation, malformed base64/JSON rejection (`400`), wrong network/scheme/version/nonce rejection (`400`), policy mismatch/merchant mismatch/asset mismatch/underpayment rejection (`402`), valid receipt verification (`200`), in-memory replay (`409`), replay across server restart (`402`), and unreachable RPC handling (`502`).

---

## Limitations & Honest Scope

- **Testnet only & unaudited:** This contract was built for Stellar Hacks: Full Orbit and has not undergone a third-party security audit. Do not deposit real mainnet funds without an audit.
- **Direct Soroban settlement vs. sponsored facilitator:** The demo settles `pay_x402` directly on Stellar Testnet with the agent paying its own minimal gas XLM rather than routing through a fee-sponsored OpenZeppelin Channels / Coinbase facilitator. Adding a gasless facilitator relay is a straightforward next step.
- **In-memory API challenge store:** `OrbitGuardX402Server` stores issued challenge nonces in memory for single-process simplicity; production APIs should back this with Redis or Postgres (note that on-chain `PaymentReceipt` replay protection in the Soroban contract is already persistent across restarts).
- **Fixed UTC day window:** Daily budgets reset at `ledger.timestamp() / 86_400` (UTC midnight) rather than a sliding 24-hour ring buffer.

## License

MIT — see [LICENSE](./LICENSE).
