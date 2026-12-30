import test from "node:test";
import assert from "node:assert/strict";
import {
  OrbitGuardX402Server,
  X402PaymentProof,
  X402PaymentRequirement,
  decodeBase64Json,
  encodeBase64Json,
} from "../src/server/x402Server.js";
import {
  PaymentReceiptState,
  TESTNET_XLM_SAC_ID,
  hexToBytes32,
  parseVaultError,
} from "../src/stellar/vaultClient.js";

test("parseVaultError maps Soroban contract error codes to names", () => {
  const err = parseVaultError("HostError: Error(Contract, #7)");
  assert.equal(err.code, 7);
  assert.equal(err.errorName, "ExceedsPerTxLimit");

  const merchantErr = parseVaultError("HostError: Error(Contract, #6)");
  assert.equal(merchantErr.code, 6);
  assert.equal(merchantErr.errorName, "MerchantNotAllowed");

  const replayErr = parseVaultError("HostError: Error(Contract, #10)");
  assert.equal(replayErr.code, 10);
  assert.equal(replayErr.errorName, "NonceAlreadyUsed");
});

test("hexToBytes32 validates 32-byte hex nonces", () => {
  const valid = "a".repeat(64);
  assert.equal(hexToBytes32(valid).length, 32);
  assert.throws(() => hexToBytes32("deadbeef"));
  assert.throws(() => hexToBytes32("z".repeat(64)));
});

test("x402 server issues 402 challenge, verifies receipt, and blocks replay", async () => {
  const approvedMerchant = "GAPPROVEDMERCHANT111111111111111111111111111111111111111";
  const untrustedMerchant = "GUNTRUSTEDMERCHANT11111111111111111111111111111111111111";
  const receipts = new Map<string, PaymentReceiptState>();

  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant,
    untrustedMerchant,
    readerPublicKey: approvedMerchant,
    assetContractId: TESTNET_XLM_SAC_ID,
    lookupReceipt: async (nonceHex) => receipts.get(nonceHex) ?? null,
  });

  const { baseUrl } = await server.start();
  try {
    // 1. Health endpoint
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);

    // 2. Unpaid call returns 402 + PAYMENT-REQUIRED header
    const unpaid = await fetch(`${baseUrl}/api/v1/market-signal`);
    assert.equal(unpaid.status, 402);
    const reqHeader = unpaid.headers.get("payment-required");
    assert.ok(reqHeader, "PAYMENT-REQUIRED header present");
    const req = decodeBase64Json<X402PaymentRequirement>(reqHeader);
    assert.equal(req.x402Version, 2);
    assert.equal(req.scheme, "soroban-policy-vault");
    assert.equal(req.payTo, approvedMerchant);
    assert.equal(req.amount, "5000000");

    // 3. Proof without on-chain receipt is rejected with 402
    const proof: X402PaymentProof = {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "1".repeat(64),
      nonce: req.nonce,
      policyId: "1",
    };
    const proofHeader = encodeBase64Json(proof);
    const noReceipt = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(noReceipt.status, 402);

    // 4. Underpaid receipt is rejected
    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: approvedMerchant,
      token: TESTNET_XLM_SAC_ID,
      amount: 1_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const underpaid = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(underpaid.status, 402);

    // 5. Valid on-chain receipt unlocks 200 OK + PAYMENT-RESPONSE
    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: approvedMerchant,
      token: TESTNET_XLM_SAC_ID,
      amount: 5_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const paid = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(paid.status, 200);
    assert.ok(paid.headers.get("payment-response"));

    // 6. Replaying the same X-PAYMENT header returns 409 Conflict
    const replay = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(replay.status, 409);
  } finally {
    await server.stop();
  }
});
