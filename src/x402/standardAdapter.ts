/**
 * Standard x402 v2 HTTP Transport Adapter for Stellar Soroban.
 *
 * Implements the canonical x402 v2 HTTP headers and JSON envelopes:
 * - PAYMENT-REQUIRED (base64 PaymentRequired with resource + accepts[])
 * - PAYMENT-SIGNATURE (base64 PaymentPayload with accepted + payload)
 * - PAYMENT-RESPONSE (base64 SettlementResponse with success, transaction, network, payer)
 *
 * Supports both:
 * 1. "soroban-policy-vault" (OrbitGuard's on-chain spending-policy vault scheme)
 * 2. "exact" (standard Stellar x402 scheme via pluggable ExactFacilitator interface)
 * Plus backward-compatible parsing of legacy flat X-PAYMENT / PAYMENT-REQUIRED payloads.
 */

export interface X402ResourceInfo {
  url: string;
  description: string;
  mimeType: string;
}

export interface X402AcceptOption {
  scheme: "soroban-policy-vault" | "exact" | string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

export interface X402StandardPaymentRequired {
  x402Version: 2;
  error?: string;
  resource: X402ResourceInfo;
  accepts: X402AcceptOption[];
}

export interface X402PolicyVaultRequirement {
  x402Version: 2;
  scheme: "soroban-policy-vault";
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  vaultContract: string;
  nonce: string;
  resource: string;
  description: string;
  expiresAt: number;
}

export interface X402StandardPaymentPayload {
  x402Version: 2;
  resource?: X402ResourceInfo;
  accepted: X402AcceptOption;
  payload: Record<string, unknown>;
}

export interface X402PolicyVaultProof {
  x402Version: 2;
  scheme: "soroban-policy-vault";
  network: string;
  txHash: string;
  nonce: string;
  policyId: string;
}

export interface X402StandardSettlementResponse {
  success: boolean;
  transaction: string;
  network: string;
  payer: string;
  errorReason?: string;
  // OrbitGuard audit extensions
  verifiedOnChain?: boolean;
  txHash?: string;
  explorerUrl?: string;
  nonce?: string;
  policyId?: string;
  amount?: string;
  merchant?: string;
  paidAt?: number;
}

export interface ExactFacilitatorResult {
  success: boolean;
  transaction: string;
  payer: string;
  errorReason?: string;
}

/**
 * Pluggable facilitator interface for the standard x402 "exact" scheme on Stellar
 * (specs/schemes/exact/scheme_exact_stellar.md).
 */
export interface ExactFacilitator {
  verify(
    payload: X402StandardPaymentPayload,
    requirement: X402AcceptOption
  ): Promise<{ isValid: boolean; invalidReason?: string; payer?: string }>;
  settle(
    payload: X402StandardPaymentPayload,
    requirement: X402AcceptOption
  ): Promise<ExactFacilitatorResult>;
}

export function encodeBase64Json(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

export function decodeBase64Json<T>(headerVal: string): T {
  const raw = Buffer.from(headerVal, "base64").toString("utf8");
  return JSON.parse(raw) as T;
}

/**
 * Builds a canonical x402 v2 PaymentRequired envelope advertising OrbitGuard's
 * soroban-policy-vault scheme alongside the standard Stellar "exact" scheme.
 */
export function buildStandardPaymentRequired(params: {
  resourceUrl: string;
  description: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  vaultContract: string;
  nonce: string;
  expiresAt: number;
  maxTimeoutSeconds?: number;
  includeExactScheme?: boolean;
}): X402StandardPaymentRequired {
  const maxTimeoutSeconds = params.maxTimeoutSeconds ?? 300;
  const accepts: X402AcceptOption[] = [
    {
      scheme: "soroban-policy-vault",
      network: params.network,
      amount: params.amount,
      asset: params.asset,
      payTo: params.payTo,
      maxTimeoutSeconds,
      extra: {
        vaultContract: params.vaultContract,
        nonce: params.nonce,
        expiresAt: params.expiresAt,
      },
    },
  ];

  if (params.includeExactScheme !== false) {
    accepts.push({
      scheme: "exact",
      network: params.network,
      amount: params.amount,
      asset: params.asset,
      payTo: params.payTo,
      maxTimeoutSeconds,
      extra: {
        areFeesSponsored: false,
        nonce: params.nonce,
        expiresAt: params.expiresAt,
      },
    });
  }

  return {
    x402Version: 2,
    error: "PAYMENT-SIGNATURE header is required",
    resource: {
      url: params.resourceUrl,
      description: params.description,
      mimeType: "application/json",
    },
    accepts,
  };
}

/**
 * Parses either a canonical x402 v2 PAYMENT-REQUIRED header (with accepts[])
 * or a legacy flat OrbitGuard requirement header into a normalized policy-vault requirement.
 */
export function parsePolicyVaultRequirement(
  headerValue: string
): X402PolicyVaultRequirement | null {
  const parsed = decodeBase64Json<Record<string, unknown>>(headerValue);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  // Canonical x402 v2 envelope with accepts[]
  if (Array.isArray(parsed.accepts)) {
    if (parsed.x402Version !== 2) return null;
    const match = (parsed.accepts as X402AcceptOption[]).find(
      (a) => a && typeof a === "object" && a.scheme === "soroban-policy-vault"
    );
    if (!match) return null;
    const extra = (match.extra ?? {}) as Record<string, unknown>;
    const resourceObj = (parsed.resource ?? {}) as Record<string, unknown>;
    if (
      typeof extra.vaultContract !== "string" ||
      typeof extra.nonce !== "string" ||
      typeof extra.expiresAt !== "number"
    ) {
      return null;
    }
    return {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: String(match.network ?? ""),
      asset: String(match.asset ?? ""),
      amount: String(match.amount ?? ""),
      payTo: String(match.payTo ?? ""),
      vaultContract: extra.vaultContract,
      nonce: extra.nonce,
      resource: String(resourceObj.url ?? ""),
      description: String(resourceObj.description ?? ""),
      expiresAt: extra.expiresAt,
    };
  }

  // Legacy flat OrbitGuard requirement
  if (
    parsed.x402Version === 2 &&
    parsed.scheme === "soroban-policy-vault" &&
    typeof parsed.vaultContract === "string" &&
    typeof parsed.nonce === "string" &&
    typeof parsed.expiresAt === "number"
  ) {
    return parsed as unknown as X402PolicyVaultRequirement;
  }

  return null;
}

/**
 * Builds a canonical x402 v2 PaymentPayload for PAYMENT-SIGNATURE.
 */
export function buildStandardPaymentPayload(params: {
  requirement: X402PolicyVaultRequirement;
  txHash: string;
  policyId: string;
}): X402StandardPaymentPayload {
  return {
    x402Version: 2,
    resource: {
      url: params.requirement.resource,
      description: params.requirement.description,
      mimeType: "application/json",
    },
    accepted: {
      scheme: "soroban-policy-vault",
      network: params.requirement.network,
      amount: params.requirement.amount,
      asset: params.requirement.asset,
      payTo: params.requirement.payTo,
      maxTimeoutSeconds: 300,
      extra: {
        vaultContract: params.requirement.vaultContract,
        nonce: params.requirement.nonce,
        expiresAt: params.requirement.expiresAt,
      },
    },
    payload: {
      txHash: params.txHash,
      nonce: params.requirement.nonce,
      policyId: params.policyId,
    },
  };
}

export type ParsedIncomingPayment =
  | { kind: "policy-vault"; proof: X402PolicyVaultProof }
  | { kind: "exact"; standardPayload: X402StandardPaymentPayload }
  | { kind: "invalid"; code: string; error: string };

/**
 * Parses either canonical x402 v2 PAYMENT-SIGNATURE or legacy X-PAYMENT header.
 */
export function parseIncomingPaymentHeader(headerValue: string): ParsedIncomingPayment {
  let raw: unknown;
  try {
    raw = decodeBase64Json<unknown>(headerValue);
  } catch {
    return {
      kind: "invalid",
      code: "MALFORMED_PAYMENT_HEADER",
      error: "Malformed payment header (expected base64-encoded JSON)",
    };
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      kind: "invalid",
      code: "INVALID_PAYMENT_PROOF",
      error: "Payment payload must be a JSON object",
    };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.x402Version !== 2) {
    return {
      kind: "invalid",
      code: "UNSUPPORTED_X402_VERSION",
      error: "Unsupported x402Version (expected 2)",
    };
  }

  // Canonical x402 v2 PaymentPayload shape: { x402Version: 2, accepted: {...}, payload: {...} }
  if (obj.accepted && typeof obj.accepted === "object" && !Array.isArray(obj.accepted)) {
    const accepted = obj.accepted as Partial<X402AcceptOption>;
    const payload = (obj.payload && typeof obj.payload === "object" && !Array.isArray(obj.payload)
      ? obj.payload
      : {}) as Record<string, unknown>;

    if (accepted.scheme === "exact") {
      return {
        kind: "exact",
        standardPayload: obj as unknown as X402StandardPaymentPayload,
      };
    }

    if (accepted.scheme !== "soroban-policy-vault") {
      return {
        kind: "invalid",
        code: "UNSUPPORTED_SCHEME",
        error: "Unsupported payment scheme (expected soroban-policy-vault or exact)",
      };
    }

    return {
      kind: "policy-vault",
      proof: {
        x402Version: 2,
        scheme: "soroban-policy-vault",
        network: String(accepted.network ?? ""),
        txHash: String(payload.txHash ?? ""),
        nonce: String(payload.nonce ?? ""),
        policyId: String(payload.policyId ?? ""),
      },
    };
  }

  // Legacy flat X-PAYMENT shape
  if (obj.scheme !== "soroban-policy-vault") {
    return {
      kind: "invalid",
      code: "UNSUPPORTED_SCHEME",
      error: "Unsupported payment scheme (expected soroban-policy-vault or exact)",
    };
  }

  return {
    kind: "policy-vault",
    proof: {
      x402Version: 2,
      scheme: "soroban-policy-vault",
      network: String(obj.network ?? ""),
      txHash: String(obj.txHash ?? ""),
      nonce: String(obj.nonce ?? ""),
      policyId: String(obj.policyId ?? ""),
    },
  };
}
