import { Keypair } from "@stellar/stellar-sdk";
import {
  OrbitGuardVaultClient,
  VaultContractError,
  explorerTxUrl,
} from "../stellar/vaultClient.js";
import {
  X402PaymentProof,
  X402PaymentRequirement,
  decodeBase64Json,
  encodeBase64Json,
} from "../server/x402Server.js";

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

export class OrbitGuardAgentClient {
  constructor(
    private readonly vault: OrbitGuardVaultClient,
    private readonly agentKeypair: Keypair,
    private readonly policyId: bigint
  ) {}

  /**
   * Fetches an HTTP endpoint. If the server returns 402 Payment Required with
   * an x402 PAYMENT-REQUIRED header, the agent pays via the on-chain Soroban
   * policy vault and retries with the X-PAYMENT proof header.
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

    const requirement = decodeBase64Json<X402PaymentRequirement>(reqHeader);

    let txHash: string;
    try {
      const tx = await this.vault.payX402({
        agent: this.agentKeypair,
        policyId: this.policyId,
        merchantPublicKey: requirement.payTo,
        amountStroops: BigInt(requirement.amount),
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

    const proof: X402PaymentProof = {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: "stellar:testnet",
      txHash,
      nonce: requirement.nonce,
      policyId: this.policyId.toString(),
    };
    const proofHeader = encodeBase64Json(proof);

    const second = await fetch(url, {
      headers: {
        "X-PAYMENT": proofHeader,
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
