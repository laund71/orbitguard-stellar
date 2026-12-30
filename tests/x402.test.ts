import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { Keypair } from "@stellar/stellar-sdk";
import {
  OrbitGuardX402Server,
  decodeBase64Json,
  encodeBase64Json,
} from "../src/server/x402Server.js";
import { OrbitGuardAgentClient } from "../src/agent/agentClient.js";
import {
  OrbitGuardVaultClient,
  PaymentReceiptState,
  TESTNET_XLM_SAC_ID,
  parseVaultError,
} from "../src/stellar/vaultClient.js";
import {
  ExactFacilitator,
  X402StandardPaymentRequired,
  X402StandardSettlementResponse,
  buildStandardPaymentPayload,
  buildStandardPaymentRequired,
  parsePolicyVaultRequirement,
} from "../src/x402/standardAdapter.js";

const APPROVED = Keypair.random().publicKey();
const UNTRUSTED = Keypair.random().publicKey();
const AGENT = Keypair.random().publicKey();
const READER = Keypair.random().publicKey();
const VALID_TX_HASH = "a".repeat(64);

function makeReceipt(
  nonceHex: string,
  overrides: Partial<PaymentReceiptState> = {}
): PaymentReceiptState {
  return {
    policy_id: 1n,
    agent: AGENT,
    merchant: APPROVED,
    token: TESTNET_XLM_SAC_ID,
    amount: 5_000_000n,
    paid_at: BigInt(Math.floor(Date.now() / 1000)),
    nonce: Buffer.from(nonceHex, "hex"),
    ...overrides,
  };
}

test("parseVaultError maps Soroban contract error codes including v2 codes", () => {
  const err1 = parseVaultError("HostError: Error(Contract, #7)");
  assert.equal(err1.code, 7);
  assert.equal(err1.errorName, "ExceedsPerTxLimit");

  const err2 = parseVaultError("HostError: Error(Contract, #11)");
  assert.equal(err2.code, 11);
  assert.equal(err2.errorName, "InvalidAddress");

  const err3 = parseVaultError("HostError: Error(Contract, #12)");
  assert.equal(err3.code, 12);
  assert.equal(err3.errorName, "TokenNotAllowed");
});

test("x402 server emits canonical x402 v2 PAYMENT-REQUIRED and accepts PAYMENT-SIGNATURE", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    lookupReceipt: async (policyId, nonce) =>
      receipts.get(`${policyId}:${nonce}`) ?? null,
    confirmTx: async (txHash, policyId, nonceHex) => txHash === VALID_TX_HASH && policyId === 1n && nonceHex.length === 64,
  });

  const { baseUrl } = await server.start();
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
    assert.equal(r1.status, 402);

    const header = r1.headers.get("payment-required");
    assert.ok(header, "PAYMENT-REQUIRED header present");

    const std = decodeBase64Json<X402StandardPaymentRequired>(header);
    assert.equal(std.x402Version, 2);
    assert.equal(std.accepts.length, 1, "exact must not be advertised without an ExactFacilitator");
    assert.equal(std.accepts[0].scheme, "soroban-policy-vault");

    const parsedReq = parsePolicyVaultRequirement(header);
    assert.ok(parsedReq);
    assert.equal(parsedReq.amount, "5000000");

    receipts.set(`1:${parsedReq.nonce}`, makeReceipt(parsedReq.nonce));

    const payload = buildStandardPaymentPayload({
      requirement: parsedReq,
      txHash: VALID_TX_HASH,
      policyId: "1",
    });

    const r2 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "PAYMENT-SIGNATURE": encodeBase64Json(payload) },
    });
    assert.equal(r2.status, 200);

    const respHeader = r2.headers.get("payment-response");
    assert.ok(respHeader, "PAYMENT-RESPONSE header present");
    const settlement = decodeBase64Json<X402StandardSettlementResponse>(respHeader);
    assert.equal(settlement.success, true);
    assert.equal(settlement.transaction, VALID_TX_HASH);
    assert.equal(settlement.network, "stellar:testnet");
    assert.equal(settlement.payer, AGENT);

    // Replay with uppercase nonce must still be blocked (409)
    const upperPayload = buildStandardPaymentPayload({
      requirement: { ...parsedReq, nonce: parsedReq.nonce.toUpperCase() },
      txHash: VALID_TX_HASH,
      policyId: "1",
    });
    const r3 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "PAYMENT-SIGNATURE": encodeBase64Json(upperPayload) },
    });
    assert.equal(r3.status, 409);
  } finally {
    await server.stop();
  }
});

