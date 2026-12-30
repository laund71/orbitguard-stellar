import crypto from "node:crypto";
import http, { IncomingMessage, ServerResponse } from "node:http";
import {
  DEFAULT_CONTRACT_ID,
  OrbitGuardVaultClient,
  PaymentReceiptState,
  TESTNET_XLM_SAC_ID,
  explorerTxUrl,
} from "../stellar/vaultClient.js";
import {
  ExactFacilitator,
  X402AcceptOption,
  X402PolicyVaultProof,
  X402PolicyVaultRequirement,
  X402StandardSettlementResponse,
  buildStandardPaymentRequired,
  decodeBase64Json,
  encodeBase64Json,
  parseIncomingPaymentHeader,
} from "../x402/standardAdapter.js";

export type X402PaymentRequirement = X402PolicyVaultRequirement;
export type X402PaymentProof = X402PolicyVaultProof;
export { encodeBase64Json, decodeBase64Json };

export interface PaidEndpointSpec {
  path: string;
  description: string;
  amountStroops: bigint;
  payTo: string;
  payload: () => Record<string, unknown>;
}

export type ReceiptLookupFn = (
  policyId: bigint,
  nonceHex: string
) => Promise<PaymentReceiptState | null>;

export type TxConfirmFn = (txHash: string, policyId: bigint, nonceHex: string) => Promise<boolean>;

export interface X402ServerOptions {
  port?: number;
  host?: string;
  vaultContractId?: string;
  assetContractId?: string;
  network?: string;
  approvedMerchant: string;
  untrustedMerchant: string;
  readerPublicKey: string;
  lookupReceipt?: ReceiptLookupFn;
  confirmTx?: TxConfirmFn;
  exactFacilitator?: ExactFacilitator;
  maxIssuedNonces?: number;
  maxConsumedNonces?: number;
  rateLimitPerMinute?: number;
}

interface IssuedChallenge {
  path: string;
  amountStroops: bigint;
  payTo: string;
  expiresAt: number;
}

export class OrbitGuardX402Server {
  private server: http.Server | null = null;
  private readonly issuedNonces = new Map<string, IssuedChallenge>();
  private readonly inFlightNonces = new Set<string>();
  private readonly consumedNonces = new Map<string, number>();
  private readonly rateBuckets = new Map<string, { count: number; resetAt: number }>();
  private readonly endpoints: Map<string, PaidEndpointSpec>;
  private readonly vaultContractId: string;
  private readonly assetContractId: string;
  private readonly network: string;
  private readonly lookupReceipt: ReceiptLookupFn;
  private readonly confirmTx: TxConfirmFn;
  private readonly exactFacilitator?: ExactFacilitator;
  private readonly maxIssuedNonces: number;
  private readonly maxConsumedNonces: number;
  private readonly rateLimitPerMinute: number;

  constructor(private readonly options: X402ServerOptions) {
    this.vaultContractId = options.vaultContractId ?? DEFAULT_CONTRACT_ID;
    this.assetContractId = options.assetContractId ?? TESTNET_XLM_SAC_ID;
    this.network = options.network ?? "stellar:testnet";
    this.maxIssuedNonces = options.maxIssuedNonces ?? 10_000;
    this.maxConsumedNonces = options.maxConsumedNonces ?? 50_000;
    this.rateLimitPerMinute = options.rateLimitPerMinute ?? 120;
    this.exactFacilitator = options.exactFacilitator;

    const vaultClient = new OrbitGuardVaultClient({
      contractId: this.vaultContractId,
    });
    this.lookupReceipt =
      options.lookupReceipt ??
      ((policyId, nonceHex) =>
        vaultClient.getReceipt(options.readerPublicKey, policyId, nonceHex));
    this.confirmTx =
      options.confirmTx ??
      ((txHash, policyId, nonceHex) => vaultClient.confirmTransaction(txHash, policyId, nonceHex));

    const specs: PaidEndpointSpec[] = [
      {
        path: "/api/v1/market-signal",
        description: "Real-time Stellar DEX liquidity & funding signal (0.5 XLM)",
        amountStroops: 5_000_000n,
        payTo: options.approvedMerchant,
        payload: () => ({
          signal: "BULLISH_ACCUMULATION",
          pair: "XLM/USDC",
          confidence: 0.87,
          timestamp: new Date().toISOString(),
        }),
      },
      {
        path: "/api/v1/alpha-feed",
        description: "Curated Soroban protocol TVL & oracle anomaly feed (0.8 XLM)",
        amountStroops: 8_000_000n,
        payTo: options.approvedMerchant,
        payload: () => ({
          protocol: "Stellar Protocol 30 Bell",
          activeValidators: 42,
          anomalyScore: 0.04,
          timestamp: new Date().toISOString(),
        }),
      },
      {
        path: "/api/v1/premium-report",
        description: "Institutional orderbook deep-dive report (5.0 XLM - exceeds 2 XLM per-tx cap)",
        amountStroops: 50_000_000n,
        payTo: options.approvedMerchant,
        payload: () => ({
          report: "Institutional Deep Dive",
          timestamp: new Date().toISOString(),
        }),
      },
      {
        path: "/api/v1/untrusted-feed",
        description: "Third-party unverified feed paying an unapproved merchant (0.5 XLM)",
        amountStroops: 5_000_000n,
        payTo: options.untrustedMerchant,
        payload: () => ({
          warning: "Unverified third-party data",
        }),
      },
    ];

    this.endpoints = new Map(specs.map((s) => [s.path, s]));
  }

