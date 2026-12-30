import crypto from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import {
  DEFAULT_CONTRACT_ID,
  OrbitGuardVaultClient,
  TESTNET_XLM_SAC_ID,
  fundWithFriendbot,
} from "../src/stellar/vaultClient.js";

async function main() {
  const owner = Keypair.random();
  const agent = Keypair.random();
  const merchant = Keypair.random();

  await Promise.all([
    fundWithFriendbot(owner.publicKey()),
    fundWithFriendbot(agent.publicKey()),
    fundWithFriendbot(merchant.publicKey()),
  ]);

  const vault = new OrbitGuardVaultClient({ contractId: DEFAULT_CONTRACT_ID });
  const createTx = await vault.createPolicy({
    owner,
    agentPublicKey: agent.publicKey(),
    tokenContractId: TESTNET_XLM_SAC_ID,
    perTxLimitStroops: 20_000_000n,  // 2.0 XLM
    dailyLimitStroops: 30_000_000n,  // 3.0 XLM
    initialDepositStroops: 60_000_000n, // 6.0 XLM
    initialMerchants: [merchant.publicKey()],
  });

  const policyId = createTx.result;
  const nonce1 = crypto.randomBytes(32).toString("hex");
  const nonce2 = crypto.randomBytes(32).toString("hex");

  const pay1 = await vault.payX402({
    agent,
    policyId,
    merchantPublicKey: merchant.publicKey(),
    amountStroops: 5_000_000n, // 0.5 XLM
    nonceHex: nonce1,
  });

  const pay2 = await vault.payX402({
    agent,
    policyId,
    merchantPublicKey: merchant.publicKey(),
    amountStroops: 8_000_000n, // 0.8 XLM
    nonceHex: nonce2,
  });

  const state = await vault.getPolicy(owner.publicKey(), policyId);
  console.log(JSON.stringify({
    contractId: DEFAULT_CONTRACT_ID,
    policyId: policyId.toString(),
    owner: owner.publicKey(),
    agent: agent.publicKey(),
    merchant: merchant.publicKey(),
    createTxHash: createTx.txHash,
    pay1: { txHash: pay1.txHash, nonce: nonce1, amount: "0.5 XLM" },
    pay2: { txHash: pay2.txHash, nonce: nonce2, amount: "0.8 XLM" },
    balanceStroops: state.balance.toString(),
    dailySpentStroops: state.daily_spent.toString(),
    dailyLimitStroops: state.daily_limit.toString(),
    txCount: state.tx_count.toString(),
    paused: state.paused,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
