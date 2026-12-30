import crypto from "node:crypto";
import http, { IncomingMessage, ServerResponse } from "node:http";
import {
  DEFAULT_CONTRACT_ID,
  OrbitGuardVaultClient,
  PaymentReceiptState,
  TESTNET_XLM_SAC_ID,
  explorerTxUrl,
} from "../stellar/vaultClient.js";

export interface X402PaymentRequirement {
  x402Version: 2;
  scheme: "soroban-policy-vault";
  network: "stellar:testnet";
  asset: string;
  amount: string; // stroops as decimal string
  payTo: string;
  vaultContract: string;
  nonce: string; // 32-byte hex
  resource: string;
  description: string;
  expiresAt: number; // unix seconds
}

export interface X402PaymentProof {
  x402Version: 2;
  scheme: "soroban-policy-vault";
  network: "stellar:testnet";
  txHash: string;
  nonce: string;
  policyId: string;
}

export interface PaidEndpointSpec {
  path: string;
  description: string;
  amountStroops: bigint;
  payTo: string;
  payload: () => Record<string, unknown>;
}

export type ReceiptLookupFn = (
  nonceHex: string
) => Promise<PaymentReceiptState | null>;

export function encodeBase64Json(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

export function decodeBase64Json<T>(headerVal: string): T {
  const raw = Buffer.from(headerVal, "base64").toString("utf8");
  return JSON.parse(raw) as T;
}

export interface X402ServerOptions {
  port?: number;
  host?: string;
  vaultContractId?: string;
  assetContractId?: string;
  approvedMerchant: string;
  untrustedMerchant: string;
  readerPublicKey: string;
  lookupReceipt?: ReceiptLookupFn;
}

export class OrbitGuardX402Server {
  private server: http.Server | null = null;
  private readonly issuedNonces = new Map<
    string,
    { path: string; amountStroops: bigint; payTo: string; expiresAt: number }
  >();
  private readonly consumedNonces = new Set<string>();
  private readonly endpoints: Map<string, PaidEndpointSpec>;
  private readonly vaultContractId: string;
  private readonly assetContractId: string;
  private readonly lookupReceipt: ReceiptLookupFn;

  constructor(private readonly options: X402ServerOptions) {
    this.vaultContractId = options.vaultContractId ?? DEFAULT_CONTRACT_ID;
    this.assetContractId = options.assetContractId ?? TESTNET_XLM_SAC_ID;
    const vaultClient = new OrbitGuardVaultClient({
      contractId: this.vaultContractId,
    });
    this.lookupReceipt =
      options.lookupReceipt ??
      ((nonceHex) =>
        vaultClient.getReceipt(options.readerPublicKey, nonceHex));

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

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    if (pathname === "/health") {
      return this.sendJson(res, 200, {
        status: "ok",
        service: "orbitguard-x402-server",
        vaultContract: this.vaultContractId,
        network: "stellar:testnet",
      });
    }

    const spec = this.endpoints.get(pathname);
    if (!spec) {
      return this.sendJson(res, 404, { error: "Endpoint not found" });
    }

    const paymentHeader = req.headers["x-payment"];
    if (!paymentHeader || typeof paymentHeader !== "string") {
      const nonce = crypto.randomBytes(32).toString("hex");
      const expiresAt = Math.floor(Date.now() / 1000) + 300;
      this.issuedNonces.set(nonce, {
        path: spec.path,
        amountStroops: spec.amountStroops,
        payTo: spec.payTo,
        expiresAt,
      });

      const requirement: X402PaymentRequirement = {
        x402Version: 2,
        scheme: "soroban-policy-vault",
        network: "stellar:testnet",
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
          x402: requirement,
        },
        {
          "PAYMENT-REQUIRED": encodeBase64Json(requirement),
        }
      );
    }

    // Verify X-PAYMENT proof against on-chain Soroban PaymentReceipt
    let rawProof: unknown;
    try {
      rawProof = decodeBase64Json<unknown>(paymentHeader);
    } catch {
      return this.sendJson(res, 400, {
        code: "MALFORMED_PAYMENT_HEADER",
        error: "Malformed X-PAYMENT header (expected base64-encoded JSON)",
      });
    }

    if (!rawProof || typeof rawProof !== "object" || Array.isArray(rawProof)) {
      return this.sendJson(res, 400, {
        code: "INVALID_PAYMENT_PROOF",
        error: "X-PAYMENT payload must be a JSON object",
      });
    }

    const proof = rawProof as Partial<X402PaymentProof>;
    if (proof.x402Version !== 2) {
      return this.sendJson(res, 400, {
        code: "UNSUPPORTED_X402_VERSION",
        error: "Unsupported x402Version (expected 2)",
      });
    }
    if (proof.scheme !== "soroban-policy-vault") {
      return this.sendJson(res, 400, {
        code: "UNSUPPORTED_SCHEME",
        error: "Unsupported payment scheme (expected soroban-policy-vault)",
      });
    }
    if (proof.network !== "stellar:testnet") {
      return this.sendJson(res, 400, {
        code: "WRONG_NETWORK",
        error: "Wrong network in X-PAYMENT proof (expected stellar:testnet)",
      });
    }
    if (typeof proof.nonce !== "string" || !/^[0-9a-fA-F]{64}$/.test(proof.nonce)) {
      return this.sendJson(res, 400, {
        code: "INVALID_NONCE",
        error: "Invalid nonce format (expected 64-char hex string)",
      });
    }
    if (typeof proof.txHash !== "string" || proof.txHash.trim().length < 16) {
      return this.sendJson(res, 400, {
        code: "INVALID_TX_HASH",
        error: "Missing or invalid txHash in X-PAYMENT proof",
      });
    }
    if (typeof proof.policyId !== "string" || !/^\d+$/.test(proof.policyId)) {
      return this.sendJson(res, 400, {
        code: "INVALID_POLICY_ID",
        error: "Missing or non-numeric policyId in X-PAYMENT proof",
      });
    }

    if (this.consumedNonces.has(proof.nonce)) {
      return this.sendJson(res, 409, {
        code: "REPLAY_BLOCKED",
        error: "Payment nonce already consumed (replay blocked)",
      });
    }

    const challenge = this.issuedNonces.get(proof.nonce);
    if (!challenge || challenge.path !== spec.path) {
      return this.sendJson(res, 402, {
        code: "UNKNOWN_OR_MISMATCHED_NONCE",
        error: "Unknown, expired-across-restart, or mismatched payment nonce",
      });
    }
    if (Math.floor(Date.now() / 1000) > challenge.expiresAt) {
      return this.sendJson(res, 402, {
        code: "CHALLENGE_EXPIRED",
        error: "Payment challenge expired",
      });
    }

    let receipt: PaymentReceiptState | null;
    try {
      receipt = await this.lookupReceipt(proof.nonce);
    } catch (err) {
      return this.sendJson(res, 502, {
        code: "RPC_UNAVAILABLE",
        error: `Failed to verify receipt on Stellar RPC: ${String(err)}`,
      });
    }

    if (!receipt) {
      return this.sendJson(res, 402, {
        code: "RECEIPT_NOT_FOUND",
        error: "No on-chain PaymentReceipt found for nonce",
      });
    }
    if (receipt.policy_id.toString() !== proof.policyId) {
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

    this.consumedNonces.add(proof.nonce);
    this.issuedNonces.delete(proof.nonce);

    const paymentResponse = {
      verifiedOnChain: true,
      txHash: proof.txHash,
      explorerUrl: explorerTxUrl(proof.txHash),
      nonce: proof.nonce,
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
