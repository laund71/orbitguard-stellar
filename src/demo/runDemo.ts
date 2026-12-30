import { Keypair } from "@stellar/stellar-sdk";
import {
  DEFAULT_CONTRACT_ID,
  OrbitGuardVaultClient,
  TESTNET_XLM_SAC_ID,
  explorerContractUrl,
  fundWithFriendbot,
} from "../stellar/vaultClient.js";
import { OrbitGuardX402Server } from "../server/x402Server.js";
import { OrbitGuardAgentClient } from "../agent/agentClient.js";

function xlm(stroops: bigint): string {
  return `${(Number(stroops) / 1e7).toFixed(2)} XLM`;
}

interface ScenarioRecord {
  step: string;
  outcome: "PASS" | "FAIL";
  detail: string;
  txHash?: string;
  explorerUrl?: string;
}

export async function runDemo(): Promise<void> {
  const results: ScenarioRecord[] = [];
  const vault = new OrbitGuardVaultClient();

  console.log("====================================================================");
  console.log("  OrbitGuard — On-Chain AI Agent Spending-Policy Vault + x402 Demo  ");
  console.log("====================================================================");
  console.log(`Network:        Stellar Testnet (Protocol 30 "Bell")`);
  console.log(`Vault Contract: ${vault.contractId}`);
  console.log(`Explorer:       ${explorerContractUrl(vault.contractId)}`);
  console.log(`Asset (SEP-41): ${TESTNET_XLM_SAC_ID} (Native XLM SAC)`);
  console.log("");

  // 1. Create ephemeral testnet actors and fund with Friendbot ($0 real money)
  console.log("[1/7] Generating & Friendbot-funding ephemeral Testnet accounts...");
  const owner = Keypair.random();
  const agent = Keypair.random();
  const approvedMerchant = Keypair.random();
  const untrustedMerchant = Keypair.random();

  await Promise.all([
    fundWithFriendbot(owner.publicKey()),
    fundWithFriendbot(agent.publicKey()),
    fundWithFriendbot(approvedMerchant.publicKey()),
    fundWithFriendbot(untrustedMerchant.publicKey()),
  ]);

  console.log(`  Owner:             ${owner.publicKey()}`);
  console.log(`  AI Agent:          ${agent.publicKey()}`);
  console.log(`  Approved Merchant: ${approvedMerchant.publicKey()}`);
  console.log(`  Untrusted Payee:   ${untrustedMerchant.publicKey()}`);
  console.log("");

  // 2. Owner creates a policy vault: 2.0 XLM per-tx cap, 1.0 XLM daily cap?
  // Let's set: 2.0 XLM per-tx cap, 1.2 XLM? No, daily >= per_tx!
  // Set: per_tx_limit = 1.0 XLM (10_000_000), daily_limit = 1.2 XLM (12_000_000), deposit = 3.0 XLM (30_000_000)
  // That way:
  // - /api/v1/market-signal (0.5 XLM) -> SUCCEEDS (daily spent = 0.5 / 1.2 XLM)
  // - /api/v1/premium-report (5.0 XLM) -> BLOCKED (ExceedsPerTxLimit, > 1.0 XLM)
  // - /api/v1/untrusted-feed (0.5 XLM) -> BLOCKED (MerchantNotAllowed)
  // - /api/v1/alpha-feed (0.8 XLM) -> BLOCKED (ExceedsDailyLimit, 0.5 + 0.8 = 1.3 > 1.2 XLM)
  console.log("[2/7] Owner creating on-chain spending policy (1.0 XLM/tx, 1.2 XLM/day, 3.0 XLM vault)...");
  const createTx = await vault.createPolicy({
    owner,
    agentPublicKey: agent.publicKey(),
    tokenContractId: TESTNET_XLM_SAC_ID,
    perTxLimitStroops: 10_000_000n, // 1.0 XLM
    dailyLimitStroops: 12_000_000n, // 1.2 XLM
    initialDepositStroops: 30_000_000n, // 3.0 XLM
    initialMerchants: [approvedMerchant.publicKey()],
  });
  const policyId = createTx.result;
  console.log(`  Created Policy #${policyId}`);
  console.log(`  Tx: ${createTx.explorerUrl}`);
  results.push({
    step: "Create Policy Vault (3.0 XLM)",
    outcome: "PASS",
    detail: `Policy #${policyId} funded on-chain`,
    txHash: createTx.txHash,
    explorerUrl: createTx.explorerUrl,
  });

  // 3. Start local x402 paid API server
  const server = new OrbitGuardX402Server({
    port: 0, // ephemeral port so parallel runs never collide
    vaultContractId: vault.contractId,
    assetContractId: TESTNET_XLM_SAC_ID,
    approvedMerchant: approvedMerchant.publicKey(),
    untrustedMerchant: untrustedMerchant.publicKey(),
    readerPublicKey: owner.publicKey(),
  });
  const { baseUrl } = await server.start();
  console.log(`\n[3/7] Started x402 Paid API Server at ${baseUrl}\n`);

  const agentClient = new OrbitGuardAgentClient({ vault, agentKeypair: agent, policyId });

  try {
    // Scenario A: Allowed x402 payment (0.5 XLM -> approved merchant)
    console.log("[4/7] Scenario A: Agent requests /api/v1/market-signal (0.5 XLM, approved merchant)...");
    const resA = await agentClient.fetchPaidResource(`${baseUrl}/api/v1/market-signal`);
    const okA = resA.status === 200 && resA.paid && Boolean(resA.txHash);
    console.log(`  HTTP ${resA.status} | Paid: ${resA.paid} | Tx: ${resA.explorerUrl}`);
    results.push({
      step: "x402 Paid API Call (0.5 XLM)",
      outcome: okA ? "PASS" : "FAIL",
      detail: okA ? "HTTP 402 -> pay_x402 -> on-chain receipt verified -> HTTP 200" : `Unexpected status ${resA.status}`,
      txHash: resA.txHash,
      explorerUrl: resA.explorerUrl,
    });

    // Scenario B: Replay attack blocked
    console.log("[5/7] Scenario B: Replaying previous PAYMENT-SIGNATURE proof header...");
    const replayRes = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "PAYMENT-SIGNATURE": resA.paymentProofHeader ?? "" },
    });
    const okB = replayRes.status === 409;
    console.log(`  Replay attempt -> HTTP ${replayRes.status} (expected 409 Conflict)`);
    results.push({
      step: "Replay Protection (same nonce)",
      outcome: okB ? "PASS" : "FAIL",
      detail: `HTTP ${replayRes.status} — nonce rejected`,
    });

    // Scenario C: Per-tx cap enforced on-chain (5.0 XLM > 1.0 XLM limit)
    console.log("[6/7] Scenario C: Agent attempts /api/v1/premium-report (5.0 XLM > 1.0 XLM cap)...");
    const resC = await agentClient.fetchPaidResource(`${baseUrl}/api/v1/premium-report`);
    const okC = !resC.paid && resC.vaultErrorName === "ExceedsPerTxLimit";
    console.log(`  Blocked on-chain: ${resC.vaultErrorName} (${resC.blockedReason})`);
    results.push({
      step: "Per-Tx Cap Guardrail (5.0 > 1.0 XLM)",
      outcome: okC ? "PASS" : "FAIL",
      detail: resC.vaultErrorName ?? "not blocked",
    });

    // Scenario D: Merchant allowlist enforced on-chain
    console.log("      Scenario D: Agent attempts /api/v1/untrusted-feed (0.5 XLM -> unapproved merchant)...");
    const resD = await agentClient.fetchPaidResource(`${baseUrl}/api/v1/untrusted-feed`);
    const okD = !resD.paid && resD.vaultErrorName === "MerchantNotAllowed";
    console.log(`  Blocked on-chain: ${resD.vaultErrorName} (${resD.blockedReason})`);
    results.push({
      step: "Merchant Allowlist Guardrail",
      outcome: okD ? "PASS" : "FAIL",
      detail: resD.vaultErrorName ?? "not blocked",
    });

    // Scenario E: Daily budget enforced on-chain (0.5 spent + 0.8 = 1.3 > 1.2 XLM daily cap)
    console.log("      Scenario E: Agent attempts /api/v1/alpha-feed (0.8 XLM -> exceeds 1.2 XLM daily cap)...");
    const resE = await agentClient.fetchPaidResource(`${baseUrl}/api/v1/alpha-feed`);
    const okE = !resE.paid && resE.vaultErrorName === "ExceedsDailyLimit";
    console.log(`  Blocked on-chain: ${resE.vaultErrorName} (${resE.blockedReason})`);
    results.push({
      step: "Daily Budget Guardrail (1.3 > 1.2 XLM)",
      outcome: okE ? "PASS" : "FAIL",
      detail: resE.vaultErrorName ?? "not blocked",
    });

    // Scenario F: Owner emergency pause + withdraw remaining vault balance
    console.log("[7/7] Scenario F: Owner triggers emergency pause & withdraws remaining 2.5 XLM...");
    const pauseTx = await vault.setPaused({ owner, policyId, paused: true });
    const pausedAttempt = await agentClient.fetchPaidResource(`${baseUrl}/api/v1/market-signal`);
    const withdrawTx = await vault.withdraw({
      owner,
      policyId,
      amountStroops: 25_000_000n,
      toPublicKey: owner.publicKey(),
    });
    const finalPolicy = await vault.getPolicy(owner.publicKey(), policyId);
    const okF =
      pausedAttempt.vaultErrorName === "PolicyPaused" &&
      finalPolicy.paused &&
      finalPolicy.balance === 0n;
    console.log(`  Pause Tx:    ${pauseTx.explorerUrl}`);
    console.log(`  Paused call: ${pausedAttempt.vaultErrorName}`);
    console.log(`  Withdraw Tx: ${withdrawTx.explorerUrl}`);
    console.log(`  Final Vault Balance: ${xlm(finalPolicy.balance)} | Settled x402 Txs: ${finalPolicy.tx_count}`);

    results.push({
      step: "Emergency Pause + Owner Sweep (2.5 XLM)",
      outcome: okF ? "PASS" : "FAIL",
      detail: `Paused (${pausedAttempt.vaultErrorName}), drained to ${xlm(finalPolicy.balance)}`,
      txHash: withdrawTx.txHash,
      explorerUrl: withdrawTx.explorerUrl,
    });
  } finally {
    await server.stop();
  }

  console.log("\n=========================== DEMO SUMMARY ===========================");
  for (const r of results) {
    console.log(`[${r.outcome}] ${r.step} — ${r.detail}`);
    if (r.explorerUrl) console.log(`       ${r.explorerUrl}`);
  }
  console.log("====================================================================");

  const failed = results.filter((r) => r.outcome === "FAIL");
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

// Run when invoked directly
if (process.argv[1]?.endsWith("runDemo.ts") || process.argv[1]?.endsWith("runDemo.js")) {
  runDemo().catch((err) => {
    console.error("Demo failed:", err);
    process.exit(1);
  });
}
