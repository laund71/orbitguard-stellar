# OrbitGuard — On-Chain AI Agent Spending-Policy Vault & x402 Rails on Stellar

> **Give an AI agent a spending limit, not your wallet.**
> Live Testnet Dashboard: **https://orbitguard-stellar-dashboard.danielbinder92677.workers.dev/**
> Live Soroban Contract (Protocol 30, v3): [`CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR`](https://stellar.expert/explorer/testnet/contract/CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR)

OrbitGuard is a Stellar Soroban smart-contract spending-policy vault paired with a standard **x402 v2** HTTP payment server, autonomous agent client, CLI, and live web dashboard. Owners lock XLM or allowlisted SEP-41 assets in an isolated policy vault with hard on-chain guardrails—per-transaction caps, daily budgets (**resets at UTC midnight**), merchant allowlists, expiration timestamps, agent key rotation, and an emergency pause switch—so AI agents can pay for APIs autonomously without holding the owner's keys.

---

## Quick Start (One Command, $0, Zero Secrets)

Requires **Node.js >= 22.12** with outbound internet access to Stellar Testnet RPC and Friendbot.

```bash
git clone https://github.com/laund71/orbitguard-stellar.git
cd orbitguard-stellar
./demo.sh
```

### Actual Passing Output (`./demo.sh`)

```text
[1/7] Generating & Friendbot-funding ephemeral Testnet accounts...
[2/7] Owner creating on-chain spending policy (1.0 XLM/tx, 1.2 XLM/day, 3.0 XLM vault)...
  Created Policy #2
[3/7] Started x402 Paid API Server at http://127.0.0.1:45429
[4/7] Scenario A: Agent requests /api/v1/market-signal (0.5 XLM, approved merchant)...
  HTTP 200 | Paid: true | Tx: https://stellar.expert/explorer/testnet/tx/48d3914f33b6c49440db4ef8be9e89a91681b2ef384c8744e3c2c89cf69d530a
[5/7] Scenario B: Replaying previous PAYMENT-SIGNATURE proof header...
  Replay attempt -> HTTP 409 (expected 409 Conflict)
[6/7] Scenario C: Agent attempts /api/v1/premium-report (5.0 XLM > 1.0 XLM cap)...
  Blocked on-chain: ExceedsPerTxLimit (Soroban contract rejected: ExceedsPerTxLimit (#7))
      Scenario D: Agent attempts /api/v1/untrusted-feed (0.5 XLM -> unapproved merchant)...
  Blocked on-chain: MerchantNotAllowed (Soroban contract rejected: MerchantNotAllowed (#6))
      Scenario E: Agent attempts /api/v1/alpha-feed (0.8 XLM -> exceeds 1.2 XLM daily cap)...
  Blocked on-chain: ExceedsDailyLimit (Soroban contract rejected: ExceedsDailyLimit (#8))
[7/7] Scenario F: Owner triggers emergency pause & withdraws remaining 2.5 XLM...
  Paused call: PolicyPaused
  Final Vault Balance: 0.00 XLM | Settled x402 Txs: 1

=========================== DEMO SUMMARY ===========================
[PASS] Create Policy Vault (3.0 XLM) — Policy #2 funded on-chain
[PASS] x402 Paid API Call (0.5 XLM) — HTTP 402 -> pay_x402 -> on-chain receipt verified -> HTTP 200
[PASS] Replay Protection (same nonce) — HTTP 409 — nonce rejected
[PASS] Per-Tx Cap Guardrail (5.0 > 1.0 XLM) — ExceedsPerTxLimit
[PASS] Merchant Allowlist Guardrail — MerchantNotAllowed
[PASS] Daily Budget Guardrail (1.3 > 1.2 XLM) — ExceedsDailyLimit
[PASS] Emergency Pause + Owner Sweep (2.5 XLM) — Paused (PolicyPaused), drained to 0.00 XLM
====================================================================
```

Docker alternative (Linux hosts with host networking):

```bash
docker build --network host -t orbitguard-stellar .
docker run --rm --network host orbitguard-stellar
```

---

## Live Dashboard & Showcase Policy #1

Open the live dashboard at **https://orbitguard-stellar-dashboard.danielbinder92677.workers.dev/** (no wallet required; Read-Only Demo Mode loads Policy #1 live from Stellar Testnet RPC and auto-verifies its allowlisted merchant):

- **Policy #1 (Active Showcase):** Funded with `4.70 XLM` remaining, `2.00 XLM` per-tx cap, `3.00 XLM` daily cap (resets at UTC midnight), `43%` daily budget used, `2` settled x402 payments.
- **Try the Receipt Verifier immediately:** Click **Use sample receipt** in the dashboard, or verify Policy `#1` with sample nonce:
  ```
  01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f
  ```
- **Owner Vault Studio (Freighter / Varial or CLI):** Connect a Freighter or Varial wallet to create new vaults, deposit XLM, update caps, allowlist/revoke merchants, rotate the delegated agent key, or trigger the emergency pause directly from the browser.

![OrbitGuard Desktop Dashboard](docs/screenshots/desktop-1440.png)

<details>
<summary>Tablet (768px) and Mobile (390px) responsive views</summary>

![OrbitGuard Tablet Dashboard](docs/screenshots/tablet-768.png)
![OrbitGuard Mobile Dashboard](docs/screenshots/mobile-390.png)

</details>

---

## Architecture & Standard x402 v2 Compatibility

1. **HTTP 402 Challenge (`PAYMENT-REQUIRED`):** Paid endpoints respond `402 Payment Required` with a base64-encoded canonical **x402 v2** `PaymentRequired` envelope (`x402Version: 2`, `resource`, and `accepts`). The server advertises `soroban-policy-vault` by default and advertises the standard Stellar `exact` scheme only when an `ExactFacilitator` is configured.
2. **On-Chain Policy Settlement (`pay_x402`):** The agent validates network, asset, vault contract, expiry, and its own local max-amount ceiling before calling `pay_x402(policy_id, merchant, amount, nonce)` on Soroban. The contract atomically enforces auth, pause state, expiry, per-policy nonce uniqueness, merchant allowlist, per-tx cap, UTC daily cap, and balance, then transfers SEP-41 tokens and stores `PaymentReceipt` keyed by `(policy_id, nonce)`.
3. **Event-Bound Verification & Delivery (`PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`):** The server reserves the nonce synchronously before any `await` (eliminating parallel TOCTOU replay races), verifies BOTH the on-chain `PaymentReceipt` AND that the 64-hex `txHash` succeeded on Stellar RPC with an `X402PaymentEvent(policy_id, nonce)` emitted by the vault contract, and returns `200 OK` with a canonical `PAYMENT-RESPONSE` settlement header.
4. **Standard x402 `exact` Scheme Adapter:** `src/x402/standardAdapter.ts` exposes a pluggable `ExactFacilitator` interface (`verify` + `settle`) so existing x402 Stellar clients and facilitators using the `exact` scheme can plug directly into the same server. Legacy `X-PAYMENT` headers remain supported for backward compatibility.

---

## Verified Stellar Testnet Artifacts (Contract v3)

| Artifact | Value / Explorer Link |
| --- | --- |
| **Contract ID (v3)** | [`CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR`](https://stellar.expert/explorer/testnet/contract/CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR) |
| **Upload WASM Tx** | [`16a7ac2d...126849`](https://stellar.expert/explorer/testnet/tx/16a7ac2daf286bebb66431f6227b350bda7ff30f89913bb215ee9288f7126849) |
| **Deploy Contract Tx** | [`092ba04c...c408e32`](https://stellar.expert/explorer/testnet/tx/092ba04c937e24659617f5c3318f6d0986b01510f4a6a9e90865a5faac408e32) |
| **Init Token Allowlist Tx** | [`77d352b0...9eac7d`](https://stellar.expert/explorer/testnet/tx/77d352b0b47a213955467a7b94a7ea06c39a63bdb6db40a6c05eaf1a1d9eac7d) |
| **Showcase Policy #1 Create Tx** | [`5ce46267...f94f7`](https://stellar.expert/explorer/testnet/tx/5ce4626703d351abb5fd4ae1b5a1e91d08a0bbd7f5708bdee4a1681d35af94f7) |
| **Showcase Settlement #1 (0.50 XLM)** | [`b7d7735c...258b60`](https://stellar.expert/explorer/testnet/tx/b7d7735ca87964ece06da9bf401eb5407568ada2e9924693733bed90b3258b60) · Nonce `01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f` |
| **Showcase Settlement #2 (0.80 XLM)** | [`3b18d796...36f91d`](https://stellar.expert/explorer/testnet/tx/3b18d796cf459bbd633af5fb07e5bb81bc9ba0f6df1152af380260d56636f91d) · Nonce `585006be267dda27e85b448752369f0fbb232bda92e770b07d8a8576942ba9a9` |
| **Allowlisted Assets** | Native XLM SAC (`CDLZ...CYSC`), Testnet USDC SAC (`CBIEL...DAMA`) |

---

## CLI Commands

```bash
# Run end-to-end live Stellar Testnet demo
npm run cli -- demo

# Inspect live policy state and remaining UTC daily budget
npm run cli -- status --policy 1

# Verify an on-chain x402 PaymentReceipt by (policy_id, nonce)
npm run cli -- receipt --policy 1 --nonce 01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f

# Owner management commands (reads OWNER_SECRET_KEY env or --owner-secret)
npm run cli -- create-policy --agent <G...> --per-tx 2 --daily 5 --deposit 10 --merchant <G...>
npm run cli -- deposit --policy 1 --amount 5
npm run cli -- allow-merchant --policy 1 --merchant <G...> [--revoke]
npm run cli -- rotate-agent --policy 1 --new-agent <G...>

# Start standalone x402 paid API server
npm run cli -- serve --port 4020
```

---

## Building, Testing & Security Notes

- **Minimum Rust Version:** `rustc >= 1.91` (required by `soroban-sdk 30.x` dependencies; enforced via `rust-version = "1.91"` in `contracts/policy-vault/Cargo.toml`, `rust-toolchain.toml`, and committed `Cargo.lock`).
- **Run full local CI:** `./scripts/ci.sh` (Rust `fmt`, `clippy -D warnings`, 29 Soroban unit tests, TypeScript `tsc --noEmit`, 10 x402 protocol & concurrency tests, and Vite production build).
- **Security & Mainnet Considerations:**
  - **Per-policy receipts & event-bound tx proofs:** On-chain receipts are keyed by `(policy_id, nonce)` (preventing cross-policy nonce griefing), and the server binds `txHash` to an `X402PaymentEvent(policy_id, nonce)` emitted by this vault contract.
  - **Agent key rotation:** Owners can call `rotate_agent(policy_id, new_agent)` at any time (emitting `AgentRotatedEvent`) to replace a compromised or rotated AI agent key without draining or recreating the vault.
  - **TTL lifecycle & self-address guard:** Instance, policy, merchant, and receipt TTLs are extended on `pay_x402` and owner writes (plus permissionless `extend_receipt_ttl`). The contract rejects its own contract address as token, agent, merchant, or withdraw destination so funds cannot be stranded.
  - **Token allowlist, asset coverage & issuer-freeze risk:** Regulated Stellar SEP-41 assets (such as USDC) carry `AUTH_REVOCABLE` / clawback flags that allow an issuer to freeze a trustline. OrbitGuard enforces an admin-controlled token allowlist (`init`, `set_allowed_token`) pre-configured on Testnet with Native XLM SAC and Testnet USDC SAC. The zero-setup `./demo.sh` exercises Native XLM SAC via Friendbot ($0, no faucet registration); USDC policies work identically by passing `--token CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` once funded.
  - **Server state persistence:** `issuedNonces`, `inFlightNonces`, `consumedNonces`, and per-IP `rateBuckets` are kept in bounded, swept process-local memory—ideal for single-instance demos and local evaluation. Production multi-instance deployments should move nonce reservation and rate limiting to Redis or a transactional database.