  private sendJson(
    res: ServerResponse,
    status: number,
    body: unknown,
    extraHeaders: Record<string, string> = {}
  ): void {
    res.writeHead(status, {
      "Content-Type": "application/json",
      ...extraHeaders,
    });
    res.end(JSON.stringify(body, null, 2));
  }

  private checkRateLimit(req: IncomingMessage): { allowed: boolean; retryAfterSec: number } {
    const ip = req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    // Periodically prune stale buckets
    if (this.rateBuckets.size > 2_000) {
      for (const [k, v] of this.rateBuckets) {
        if (v.resetAt <= now) this.rateBuckets.delete(k);
      }
    }
    const existing = this.rateBuckets.get(ip);
    if (!existing || existing.resetAt <= now) {
      this.rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
      return { allowed: true, retryAfterSec: 0 };
    }
    existing.count += 1;
    if (existing.count > this.rateLimitPerMinute) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  private sweepAndCapIssuedNonces(nowSec: number): void {
    for (const [nonce, challenge] of this.issuedNonces) {
      if (challenge.expiresAt < nowSec && !this.inFlightNonces.has(nonce)) {
        this.issuedNonces.delete(nonce);
      }
    }
    while (this.issuedNonces.size >= this.maxIssuedNonces) {
      const oldestKey = this.issuedNonces.keys().next().value;
      if (!oldestKey) break;
      this.issuedNonces.delete(oldestKey);
    }
  }

  private recordConsumedNonce(nonce: string, nowSec: number): void {
    this.consumedNonces.set(nonce, nowSec);
    while (this.consumedNonces.size > this.maxConsumedNonces) {
      const oldestKey = this.consumedNonces.keys().next().value;
      if (!oldestKey) break;
      this.consumedNonces.delete(oldestKey);
    }
  }

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    const rate = this.checkRateLimit(req);
    if (!rate.allowed) {
      return this.sendJson(
        res,
        429,
        { code: "RATE_LIMITED", error: "Too many requests; slow down" },
        { "Retry-After": String(rate.retryAfterSec) }
      );
    }

    if (pathname === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        return this.sendJson(
          res,
          405,
          { code: "METHOD_NOT_ALLOWED", error: "Only GET and HEAD are allowed on /health" },
          { Allow: "GET, HEAD" }
        );
      }
      if (method === "HEAD") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end();
        return;
      }
      return this.sendJson(res, 200, {
        status: "ok",
        service: "orbitguard-x402-server",
        vaultContract: this.vaultContractId,
        network: this.network,
        schemes: this.exactFacilitator ? ["soroban-policy-vault", "exact"] : ["soroban-policy-vault"],
      });
    }

    const spec = this.endpoints.get(pathname);
    if (!spec) {
      return this.sendJson(res, 404, { error: "Endpoint not found" });
    }

    if (method !== "GET") {
      return this.sendJson(
        res,
        405,
        { code: "METHOD_NOT_ALLOWED", error: "Only GET requests are allowed for paid resources" },
        { Allow: "GET" }
      );
    }

    // Accept canonical x402 v2 PAYMENT-SIGNATURE header OR legacy X-PAYMENT header
    const rawHeader =
      req.headers["payment-signature"] ?? req.headers["x-payment"];
    const paymentHeader =
      typeof rawHeader === "string" && rawHeader.trim().length > 0
        ? rawHeader.trim()
        : null;

    const nowSec = Math.floor(Date.now() / 1000);

    if (!paymentHeader) {
      this.sweepAndCapIssuedNonces(nowSec);
      const nonce = crypto.randomBytes(32).toString("hex");
      const expiresAt = nowSec + 300;
      this.issuedNonces.set(nonce, {
        path: spec.path,
        amountStroops: spec.amountStroops,
        payTo: spec.payTo,
        expiresAt,
      });

      const hostHeader = req.headers.host ?? "127.0.0.1";
      const resourceUrl = `http://${hostHeader}${spec.path}`;
      const standardRequired = buildStandardPaymentRequired({
        resourceUrl,
        description: spec.description,
        network: this.network,
        asset: this.assetContractId,
        amount: spec.amountStroops.toString(),
        payTo: spec.payTo,
        vaultContract: this.vaultContractId,
        nonce,
        expiresAt,
        includeExactScheme: Boolean(this.exactFacilitator),
      });

      const flatRequirement: X402PaymentRequirement = {
        x402Version: 2,
        scheme: "soroban-policy-vault",
        network: this.network,
        asset: this.assetContractId,
        amount: spec.amountStroops.toString(),
        payTo: spec.payTo,
        vaultContract: this.vaultContractId,
        nonce,
        resource: spec.path,
        description: spec.description,
        expiresAt,
      };

      return this.sendJson(
        res,
        402,
        {
          error: "Payment Required",
          x402: flatRequirement,
          paymentRequired: standardRequired,
        },
        {
          "PAYMENT-REQUIRED": encodeBase64Json(standardRequired),
        }
      );
    }

    const parsed = parseIncomingPaymentHeader(paymentHeader);
    if (parsed.kind === "invalid") {
      return this.sendJson(res, 400, {
        code: parsed.code,
        error: parsed.error,
      });
    }

    // Handle standard x402 "exact" scheme via pluggable facilitator
    if (parsed.kind === "exact") {
      if (!this.exactFacilitator) {
        return this.sendJson(res, 501, {
          code: "EXACT_FACILITATOR_NOT_CONFIGURED",
          error:
            "Standard x402 exact scheme requires a configured ExactFacilitator; use soroban-policy-vault or attach a facilitator",
        });
      }
      const reqOption: X402AcceptOption = {
        scheme: "exact",
        network: this.network,
        amount: spec.amountStroops.toString(),
        asset: this.assetContractId,
        payTo: spec.payTo,
        maxTimeoutSeconds: 300,
      };
      try {
        const verification = await this.exactFacilitator.verify(
          parsed.standardPayload,
          reqOption
        );
        if (!verification.isValid) {
          return this.sendJson(res, 402, {
            code: "EXACT_VERIFICATION_FAILED",
            error: verification.invalidReason ?? "Exact payment verification failed",
          });
        }
        const settled = await this.exactFacilitator.settle(
          parsed.standardPayload,
          reqOption
        );
        if (!settled.success) {
          return this.sendJson(res, 402, {
            code: "EXACT_SETTLEMENT_FAILED",
            error: settled.errorReason ?? "Exact payment settlement failed",
          });
        }
        const settlementResponse: X402StandardSettlementResponse = {
          success: true,
          transaction: settled.transaction,
          network: this.network,
          payer: settled.payer,
          verifiedOnChain: true,
          txHash: settled.transaction,
          explorerUrl: explorerTxUrl(settled.transaction),
          amount: spec.amountStroops.toString(),
          merchant: spec.payTo,
          paidAt: nowSec,
        };
        return this.sendJson(
          res,
          200,
          { paid: true, settlement: settlementResponse, data: spec.payload() },
          { "PAYMENT-RESPONSE": encodeBase64Json(settlementResponse) }
        );
      } catch {
        return this.sendJson(res, 502, {
          code: "FACILITATOR_UNAVAILABLE",
          error: "Upstream x402 facilitator temporarily unavailable",
        });
      }
    }

    // OrbitGuard soroban-policy-vault scheme
    const proof = parsed.proof;
    if (proof.network !== this.network) {
      return this.sendJson(res, 400, {
        code: "WRONG_NETWORK",
        error: `Wrong network in payment proof (expected ${this.network})`,
      });
    }
    if (typeof proof.nonce !== "string" || !/^[0-9a-fA-F]{64}$/.test(proof.nonce)) {
      return this.sendJson(res, 400, {
        code: "INVALID_NONCE",
        error: "Invalid nonce format (expected 64-char hex string)",
      });
    }
    if (typeof proof.txHash !== "string" || !/^[0-9a-fA-F]{64}$/.test(proof.txHash)) {
      return this.sendJson(res, 400, {
        code: "INVALID_TX_HASH",
        error: "Invalid txHash format (expected 64-char hex Stellar transaction hash)",
      });
    }
    if (typeof proof.policyId !== "string" || !/^\d+$/.test(proof.policyId)) {
      return this.sendJson(res, 400, {
        code: "INVALID_POLICY_ID",
        error: "Missing or non-numeric policyId in payment proof",
      });
    }

    const normalizedNonce = proof.nonce.toLowerCase();
    const normalizedTxHash = proof.txHash.toLowerCase();
    const policyIdBigInt = BigInt(proof.policyId);

    // Atomic synchronous reservation BEFORE any await (eliminates TOCTOU parallel replay race)
    if (this.consumedNonces.has(normalizedNonce)) {
      return this.sendJson(res, 409, {
        code: "REPLAY_BLOCKED",
        error: "Payment nonce already consumed (replay blocked)",
      });
    }
    if (this.inFlightNonces.has(normalizedNonce)) {
      return this.sendJson(res, 409, {
        code: "REPLAY_IN_PROGRESS",
        error: "Payment nonce verification already in progress (concurrent replay blocked)",
      });
    }

    const challenge = this.issuedNonces.get(normalizedNonce);
    if (!challenge || challenge.path !== spec.path) {
      return this.sendJson(res, 402, {
        code: "UNKNOWN_OR_MISMATCHED_NONCE",
        error: "Unknown, expired-across-restart, or mismatched payment nonce",
      });
    }
    if (nowSec > challenge.expiresAt) {
      this.issuedNonces.delete(normalizedNonce);
      return this.sendJson(res, 402, {
        code: "CHALLENGE_EXPIRED",
        error: "Payment challenge expired",
      });
    }

    this.inFlightNonces.add(normalizedNonce);
    try {
      let receipt: PaymentReceiptState | null;
      let txConfirmed: boolean;
      try {
        [receipt, txConfirmed] = await Promise.all([
          this.lookupReceipt(policyIdBigInt, normalizedNonce),
          this.confirmTx(normalizedTxHash, policyIdBigInt, normalizedNonce),
        ]);
      } catch {
        return this.sendJson(res, 502, {
          code: "RPC_UNAVAILABLE",
          error: "Upstream Stellar RPC verification temporarily unavailable",
        });
      }

      if (!txConfirmed) {
        return this.sendJson(res, 402, {
          code: "TX_NOT_CONFIRMED",
          error: "Transaction hash is not confirmed as SUCCESS on Stellar RPC",
        });
      }
      if (!receipt) {
        return this.sendJson(res, 402, {
          code: "RECEIPT_NOT_FOUND",
          error: "No on-chain PaymentReceipt found for (policyId, nonce)",
        });
      }
      if (receipt.policy_id !== policyIdBigInt) {
        return this.sendJson(res, 402, {
          code: "POLICY_MISMATCH",
          error: "On-chain receipt policy_id does not match proof policyId",
        });
      }
      if (receipt.merchant !== challenge.payTo) {
        return this.sendJson(res, 402, {
          code: "MERCHANT_MISMATCH",
          error: "On-chain receipt merchant does not match endpoint payTo",
        });
      }
      if (receipt.token !== this.assetContractId) {
        return this.sendJson(res, 402, {
          code: "ASSET_MISMATCH",
          error: "On-chain receipt asset does not match required token",
        });
      }
      if (receipt.amount < challenge.amountStroops) {
        return this.sendJson(res, 402, {
          code: "UNDERPAYMENT",
          error: "On-chain receipt amount is less than required price",
        });
      }

      this.recordConsumedNonce(normalizedNonce, nowSec);
      this.issuedNonces.delete(normalizedNonce);

      const paymentResponse: X402StandardSettlementResponse = {
        success: true,
        transaction: normalizedTxHash,
        network: this.network,
        payer: receipt.agent,
        verifiedOnChain: true,
        txHash: normalizedTxHash,
        explorerUrl: explorerTxUrl(normalizedTxHash),
        nonce: normalizedNonce,
        policyId: receipt.policy_id.toString(),
        amount: receipt.amount.toString(),
        merchant: receipt.merchant,
        paidAt: Number(receipt.paid_at),
      };

      return this.sendJson(
        res,
        200,
        {
          paid: true,
          settlement: paymentResponse,
          data: spec.payload(),
        },
        {
          "PAYMENT-RESPONSE": encodeBase64Json(paymentResponse),
        }
      );
    } finally {
      this.inFlightNonces.delete(normalizedNonce);
    }
  }

  async start(): Promise<{ port: number; baseUrl: string }> {
    const host = this.options.host ?? "127.0.0.1";
    const port = this.options.port ?? 4020;

    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      srv.on("error", reject);
      srv.listen(port, host, () => {
        this.server = srv;
        const addr = srv.address();
        const boundPort = typeof addr === "object" && addr ? addr.port : port;
        resolve({ port: boundPort, baseUrl: `http://${host}:${boundPort}` });
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve, reject) => {
      srv.close((err) => (err ? reject(err) : resolve()));
    });
  }
}
