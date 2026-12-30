# OrbitGuard — On-Chain AI Agent Spending-Policy Vault & x402 Rails on Stellar

> **Give an AI agent a spending limit, not your wallet.**
> Live Testnet Dashboard: **https://orbitguard-stellar-dashboard.danielbinder92677.workers.dev/**
> Live Soroban Contract (Protocol 30): [`CAQDCHCOMME553GJA73PN6N5M2VPXS47WI67JNKLEENERZ6LTHDKLJXK`](https://stellar.expert/explorer/testnet/contract/CAQDCHCOMME553GJA73PN6N5M2VPXS47WI67JNKLEENERZ6LTHDKLJXK)

OrbitGuard is a Stellar Soroban smart-contract spending-policy vault paired with a standard **x402 v2** HTTP payment server, autonomous agent client, CLI, and live web dashboard. Owners lock XLM or allowlisted SEP-41 assets in an isolated policy vault with hard on-chain guardrails—per-transaction caps, daily budgets (**resets at UTC midnight**), merchant allowlists, expiration timestamps, and an emergency pause switch—so AI agents can pay for APIs autonomously without holding the owner's keys.

---

## Quick Start (One Command, $0, Zero Secrets)

Requires **Node.js >= 22.12** with outbound internet access to Stellar Testnet RPC and Friendbot.

```bash
git clone https://github.com/laund71/orbitguard-stellar.git
cd orbitguard-stellar
./demo.sh
```

### Sample Passing Output

```text
[1/7] Funding fresh Testnet Owner, Agent, Approved Merchant, and Untrusted Merchant via Friendbot...
[2/7] Owner creates isolated Policy Vault (6.0 XLM deposit, 2.0 XLM per-tx cap, 3.0 XLM daily cap)...
[3/7] Scenario A: Agent pays 0.5 XLM for /api/v1/market-signal -> HTTP 200 OK (verified on-chain receipt)
[4/7] Scenario B: Agent pays 0.8 XLM for /api/v1/alpha-feed -> HTTP 200 OK (verified on-chain receipt)
[5/7] Scenario C: Agent attempts 5.0 XLM /api/v1/premium-report -> BLOCKED (ExceedsPerTxLimit)
[6/7] Scenario D & E: Unapproved merchant -> BLOCKED (MerchantNotAllowed); Nonce replay -> HTTP 409 Conflict
[7/7] Scenario F: Owner triggers emergency pause & withdraws remaining balance -> PolicyPaused + 0.00 XLM

=========================== DEMO SUMMARY ===========================
[PASS] Paid x402 API Call #1 (0.5 XLM /api/v1/market-signal)
[PASS] Paid x402 API Call #2 (0.8 XLM /api/v1/alpha-feed)
[PASS] Per-Tx Limit Enforcement (5.0 XLM rejected)
[PASS] Merchant Allowlist Enforcement (untrusted payee rejected)
[PASS] Replay Attack Blocked (HTTP 409 Conflict)
[PASS] Emergency Pause + Owner Sweep (remaining XLM returned)
====================================================================
```

Docker alternative (Linux hosts with host networking):

```bash
docker build -t orbitguard-stellar .
docker run --rm --network host orbitguard-stellar
```

---

## Live Dashboard & Showcase Policy #1

Open the live dashboard at **https://orbitguard-stellar-dashboard.danielbinder92677.workers.dev/** (no wallet required; Read-Only Demo Mode loads Policy #1 live from Stellar Testnet RPC):

- **Policy #1 (Active Showcase):** Funded with `4.70 XLM` remaining, `2.00 XLM` per-tx cap, `3.00 XLM` daily cap (resets at UTC midnight), `43%` daily budget used, `2` settled x402 payments.
- **Try the Receipt Verifier immediately:** Click **Use sample receipt** in the dashboard, or verify Policy `#1` with sample nonce:
  ```
  1e551f1c43f6fe8773307e5521a6917d1ff55e2805f7c57b5f50113014b3c7f9
  ```
- **Owner Vault Studio (Freighter or CLI):** Connect a Freighter wallet to create new vaults, deposit XLM, update caps, allowlist/revoke merchants, or trigger the emergency pause directly from the browser.

![OrbitGuard Desktop Dashboard](docs/screenshots/desktop-1440.png)

<details>
<summary>Tablet (768px) and Mobile (390px) responsive views</summary>

![OrbitGuard Tablet Dashboard](docs/screenshots/tablet-768.png)
![OrbitGuard Mobile Dashboard](docs/screenshots/mobile-390.png)

</details>

---

## Architecture & Standard x402 v2 Compatibility

1. **HTTP 402 Challenge (`PAYMENT-REQUIRED`):** Paid endpoints respond `402 Payment Required` with a base64-encoded canonical **x402 v2** `PaymentRequired` envelope (`x402Version: 2`, `resource`, and `accepts: [soroban-policy-vault, exact]`).
2. **On-Chain Policy Settlement (`pay_x402`):** The agent validates network, asset, vault contract, expiry, and its own local max-amount ceiling before calling `pay_x402(policy_id, merchant, amount, nonce)` on Soroban. The contract atomically enforces auth, pause state, expiry, per-policy nonce uniqueness, merchant allowlist, per-tx cap, UTC daily cap, and balance, then transfers SEP-41 tokens and stores `PaymentReceipt` keyed by `(policy_id, nonce)`.
3. **Verification & Delivery (`PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`):** The server reserves the nonce synchronously before any `await` (eliminating parallel TOCTOU replay races), verifies both the on-chain `PaymentReceipt` and the 64-hex `txHash` via Stellar RPC, and returns `200 OK` with a canonical `PAYMENT-RESPONSE` settlement header.
4. **Standard x402 `exact` Scheme Adapter:** `src/x402/standardAdapter.ts` also exposes a pluggable `ExactFacilitator` interface (`verify` + `settle`) so existing x402 Stellar clients and facilitators using the `exact` scheme can plug directly into the same server. Legacy `X-PAYMENT` headers remain supported for backward compatibility.

---

## Verified Stellar Testnet Artifacts (Contract v2)

| Artifact | Value / Explorer Link |
| --- | --- |
| **Contract ID (v2)** | [`CAQDCHCOMME553GJA73PN6N5M2VPXS47WI67JNKLEENERZ6LTHDKLJXK`](https://stellar.expert/explorer/testnet/contract/CAQDCHCOMME553GJA73PN6N5M2VPXS47WI67JNKLEENERZ6LTHDKLJXK) |
| **Upload WASM Tx** | [`e69609e1...2bd47c`](https://stellar.expert/explorer/testnet/tx/e69609e1a4c95336b78c88820803c5e0e580e95df09e694849c0fa35af2bd47c) |
| **Deploy Contract Tx** | [`c425bbe7...527885`](https://stellar.expert/explorer/testnet/tx/c425bbe740407c9592f0a364e2214fe649550fea12f0a2d409f0991488527885) |
| **Init Token Allowlist Tx** | [`ca1022b6...667b6f`](https://stellar.expert/explorer/testnet/tx/ca1022b69066458b895b4a55946713741da2acbcee9c7e54af6fa36dfb667b6f) |
| **Showcase Policy #1 Create Tx** | [`97fa01ff...6b0fd04`](https://stellar.expert/explorer/testnet/tx/97fa01ffaf61003b86be1debf1a7c80a7b87c098628fe66e8fa3f05526b0fd04) |
| **Showcase Settlement #1 (0.50 XLM)** | [`132e6751...3cf0be`](https://stellar.expert/explorer/testnet/tx/132e675183d72916b9efa12b8a00f118cd2f50d481fded41564a1f89d03cf0be) · Nonce `1e551f1c43f6fe8773307e5521a6917d1ff55e2805f7c57b5f50113014b3c7f9` |
| **Showcase Settlement #2 (0.80 XLM)** | [`8f0ecc32...e14fd1`](https://stellar.expert/explorer/testnet/tx/8f0ecc3201f70f98e181cfe85d62c862d0000572d50d2a1c87bef87276e14fd1) · Nonce `10d85c3076208f4c0ce501a9dd0b12a574f2b6fbedc1282522be65b4399752cb` |
| **Allowlisted Assets** | Native XLM SAC (`CDLZ...CYSC`), Testnet USDC SAC (`CBIEL...DAMA`) |

---

## CLI Commands

```bash
# Run end-to-end live Stellar Testnet demo
npm run cli -- demo

# Inspect live policy state and remaining UTC daily budget
npm run cli -- status --policy 1

# Verify an on-chain x402 PaymentReceipt by (policy_id, nonce)
npm run cli -- receipt --policy 1 --nonce 1e551f1c43f6fe8773307e5521a6917d1ff55e2805f7c57b5f50113014b3c7f9

# Owner management commands (reads OWNER_SECRET_KEY env or --owner-secret)
npm run cli -- create-policy --agent <G...> --per-tx 2 --daily 5 --deposit 10 --merchant <G...>
npm run cli -- deposit --policy 1 --amount 5
npm run cli -- allow-merchant --policy 1 --merchant <G...> [--revoke]

# Start standalone x402 paid API server
npm run cli -- serve --port 4020
```

---

## Building, Testing & Security Notes

- **Minimum Rust Version:** `rustc >= 1.91` (required by `soroban-sdk 30.x` dependencies; enforced via `rust-version = "1.91"` in `contracts/policy-vault/Cargo.toml`, `rust-toolchain.toml`, and committed `Cargo.lock`).
- **Run full local CI:** `./scripts/ci.sh` (Rust `fmt`, `clippy -D warnings`, 27 Soroban unit tests, TypeScript `tsc --noEmit`, 9 x402 protocol & concurrency tests, and Vite production build).
- **Security & Mainnet Considerations:**
  - **Per-policy receipts:** Receipts are keyed by `(policy_id, nonce)`, preventing cross-policy nonce griefing.
  - **TTL lifecycle:** Instance, policy, merchant, and receipt TTLs are extended on `pay_x402` and owner writes, plus permissionless `extend_receipt_ttl`.
  - **Self-address protection:** The contract rejects its own contract address as token, merchant, or withdraw destination so funds cannot be stranded.
  - **Token allowlist & issuer-freeze risk:** Regulated Stellar SEP-41 assets (such as USDC) carry `AUTH_REVOCABLE` / clawback flags that allow an issuer to freeze an account or contract trustline. OrbitGuard mitigates arbitrary/malicious token risk via an admin-controlled token allowlist (`init`, `set_allowed_token`), and operators should document issuer-freeze exposure before deploying large balances on Mainnet.
  - **Server hardening:** Atomic synchronous nonce reservation eliminates parallel TOCTOU replay races; `txHash` is validated as 64-char hex and confirmed via Stellar RPC; nonce maps are swept and capped; HTTP methods are restricted to `GET` (and `HEAD` on `/health`); per-IP rate limiting and generic `502` error bodies are enforced.
