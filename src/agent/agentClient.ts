import { Keypair } from "@stellar/stellar-sdk";
import {
  OrbitGuardVaultClient,
  TESTNET_XLM_SAC_ID,
  VaultContractError,
  explorerTxUrl,
} from "../stellar/vaultClient.js";
import {
  buildStandardPaymentPayload,
  encodeBase64Json,
  parsePolicyVaultRequirement,
} from "../x402/standardAdapter.js";

export interface AgentFetchResult {
  status: number;
  paid: boolean;
  txHash?: string;
  explorerUrl?: string;
  nonce?: string;
  paymentProofHeader?: string;
  data?: unknown;
  blockedReason?: string;
  vaultErrorName?: string;
}

export interface AgentClientOptions {
  vault: OrbitGuardVaultClient;
  agentKeypair: Keypair;
  policyId: bigint;
  expectedNetwork?: string;
  expectedAsset?: string;
  /** Local client-side safety ceiling in stroops (default: 100 XLM = 1_000_000_000n; set lower to test local guard) */
  maxAmountStroops?: bigint;
  /** "v2" sends canonical PAYMENT-SIGNATURE; "legacy" sends X-PAYMENT */
  headerMode?: "v2" | "legacy";
}

export class OrbitGuardAgentClient {
  private readonly vault: OrbitGuardVaultClient;
  private readonly agentKeypair: Keypair;
  private readonly policyId: bigint;
  private readonly expectedNetwork: string;
  private readonly expectedAsset: string;
  private readonly maxAmountStroops: bigint;
  private readonly headerMode: "v2" | "legacy";

  constructor(options: AgentClientOptions) {
    this.vault = options.vault;
    this.agentKeypair = options.agentKeypair;
    this.policyId = options.policyId;
    this.expectedNetwork = options.expectedNetwork ?? "stellar:testnet";
    this.expectedAsset = options.expectedAsset ?? TESTNET_XLM_SAC_ID;
    this.maxAmountStroops = options.maxAmountStroops ?? 1_000_000_000n;
    this.headerMode = options.headerMode ?? "v2";
  }

  /**
   * Fetches an HTTP resource. If the server replies 402 Payment Required with
   * an x402 PAYMENT-REQUIRED header, validates scheme, network, asset, vault,
   * expiry, and local max amount BEFORE paying via the Soroban policy vault,
   * then retries with PAYMENT-SIGNATURE (canonical x402 v2) or X-PAYMENT.
   */
  async fetchPaidResource(url: string): Promise<AgentFetchResult> {
    const first = await fetch(url);
    if (first.status !== 402) {
      const data = await first.json().catch(() => null);
      return { status: first.status, paid: false, data };
    }

    const reqHeader = first.headers.get("payment-required");
    if (!reqHeader) {
      return {
        status: 402,
        paid: false,
        blockedReason: "Missing PAYMENT-REQUIRED header on 402 response",
      };
    }

    let requirement;
    try {
      requirement = parsePolicyVaultRequirement(reqHeader);
    } catch {
      return {
        status: 402,
        paid: false,
        blockedReason: "Malformed PAYMENT-REQUIRED header",
      };
    }

    if (!requirement) {
      return {
        status: 402,
        paid: false,
        blockedReason: "Unsupported x402 challenge (missing soroban-policy-vault accept option)",
      };
    }

    if (requirement.network !== this.expectedNetwork) {
      return {
        status: 402,
        paid: false,
        blockedReason: `Rejected 402: network mismatch (got ${requirement.network}, expected ${this.expectedNetwork})`,
      };
    }
    if (requirement.asset !== this.expectedAsset) {
      return {
        status: 402,
        paid: false,
        blockedReason: `Rejected 402: asset mismatch (got ${requirement.asset}, expected ${this.expectedAsset})`,
      };
    }
    if (requirement.vaultContract !== this.vault.contractId) {
      return {
        status: 402,
        paid: false,
        blockedReason: `Rejected 402: untrusted vault contract (${requirement.vaultContract})`,
      };
    }
    if (!/^[0-9a-fA-F]{64}$/.test(requirement.nonce)) {
      return {
        status: 402,
        paid: false,
        blockedReason: "Rejected 402: invalid nonce format",
      };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (requirement.expiresAt <= nowSec) {
      return {
        status: 402,
        paid: false,
        blockedReason: "Rejected 402: payment challenge already expired",
      };
    }
    if (!/^\d+$/.test(requirement.amount)) {
      return {
        status: 402,
        paid: false,
        blockedReason: "Rejected 402: non-numeric amount",
      };
    }
    const amountStroops = BigInt(requirement.amount);
    if (amountStroops <= 0n) {
      return {
        status: 402,
        paid: false,
        blockedReason: "Rejected 402: amount must be positive",
      };
    }
    if (amountStroops > this.maxAmountStroops) {
      return {
        status: 402,
        paid: false,
        blockedReason: `Rejected 402: amount ${amountStroops} exceeds local agent max ${this.maxAmountStroops}`,
      };
    }

    let txHash: string;
    try {
      const tx = await this.vault.payX402({
        agent: this.agentKeypair,
        policyId: this.policyId,
        merchantPublicKey: requirement.payTo,
        amountStroops,
        nonceHex: requirement.nonce,
      });
      txHash = tx.txHash;
    } catch (err) {
      if (err instanceof VaultContractError) {
        return {
          status: 402,
          paid: false,
          nonce: requirement.nonce,
          blockedReason: err.message,
          vaultErrorName: err.errorName,
        };
      }
      throw err;
    }

    const proofHeader =
      this.headerMode === "legacy"
        ? encodeBase64Json({
            x402Version: 2,
            scheme: "soroban-policy-vault",
            network: this.expectedNetwork,
            txHash,
            nonce: requirement.nonce,
            policyId: this.policyId.toString(),
          })
        : encodeBase64Json(
            buildStandardPaymentPayload({
              requirement,
              txHash,
              policyId: this.policyId.toString(),
            })
          );

    const headerName =
      this.headerMode === "legacy" ? "X-PAYMENT" : "PAYMENT-SIGNATURE";

    const second = await fetch(url, {
      headers: {
        [headerName]: proofHeader,
      },
    });
    const data = await second.json().catch(() => null);

    return {
      status: second.status,
      paid: second.status === 200,
      txHash,
      explorerUrl: explorerTxUrl(txHash),
      nonce: requirement.nonce,
      paymentProofHeader: proofHeader,
      data,
    };
  }
}
