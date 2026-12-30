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

const APPROVED = "GAPPROVEDMERCHANT111111111111111111111111111111111111111";
const UNTRUSTED = "GUNTRUSTEDMERCHANT11111111111111111111111111111111111111";

async function startTestServer(
  lookupReceipt: (nonceHex: string) => Promise<PaymentReceiptState | null>
) {
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: APPROVED,
    assetContractId: TESTNET_XLM_SAC_ID,
    lookupReceipt,
  });
  const started = await server.start();
  return { server, baseUrl: started.baseUrl };
}

async function getChallenge(baseUrl: string, path = "/api/v1/market-signal") {
  const res = await fetch(`${baseUrl}${path}`);
  assert.equal(res.status, 402);
  const hdr = res.headers.get("payment-required");
  assert.ok(hdr);
  return decodeBase64Json<X402PaymentRequirement>(hdr);
}

test("parseVaultError maps Soroban contract error codes to names", () => {
  assert.equal(parseVaultError("HostError: Error(Contract, #7)").errorName, "ExceedsPerTxLimit");
  assert.equal(parseVaultError("HostError: Error(Contract, #6)").errorName, "MerchantNotAllowed");
  assert.equal(parseVaultError("HostError: Error(Contract, #10)").errorName, "NonceAlreadyUsed");
  assert.equal(parseVaultError("Unexpected network reset").code, null);
});

test("hexToBytes32 validates 32-byte hex nonces", () => {
  assert.equal(hexToBytes32("a".repeat(64)).length, 32);
  assert.throws(() => hexToBytes32("deadbeef"));
  assert.throws(() => hexToBytes32("z".repeat(64)));
});

test("rejects malformed base64 and non-object X-PAYMENT headers with 400", async () => {
  const { server, baseUrl } = await startTestServer(async () => null);
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": "not-valid-base64!!!" },
    });
    assert.equal(r1.status, 400);

    const r2 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json(["array", "not", "object"]) },
    });
    assert.equal(r2.status, 400);
  } finally {
    await server.stop();
  }
});

test("rejects wrong network, wrong scheme, wrong x402Version, and invalid nonce with 400", async () => {
  const { server, baseUrl } = await startTestServer(async () => null);
  try {
    const baseProof: X402PaymentProof = {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "1".repeat(64),
      nonce: "a".repeat(64),
      policyId: "1",
    };

    const wrongNetwork = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json({ ...baseProof, network: "ethereum:mainnet" }) },
    });
    assert.equal(wrongNetwork.status, 400);

    const wrongScheme = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json({ ...baseProof, scheme: "exact" }) },
    });
    assert.equal(wrongScheme.status, 400);

    const wrongVersion = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json({ ...baseProof, x402Version: 1 }) },
    });
    assert.equal(wrongVersion.status, 400);

    const badNonce = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json({ ...baseProof, nonce: "short" }) },
    });
    assert.equal(badNonce.status, 400);
  } finally {
    await server.stop();
  }
});

test("rejects receipt belonging to another policy with 402", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const { server, baseUrl } = await startTestServer(async (n) => receipts.get(n) ?? null);
  try {
    const req = await getChallenge(baseUrl);
    receipts.set(req.nonce, {
      policy_id: 99n, // different policy than proof.policyId ("1")
      agent: "GAGENT",
      merchant: APPROVED,
      token: TESTNET_XLM_SAC_ID,
      amount: 5_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const proof: X402PaymentProof = {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "1".repeat(64),
      nonce: req.nonce,
      policyId: "1",
    };
    const res = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json(proof) },
    });
    assert.equal(res.status, 402);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, "POLICY_MISMATCH");
  } finally {
    await server.stop();
  }
});