test("atomic nonce consumption prevents TOCTOU race across N parallel identical requests", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    lookupReceipt: async (policyId, nonce) => {
      // Simulate slow Stellar RPC latency to expose any TOCTOU window
      await new Promise((r) => setTimeout(r, 40));
      return receipts.get(`${policyId}:${nonce}`) ?? null;
    },
    confirmTx: async () => {
      await new Promise((r) => setTimeout(r, 20));
      return true;
    },
  });

  const { baseUrl } = await server.start();
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
    const req = parsePolicyVaultRequirement(r1.headers.get("payment-required")!)!;
    receipts.set(`1:${req.nonce}`, makeReceipt(req.nonce));

    const proofHeader = encodeBase64Json(
      buildStandardPaymentPayload({
        requirement: req,
        txHash: VALID_TX_HASH,
        policyId: "1",
      })
    );

    const N = 8;
    const responses = await Promise.all(
      Array.from({ length: N }, () =>
        fetch(`${baseUrl}/api/v1/market-signal`, {
          headers: { "PAYMENT-SIGNATURE": proofHeader },
        })
      )
    );

    const statuses = responses.map((r) => r.status);
    const okCount = statuses.filter((s) => s === 200).length;
    const conflictCount = statuses.filter((s) => s === 409).length;
    assert.equal(okCount, 1, `expected strictly 1 200 OK, got ${statuses.join(",")}`);
    assert.equal(conflictCount, N - 1, `expected ${N - 1} 409 Conflicts, got ${statuses.join(",")}`);
  } finally {
    await server.stop();
  }
});

test("rejects invalid txHash format (400) and unconfirmed txHash (402)", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    lookupReceipt: async (policyId, nonce) =>
      receipts.get(`${policyId}:${nonce}`) ?? null,
    confirmTx: async (txHash) => txHash === VALID_TX_HASH,
  });

  const { baseUrl } = await server.start();
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
    const req = parsePolicyVaultRequirement(r1.headers.get("payment-required")!)!;
    receipts.set(`1:${req.nonce}`, makeReceipt(req.nonce));

    // Not 64-char hex -> 400
    const badFormat = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: {
        "X-PAYMENT": encodeBase64Json({
          x402Version: 2,
          scheme: "soroban-policy-vault",
          network: "stellar:testnet",
          txHash: "not-a-valid-stellar-hash",
          nonce: req.nonce,
          policyId: "1",
        }),
      },
    });
    assert.equal(badFormat.status, 400);

    // Valid 64-char hex but not confirmed on chain -> 402 TX_NOT_CONFIRMED
    const fakeHash = "f".repeat(64);
    const unconfirmed = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: {
        "X-PAYMENT": encodeBase64Json({
          x402Version: 2,
          scheme: "soroban-policy-vault",
          network: "stellar:testnet",
          txHash: fakeHash,
          nonce: req.nonce,
          policyId: "1",
        }),
      },
    });
    assert.equal(unconfirmed.status, 402);
    const body = (await unconfirmed.json()) as { code: string };
    assert.equal(body.code, "TX_NOT_CONFIRMED");
  } finally {
    await server.stop();
  }
});

test("returns generic 502 body without leaking internal RPC errors", async () => {
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    lookupReceipt: async () => {
      throw new Error("INTERNAL_SECRET_RPC_STACK_TRACE_12345");
    },
    confirmTx: async () => true,
  });

  const { baseUrl } = await server.start();
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
    const req = parsePolicyVaultRequirement(r1.headers.get("payment-required")!)!;
    const r2 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: {
        "PAYMENT-SIGNATURE": encodeBase64Json(
          buildStandardPaymentPayload({
            requirement: req,
            txHash: VALID_TX_HASH,
            policyId: "1",
          })
        ),
      },
    });
    assert.equal(r2.status, 502);
    const text = await r2.text();
    assert.ok(!text.includes("INTERNAL_SECRET_RPC_STACK_TRACE_12345"), "502 must not leak raw error");
    assert.ok(text.includes("RPC_UNAVAILABLE"));
  } finally {
    await server.stop();
  }
});

