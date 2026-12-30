#!/usr/bin/env node
import { Keypair } from "@stellar/stellar-sdk";
import {
  DEFAULT_CONTRACT_ID,
  OrbitGuardVaultClient,
  TESTNET_XLM_SAC_ID,
  fundWithFriendbot,
} from "../stellar/vaultClient.js";
import { OrbitGuardX402Server } from "../server/x402Server.js";
import { runDemo } from "../demo/runDemo.js";

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function stroopsToXlm(stroops: bigint): string {
  return `${(Number(stroops) / 10_000_000).toFixed(4)} XLM`;
}

function xlmToStroops(xlmStr: string): bigint {
  const n = Number(xlmStr);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid XLM amount: ${xlmStr}`);
  }
  return BigInt(Math.round(n * 10_000_000));
}

function loadOwnerKeypair(args: string[]): Keypair {
  const secret = getArg(args, "--owner-secret") ?? process.env.OWNER_SECRET_KEY;
  if (!secret) {
    console.error("Missing owner key: pass --owner-secret <S...> or set OWNER_SECRET_KEY");
    process.exit(1);
  }
  return Keypair.fromSecret(secret);
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  const contractId = getArg(args, "--contract") ?? DEFAULT_CONTRACT_ID;

  if (cmd === "demo") {
    await runDemo();
    return;
  }

  if (cmd === "status") {
    const policyArg = getArg(args, "--policy") ?? "1";
    const reader = Keypair.random();
    await fundWithFriendbot(reader.publicKey());
    const client = new OrbitGuardVaultClient({ contractId });
    const policy = await client.getPolicy(reader.publicKey(), BigInt(policyArg));
    const remaining = await client.remainingDailyBudget(reader.publicKey(), BigInt(policyArg));

    console.log("OrbitGuard Policy Vault Status");
    console.log({
      contractId,
      policyId: policy.id.toString(),
      owner: policy.owner,
      agent: policy.agent,
      token: policy.token,
      balance: stroopsToXlm(policy.balance),
      perTxLimit: stroopsToXlm(policy.per_tx_limit),
      dailyLimit: stroopsToXlm(policy.daily_limit),
      dailySpent: stroopsToXlm(policy.daily_spent),
      remainingDailyBudget: stroopsToXlm(remaining),
      totalSpent: stroopsToXlm(policy.total_spent),
      txCount: policy.tx_count.toString(),
      paused: policy.paused,
      expiresAt: policy.expires_at === 0n ? "none" : new Date(Number(policy.expires_at) * 1000).toISOString(),
    });
    return;
  }

  if (cmd === "receipt") {
    const policyArg = getArg(args, "--policy") ?? "1";
    const nonce = getArg(args, "--nonce");
    if (!nonce) {
      console.error("Usage: orbitguard receipt --policy <id> --nonce <64-hex>");
      process.exit(1);
    }
    const reader = Keypair.random();
    await fundWithFriendbot(reader.publicKey());
    const client = new OrbitGuardVaultClient({ contractId });
    const receipt = await client.getReceipt(reader.publicKey(), BigInt(policyArg), nonce);
    if (!receipt) {
      console.log(`No on-chain PaymentReceipt found for policy #${policyArg}, nonce ${nonce}`);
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

  if (cmd === "create-policy") {
    const owner = loadOwnerKeypair(args);
    const agent = getArg(args, "--agent");
    const perTx = getArg(args, "--per-tx") ?? "2";
    const daily = getArg(args, "--daily") ?? "5";
    const deposit = getArg(args, "--deposit") ?? "10";
    const merchant = getArg(args, "--merchant");
    const token = getArg(args, "--token") ?? TESTNET_XLM_SAC_ID;
    const expires = getArg(args, "--expires") ?? "0";
    if (!agent) {
      console.error("Usage: orbitguard create-policy --agent <G...> [--per-tx 2] [--daily 5] [--deposit 10] [--merchant <G...>] [--owner-secret <S...>]");
      process.exit(1);
    }
    const client = new OrbitGuardVaultClient({ contractId });
    const tx = await client.createPolicy({
      owner,
      agentPublicKey: agent,
      tokenContractId: token,
      perTxLimitStroops: xlmToStroops(perTx),
      dailyLimitStroops: xlmToStroops(daily),
      initialDepositStroops: xlmToStroops(deposit),
      expiresAtUnix: BigInt(expires),
      initialMerchants: merchant ? [merchant] : [],
    });
    console.log("Policy Created:");
    console.log({
      policyId: tx.result.toString(),
      txHash: tx.txHash,
      explorerUrl: tx.explorerUrl,
    });
    return;
  }

  if (cmd === "deposit") {
    const owner = loadOwnerKeypair(args);
    const policyArg = getArg(args, "--policy");
    const amountArg = getArg(args, "--amount");
    if (!policyArg || !amountArg) {
      console.error("Usage: orbitguard deposit --policy <id> --amount <xlm> [--owner-secret <S...>]");
      process.exit(1);
    }
    const client = new OrbitGuardVaultClient({ contractId });
    const tx = await client.deposit({
      owner,
      policyId: BigInt(policyArg),
      amountStroops: xlmToStroops(amountArg),
    });
    console.log("Deposit Confirmed:");
    console.log({
      policyId: policyArg,
      newBalance: stroopsToXlm(tx.result),
      txHash: tx.txHash,
      explorerUrl: tx.explorerUrl,
    });
    return;
  }

  if (cmd === "allow-merchant") {
    const owner = loadOwnerKeypair(args);
    const policyArg = getArg(args, "--policy");
    const merchant = getArg(args, "--merchant");
    const revoke = hasFlag(args, "--revoke");
    if (!policyArg || !merchant) {
      console.error("Usage: orbitguard allow-merchant --policy <id> --merchant <G...> [--revoke] [--owner-secret <S...>]");
      process.exit(1);
    }
    const client = new OrbitGuardVaultClient({ contractId });
    const tx = await client.setMerchant({
      owner,
      policyId: BigInt(policyArg),
      merchantPublicKey: merchant,
      allowed: !revoke,
    });
    console.log(revoke ? "Merchant Revoked:" : "Merchant Allowlisted:");
    console.log({
      policyId: policyArg,
      merchant,
      allowed: !revoke,
      txHash: tx.txHash,
      explorerUrl: tx.explorerUrl,
    });
    return;
  }

  if (cmd === "rotate-agent") {
    const owner = loadOwnerKeypair(args);
    const policyArg = getArg(args, "--policy");
    const newAgent = getArg(args, "--new-agent");
    if (!policyArg || !newAgent) {
      console.error("Usage: orbitguard rotate-agent --policy <id> --new-agent <G...> [--owner-secret <S...>]");
      process.exit(1);
    }
    const client = new OrbitGuardVaultClient({ contractId });
    const tx = await client.rotateAgent({
      owner,
      policyId: BigInt(policyArg),
      newAgentPublicKey: newAgent,
    });
    console.log("Agent Rotated:");
    console.log({
      policyId: policyArg,
      newAgent,
      txHash: tx.txHash,
      explorerUrl: tx.explorerUrl,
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
    console.log(`Vault contract:    ${contractId}`);
    return;
  }

  console.log(`OrbitGuard CLI — On-Chain Spending-Policy Vault & x402 Rails on Stellar

Commands:
  demo                                            Run end-to-end live Stellar Testnet x402 policy demo
  status         --policy <id>                    Inspect live on-chain policy state and remaining daily budget
  receipt        --policy <id> --nonce <64-hex>   Verify an on-chain x402 PaymentReceipt by (policy_id, nonce)
  create-policy  --agent <G...> [--per-tx 2] [--daily 5] [--deposit 10] [--merchant <G...>]
                                                  Create & fund a new policy vault (uses --owner-secret or OWNER_SECRET_KEY)
  deposit        --policy <id> --amount <xlm>     Deposit XLM into an existing policy vault (owner)
  allow-merchant --policy <id> --merchant <G...> [--revoke]
                                                  Allowlist or revoke a merchant on a policy vault (owner)
  rotate-agent   --policy <id> --new-agent <G...> Rotate the delegated AI agent key on a policy (owner)
  serve          [--port 4020]                    Start standalone x402 paid HTTP API server
`);
}

main().catch((err) => {
  console.error("CLI error:", err);
  process.exit(1);
});
