#!/usr/bin/env node
import { Keypair } from "@stellar/stellar-sdk";
import {
  DEFAULT_CONTRACT_ID,
  OrbitGuardVaultClient,
  TESTNET_XLM_SAC_ID,
  explorerContractUrl,
  fundWithFriendbot,
} from "../stellar/vaultClient.js";
import { OrbitGuardX402Server } from "../server/x402Server.js";
import { runDemo } from "../demo/runDemo.js";

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function stroopsToXlm(stroops: bigint): string {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac} XLM` : `${whole} XLM`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "help";

  if (cmd === "demo") {
    await runDemo();
    return;
  }

  if (cmd === "status") {
    const policyStr = getArg(args, "--policy");
    if (!policyStr) {
      console.error("Usage: orbitguard status --policy <policy_id>");
      process.exit(1);
    }
    const contractId = getArg(args, "--contract") ?? DEFAULT_CONTRACT_ID;
    const reader = Keypair.random();
    await fundWithFriendbot(reader.publicKey());
    const client = new OrbitGuardVaultClient({ contractId });
    const policyId = BigInt(policyStr);
    const [policy, remaining] = await Promise.all([
      client.getPolicy(reader.publicKey(), policyId),
      client.remainingDailyBudget(reader.publicKey(), policyId),
    ]);
    console.log("Contract:", contractId);
    console.log("Explorer:", explorerContractUrl(contractId));
    console.log({
      id: policy.id.toString(),
      owner: policy.owner,
      agent: policy.agent,
      token: policy.token,
      balance: stroopsToXlm(policy.balance),
      perTxLimit: stroopsToXlm(policy.per_tx_limit),
      dailyLimit: stroopsToXlm(policy.daily_limit),
      dailySpent: stroopsToXlm(policy.daily_spent),
      remainingToday: stroopsToXlm(remaining),
      totalSpent: stroopsToXlm(policy.total_spent),
      txCount: policy.tx_count.toString(),
      paused: policy.paused,
      expiresAt: policy.expires_at.toString(),
    });
    return;
  }

  if (cmd === "receipt") {
    const nonce = getArg(args, "--nonce");
    if (!nonce) {
      console.error("Usage: orbitguard receipt --nonce <64-char-hex>");
      process.exit(1);
    }
    const contractId = getArg(args, "--contract") ?? DEFAULT_CONTRACT_ID;
    const reader = Keypair.random();
    await fundWithFriendbot(reader.publicKey());
    const client = new OrbitGuardVaultClient({ contractId });
    const receipt = await client.getReceipt(reader.publicKey(), nonce);
    if (!receipt) {
      console.log("No on-chain PaymentReceipt found for nonce:", nonce);
      process.exit(2);
    }
    console.log("Verified On-Chain PaymentReceipt:");
    console.log({
      policyId: receipt.policy_id.toString(),
      agent: receipt.agent,
      merchant: receipt.merchant,
      token: receipt.token,
      amount: stroopsToXlm(receipt.amount),
      paidAt: new Date(Number(receipt.paid_at) * 1000).toISOString(),
      nonce: Buffer.from(receipt.nonce).toString("hex"),
    });
    return;
  }

  if (cmd === "serve") {
    const port = Number(getArg(args, "--port") ?? process.env.X402_SERVER_PORT ?? 4020);
    const reader = Keypair.random();
    await fundWithFriendbot(reader.publicKey());
    const approvedMerchant =
      getArg(args, "--merchant") ?? Keypair.random().publicKey();
    const untrustedMerchant = Keypair.random().publicKey();
    const server = new OrbitGuardX402Server({
      port,
      approvedMerchant,
      untrustedMerchant,
      readerPublicKey: reader.publicKey(),
      assetContractId: TESTNET_XLM_SAC_ID,
    });
    const { baseUrl } = await server.start();
    console.log(`OrbitGuard x402 API listening on ${baseUrl}`);
    console.log(`Approved merchant: ${approvedMerchant}`);
    console.log(`Vault contract:    ${DEFAULT_CONTRACT_ID}`);
    return;
  }

  console.log(`OrbitGuard CLI — On-Chain Spending-Policy Vault & x402 Rails on Stellar

Commands:
  demo                             Run end-to-end live Stellar Testnet x402 policy demo
  status  --policy <id>            Inspect live on-chain policy state and remaining daily budget
  receipt --nonce <64-hex>         Verify an on-chain x402 PaymentReceipt by nonce
  serve   [--port 4020]            Start standalone x402 paid HTTP API server
`);
}

main().catch((err) => {
  console.error("CLI error:", err);
  process.exit(1);
});