test("enforces HTTP method restrictions (405) and rate limiting (429)", async () => {
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    rateLimitPerMinute: 4,
    lookupReceipt: async () => null,
    confirmTx: async () => true,
  });

  const { baseUrl } = await server.start();
  try {
    const postPaid = await fetch(`${baseUrl}/api/v1/market-signal`, { method: "POST" });
    assert.equal(postPaid.status, 405);
    assert.equal(postPaid.headers.get("allow"), "GET");

    const postHealth = await fetch(`${baseUrl}/health`, { method: "POST" });
    assert.equal(postHealth.status, 405);

    // 3rd and 4th requests allowed, 5th triggers 429
    await fetch(`${baseUrl}/health`);
    await fetch(`${baseUrl}/health`);
    const limited = await fetch(`${baseUrl}/health`);
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get("retry-after"));
  } finally {
    await server.stop();
  }
});

test("standard x402 exact scheme works via pluggable ExactFacilitator", async () => {
  const mockFacilitator: ExactFacilitator = {
    verify: async (payload, req) => ({
      isValid: payload.accepted.scheme === "exact" && payload.accepted.amount === req.amount,
      payer: AGENT,
    }),
    settle: async () => ({
      success: true,
      transaction: VALID_TX_HASH,
      payer: AGENT,
    }),
  };

  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    exactFacilitator: mockFacilitator,
  });

  const { baseUrl } = await server.start();
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
    const std = decodeBase64Json<X402StandardPaymentRequired>(
      r1.headers.get("payment-required")!
    );
    const exactOpt = std.accepts.find((a) => a.scheme === "exact")!;
    assert.ok(exactOpt);

    const exactPayment = {
      x402Version: 2,
      resource: std.resource,
      accepted: exactOpt,
      payload: { transaction: "AAAAAgAAAABmockSignedXdr==" },
    };

    const r2 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: { "PAYMENT-SIGNATURE": encodeBase64Json(exactPayment) },
    });
    assert.equal(r2.status, 200);
    const settlement = decodeBase64Json<X402StandardSettlementResponse>(
      r2.headers.get("payment-response")!
    );
    assert.equal(settlement.success, true);
    assert.equal(settlement.transaction, VALID_TX_HASH);
  } finally {
    await server.stop();
  }
});