test("rejects receipt paid to another merchant or wrong token asset with 402", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const { server, baseUrl } = await startTestServer(async (n) => receipts.get(n) ?? null);
  try {
    const req = await getChallenge(baseUrl);
    const proof: X402PaymentProof = {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "1".repeat(64),
      nonce: req.nonce,
      policyId: "1",
    };

    // Wrong merchant
    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: UNTRUSTED,
      token: TESTNET_XLM_SAC_ID,
      amount: 5_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const resMerchant = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json(proof) },
    });
    assert.equal(resMerchant.status, 402);
    assert.equal(((await resMerchant.json()) as { code: string }).code, "MERCHANT_MISMATCH");

    // Wrong asset
    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: APPROVED,
      token: "CWRONGASSET1111111111111111111111111111111111111111111111",
      amount: 5_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const resAsset = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": encodeBase64Json(proof) },
    });
    assert.equal(resAsset.status, 402);
    assert.equal(((await resAsset.json()) as { code: string }).code, "ASSET_MISMATCH");
  } finally {
    await server.stop();
  }
});

test("rejects underpayment with 402, unlocks 200 on full payment, and blocks replay with 409", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const { server, baseUrl } = await startTestServer(async (n) => receipts.get(n) ?? null);
  try {
    const req = await getChallenge(baseUrl);
    const proofHeader = encodeBase64Json({
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "2".repeat(64),
      nonce: req.nonce,
      policyId: "1",
    } satisfies X402PaymentProof);

    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: APPROVED,
      token: TESTNET_XLM_SAC_ID,
      amount: 4_999_999n, // 1 stroop short
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const under = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(under.status, 402);
    assert.equal(((await under.json()) as { code: string }).code, "UNDERPAYMENT");

    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: APPROVED,
      token: TESTNET_XLM_SAC_ID,
      amount: 5_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    const ok = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(ok.status, 200);
    assert.ok(ok.headers.get("payment-response"));

    const replay = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(replay.status, 409);
  } finally {
    await server.stop();
  }
});

test("blocks replay of previously settled proof across server restart", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const s1 = await startTestServer(async (n) => receipts.get(n) ?? null);
  let proofHeader = "";
  try {
    const req = await getChallenge(s1.baseUrl);
    receipts.set(req.nonce, {
      policy_id: 1n,
      agent: "GAGENT",
      merchant: APPROVED,
      token: TESTNET_XLM_SAC_ID,
      amount: 5_000_000n,
      paid_at: 1_767_000_000n,
      nonce: hexToBytes32(req.nonce),
    });
    proofHeader = encodeBase64Json({
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "3".repeat(64),
      nonce: req.nonce,
      policyId: "1",
    } satisfies X402PaymentProof);

    const paid = await fetch(`${s1.baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(paid.status, 200);
  } finally {
    await s1.server.stop();
  }

  // Simulate server restart: fresh server instance does not recognize old nonce
  const s2 = await startTestServer(async (n) => receipts.get(n) ?? null);
  try {
    const replayedAfterRestart = await fetch(`${s2.baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(replayedAfterRestart.status, 402);
    assert.equal(
      ((await replayedAfterRestart.json()) as { code: string }).code,
      "UNKNOWN_OR_MISMATCHED_NONCE"
    );
  } finally {
    await s2.server.stop();
  }
});

test("returns clean 502 Bad Gateway when Stellar RPC is unreachable", async () => {
  const { server, baseUrl } = await startTestServer(async () => {
    throw new Error("ECONNREFUSED soroban-testnet.stellar.org");
  });
  try {
    const req = await getChallenge(baseUrl);
    const proofHeader = encodeBase64Json({
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash: "4".repeat(64),
      nonce: req.nonce,
      policyId: "1",
    } satisfies X402PaymentProof);

    const res = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "X-PAYMENT": proofHeader },
    });
    assert.equal(res.status, 502);
    assert.equal(((await res.json()) as { code: string }).code, "RPC_UNAVAILABLE");
  } finally {
    await server.stop();
  }
});

test("returns 404 for unknown endpoints and 200 for /health", async () => {
  const { server, baseUrl } = await startTestServer(async () => null);
  try {
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/v1/does-not-exist`)).status, 404);
  } finally {
    await server.stop();
  }
});