test("agentClient validates network, asset, vault, expiry, and local maxAmount before calling payX402", async () => {
  let payCalled = false;
  const fakeVault = {
    contractId: "CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR",
    payX402: async () => {
      payCalled = true;
      throw new Error("should not be called");
    },
  } as unknown as OrbitGuardVaultClient;

  const agent = new OrbitGuardAgentClient({
    vault: fakeVault,
    agentKeypair: Keypair.random(),
    policyId: 1n,
    maxAmountStroops: 10_000_000n, // 1 XLM local max
  });

  const nonceHex = "b".repeat(64);
  const future = Math.floor(Date.now() / 1000) + 300;
  const cases: Array<{ label: string; overrides: Record<string, unknown>; expectedMatch: RegExp }> = [
    { label: "wrong network", overrides: { network: "stellar:pubnet" }, expectedMatch: /network mismatch/ },
    { label: "wrong asset", overrides: { asset: "CWRONGASSET" }, expectedMatch: /asset mismatch/ },
    { label: "wrong vault", overrides: { vaultContract: "CWRONGVAULT" }, expectedMatch: /untrusted vault/ },
    { label: "expired", overrides: { expiresAt: future - 600 }, expectedMatch: /expired/ },
    { label: "exceeds local max", overrides: { amount: "50000000" }, expectedMatch: /exceeds local agent max/ },
  ];

  for (const c of cases) {
    const reqObj = buildStandardPaymentRequired({
      resourceUrl: "http://127.0.0.1/test",
      description: "test",
      network: (c.overrides.network as string) ?? "stellar:testnet",
      asset: (c.overrides.asset as string) ?? TESTNET_XLM_SAC_ID,
      amount: (c.overrides.amount as string) ?? "5000000",
      payTo: APPROVED,
      vaultContract: (c.overrides.vaultContract as string) ?? fakeVault.contractId,
      nonce: nonceHex,
      expiresAt: (c.overrides.expiresAt as number) ?? future,
    });

    const srv = http.createServer((_req, res) => {
      res.writeHead(402, {
        "Content-Type": "application/json",
        "PAYMENT-REQUIRED": encodeBase64Json(reqObj),
      });
      res.end(JSON.stringify({ error: "Payment Required" }));
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const addr = srv.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const res = await agent.fetchPaidResource(`http://127.0.0.1:${port}/test`);
      assert.equal(res.paid, false, c.label);
      assert.match(res.blockedReason ?? "", c.expectedMatch, c.label);
      assert.equal(payCalled, false, `payX402 must not be called for ${c.label}`);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
});

test("rejects policy_id, merchant, asset mismatch, and underpayment on receipt", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    lookupReceipt: async (policyId, nonce) =>
      receipts.get(`${policyId}:${nonce}`) ?? null,
    confirmTx: async () => true,
  });

  const { baseUrl } = await server.start();
  try {
    const scenarios: Array<{ override: Partial<PaymentReceiptState>; expectedCode: string }> = [
      { override: { policy_id: 999n }, expectedCode: "POLICY_MISMATCH" },
      { override: { merchant: UNTRUSTED }, expectedCode: "MERCHANT_MISMATCH" },
      { override: { token: "COTHERTOKEN" }, expectedCode: "ASSET_MISMATCH" },
      { override: { amount: 1_000_000n }, expectedCode: "UNDERPAYMENT" },
    ];

    for (const s of scenarios) {
      const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
      const req = parsePolicyVaultRequirement(r1.headers.get("payment-required")!)!;
      receipts.set(`1:${req.nonce}`, makeReceipt(req.nonce, s.override));

      const r2 = await fetch(`${baseUrl}/api/v1/market-signal`, {
        headers: {
          "PAYMENT-SIGNATURE": encodeBase64Json(
            buildStandardPaymentPayload({
              requirement: req,
              txHash: VALID_TX_HASH,
              policyId: "1",
            })
          ),
        },
      });
      assert.equal(r2.status, 402);
      const body = (await r2.json()) as { code: string };
      assert.equal(body.code, s.expectedCode);
    }
  } finally {
    await server.stop();
  }
});


test("txHash confirmation binds to matching (policyId, nonce) and rejects mismatched tx proofs", async () => {
  const receipts = new Map<string, PaymentReceiptState>();
  let confirmedArgs: { txHash: string; policyId: bigint; nonceHex: string } | null = null;
  const server = new OrbitGuardX402Server({
    port: 0,
    approvedMerchant: APPROVED,
    untrustedMerchant: UNTRUSTED,
    readerPublicKey: READER,
    lookupReceipt: async (policyId, nonce) =>
      receipts.get(`${policyId}:${nonce}`) ?? null,
    confirmTx: async (txHash, policyId, nonceHex) => {
      confirmedArgs = { txHash, policyId, nonceHex };
      // Simulate txHash belonging to a different nonce/policy
      return false;
    },
  });

  const { baseUrl } = await server.start();
  try {
    const r1 = await fetch(`${baseUrl}/api/v1/market-signal`);
    const req = parsePolicyVaultRequirement(r1.headers.get("payment-required")!)!;
    receipts.set(`1:${req.nonce}`, makeReceipt(req.nonce));

    const r2 = await fetch(`${baseUrl}/api/v1/market-signal`, {
      headers: {
        "PAYMENT-SIGNATURE": encodeBase64Json(
          buildStandardPaymentPayload({
            requirement: req,
            txHash: VALID_TX_HASH,
            policyId: "1",
          })
        ),
      },
    });
    assert.equal(r2.status, 402);
    const body = (await r2.json()) as { code: string };
    assert.equal(body.code, "TX_NOT_CONFIRMED");
    assert.deepEqual(confirmedArgs, {
      txHash: VALID_TX_HASH,
      policyId: 1n,
      nonceHex: req.nonce,
    });
  } finally {
    await server.stop();
  }
});
