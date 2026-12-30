import {
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const CONTRACT_ID =
  "CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR";
export const RPC_URL = "https://soroban-testnet.stellar.org";
// Public funded Testnet account used ONLY as read-only simulation source (never signs or submits)
const READ_ONLY_SOURCE =
  "GDG2ROBISBAVT7RFRY7PKGMI3IAUGPKGRJ4P7KY5PXABUQVBUROEBLEG";
export const TESTNET_XLM_SAC =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const TESTNET_USDC_SAC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const RPC_TIMEOUT_MS = 12_000;

export interface PolicyView {
  id: bigint;
  owner: string;
  agent: string;
  token: string;
  balance: bigint;
  per_tx_limit: bigint;
  daily_limit: bigint;
  daily_spent: bigint;
  current_day: bigint;
  total_spent: bigint;
  tx_count: bigint;
  expires_at: bigint;
  paused: boolean;
  created_at: bigint;
}

export interface ReceiptView {
  policy_id: bigint;
  agent: string;
  merchant: string;
  token: string;
  amount: bigint;
  paid_at: bigint;
  nonceHex: string;
}

export interface SettlementRecord {
  policyId: string;
  amountXlm: string;
  merchant: string;
  txHash: string;
  timestamp: string;
  nonce?: string;
  source: "live-event" | "verified-testnet";
}

export const SAMPLE_RECEIPT = {
  policyId: 1,
  nonce: "01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f",
  label: "Policy #1 · 0.50 XLM Market Signal",
};

export const VERIFIED_SETTLEMENTS: SettlementRecord[] = [
  {
    policyId: "1",
    amountXlm: "0.80 XLM",
    merchant: "GCI6O44DXE46K2TGG4PBUMRWUQMKKKHXJXKAKSFEVAEZF4E32RSNO545",
    txHash: "3b18d796cf459bbd633af5fb07e5bb81bc9ba0f6df1152af380260d56636f91d",
    nonce: "585006be267dda27e85b448752369f0fbb232bda92e770b07d8a8576942ba9a9",
    timestamp: "2026-12-30T18:54:00Z",
    source: "verified-testnet",
  },
  {
    policyId: "1",
    amountXlm: "0.50 XLM",
    merchant: "GCI6O44DXE46K2TGG4PBUMRWUQMKKKHXJXKAKSFEVAEZF4E32RSNO545",
    txHash: "b7d7735ca87964ece06da9bf401eb5407568ada2e9924693733bed90b3258b60",
    nonce: "01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f",
    timestamp: "2026-12-30T18:53:45Z",
    source: "verified-testnet",
  },
];

export const SAMPLE_MERCHANTS = [
  {
    label: "Policy #1 Approved Merchant",
    policyId: 1,
    address: "GCI6O44DXE46K2TGG4PBUMRWUQMKKKHXJXKAKSFEVAEZF4E32RSNO545",
  },
  {
    label: "Unapproved Payee (Blocked)",
    policyId: 1,
    address: "GBXZ7XSCW7DTNSAEPALPFTIBRB6QO6ZVOTFGVIMZVIR33FMAOU6FOXI3",
  },
];

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);

function withTimeout<T>(promise: Promise<T>, ms = RPC_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("RPC_TIMEOUT")),
      ms
    );
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function friendlyRpcError(err: unknown, context: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("RPC_TIMEOUT") || raw.toLowerCase().includes("abort")) {
    return `${context} timed out after ${RPC_TIMEOUT_MS / 1000}s while contacting Stellar Testnet RPC. Please retry.`;
  }
  if (raw.includes("Error(Contract, #1)") || raw.includes("#1")) {
    return `${context}: policy not found on Stellar Testnet.`;
  }
  if (raw.includes("Error(Contract, #11)")) {
    return `${context}: vault's own contract address cannot be used as a merchant or destination.`;
  }
  if (raw.includes("Error(Contract, #12)")) {
    return `${context}: token is not on the vault's configured asset allowlist.`;
  }
  if (raw.includes("Failed to fetch") || raw.includes("NetworkError")) {
    return `${context}: unable to reach Stellar Testnet RPC. Check your network and retry.`;
  }
  // Never expose internal simulation source accounts or raw XDR dumps
  if (raw.includes(READ_ONLY_SOURCE) || raw.length > 180) {
    return `${context}: Stellar Testnet RPC returned an error. Please retry.`;
  }
  return `${context}: ${raw}`;
}

export function stroopsToXlm(stroops: bigint): string {
  const neg = stroops < 0n ? "-" : "";
  const abs = stroops < 0n ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, 2);
  return `${neg}${whole}.${frac} XLM`;
}

export function xlmToStroops(val: string): bigint {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error("Enter a valid non-negative XLM amount.");
  }
  return BigInt(Math.round(num * 10_000_000));
}

export function shortAddr(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

export function explorerAccountUrl(addr: string): string {
  const kind = addr.startsWith("C") ? "contract" : "account";
  return `https://stellar.expert/explorer/testnet/${kind}/${addr}`;
}

export function explorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function tokenLabel(tokenAddr: string): string {
  if (tokenAddr === TESTNET_XLM_SAC) return "Native XLM (SEP-41 SAC)";
  if (tokenAddr === TESTNET_USDC_SAC) return "Testnet USDC (SEP-41)";
  return shortAddr(tokenAddr);
}

function hexToUint8Array(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error("Nonce must be a 64-character hexadecimal string (32 bytes).");
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function simulateRead<T>(operation: xdr.Operation): Promise<T> {
  const account = await withTimeout(server.getAccount(READ_ONLY_SOURCE));
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(30)
    .build();

  const sim = await withTimeout(server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  if (!sim.result?.retval) {
    return null as T;
  }
  return scValToNative(sim.result.retval) as T;
}

export async function fetchPolicyAndBudget(policyId: bigint): Promise<{
  policy: PolicyView;
  remainingDaily: bigint;
}> {
  const [policy, remainingDaily] = await Promise.all([
    simulateRead<PolicyView>(
      contract.call("get_policy", nativeToScVal(policyId, { type: "u64" }))
    ),
    simulateRead<bigint>(
      contract.call(
        "remaining_daily_budget",
        nativeToScVal(policyId, { type: "u64" })
      )
    ),
  ]);
  return { policy, remainingDaily };
}

export async function checkMerchantAllowed(
  policyId: bigint,
  merchantAddr: string
): Promise<boolean> {
  const op = contract.call(
    "is_merchant_allowed",
    nativeToScVal(policyId, { type: "u64" }),
    new Address(merchantAddr.trim()).toScVal()
  );
  return simulateRead<boolean>(op);
}

export async function fetchReceiptByNonce(
  policyId: bigint,
  nonceHex: string
): Promise<ReceiptView | null> {
  const bytes = hexToUint8Array(nonceHex.trim());
  const op = contract.call(
    "get_receipt",
    nativeToScVal(policyId, { type: "u64" }),
    nativeToScVal(bytes, { type: "bytes" })
  );
  const raw = await simulateRead<{
    policy_id: bigint;
    agent: string;
    merchant: string;
    token: string;
    amount: bigint;
    paid_at: bigint;
    nonce: Uint8Array;
  } | null>(op);
  if (!raw) return null;
  return {
    ...raw,
    nonceHex: bytesToHex(raw.nonce),
  };
}

export async function fetchRecentSettlements(): Promise<SettlementRecord[]> {
  try {
    const latest = await withTimeout(server.getLatestLedger());
    const startLedger = Math.max(1, latest.sequence - 10_000);
    const ev = await withTimeout(
      server.getEvents({
        startLedger,
        filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
        limit: 25,
      })
    );
    const liveRecords: SettlementRecord[] = [];
    for (const item of ev.events) {
      const topics = item.topic.map((t) => {
        try {
          return scValToNative(t);
        } catch {
          return null;
        }
      });
      if (topics[0] === "x402_payment_event") {
        const val = scValToNative(item.value) as Record<string, unknown> | null;
        if (val && typeof val === "object" && "amount" in val) {
          const nonceBytes = val.nonce instanceof Uint8Array ? bytesToHex(val.nonce) : undefined;
          liveRecords.push({
            policyId: String(topics[1] ?? "?"),
            merchant: String(topics[2] ?? ""),
            amountXlm: stroopsToXlm(BigInt(val.amount as bigint | number | string)),
            txHash: item.txHash,
            nonce: nonceBytes,
            timestamp: item.ledgerClosedAt,
            source: "live-event",
          });
        }
      }
    }
    const seen = new Set(liveRecords.map((r) => r.txHash));
    const merged = [
      ...liveRecords,
      ...VERIFIED_SETTLEMENTS.filter((v) => !seen.has(v.txHash)),
    ];
    return merged.slice(0, 12);
  } catch {
    return VERIFIED_SETTLEMENTS;
  }
}

// Freighter / Varial browser wallet integration for Owner Actions
interface FreighterApi {
  isConnected?: () => Promise<boolean | { isConnected: boolean }>;
  requestAccess?: () => Promise<string | { address: string; error?: string }>;
  signTransaction?: (
    xdrStr: string,
    opts?: { networkPassphrase?: string; address?: string }
  ) => Promise<string | { signedTxXdr: string; error?: string }>;
}

export function detectFreighter(): FreighterApi | null {
  const w = window as unknown as { freighterApi?: FreighterApi };
  return w.freighterApi ?? null;
}

export async function connectFreighterWallet(): Promise<string> {
  const api = detectFreighter();
  if (!api || !api.requestAccess) {
    throw new Error(
      "Freighter / Varial browser extension not detected. Read-Only Demo Mode remains fully available."
    );
  }
  const res = await api.requestAccess();
  if (typeof res === "string") return res;
  if (res.error) throw new Error(res.error);
  return res.address;
}

async function submitFreighterOp(
  ownerAddress: string,
  op: xdr.Operation
): Promise<string> {
  const api = detectFreighter();
  if (!api || !api.signTransaction) {
    throw new Error("Connect a Freighter wallet first to sign owner transactions.");
  }
  const account = await withTimeout(server.getAccount(ownerAddress));
  const tx = new TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();

  const sim = await withTimeout(server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  const signed = await api.signTransaction(prepared.toXDR(), {
    networkPassphrase: Networks.TESTNET,
    address: ownerAddress,
  });
  const signedXdr =
    typeof signed === "string"
      ? signed
      : signed.error
        ? (() => {
            throw new Error(signed.error);
          })()
        : signed.signedTxXdr;

  const parsed = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
  const sent = await withTimeout(server.sendTransaction(parsed));
  if (sent.status === "ERROR") {
    throw new Error("Transaction rejected by Stellar Testnet RPC.");
  }
  return sent.hash;
}

export async function submitOwnerPauseToggle(
  ownerAddress: string,
  policyId: bigint,
  paused: boolean
): Promise<string> {
  return submitFreighterOp(
    ownerAddress,
    contract.call(
      "set_paused",
      nativeToScVal(policyId, { type: "u64" }),
      nativeToScVal(paused, { type: "bool" })
    )
  );
}

export async function submitOwnerCreatePolicy(params: {
  ownerAddress: string;
  agentAddress: string;
  perTxStroops: bigint;
  dailyStroops: bigint;
  depositStroops: bigint;
  merchantAddress?: string;
}): Promise<string> {
  const merchants = params.merchantAddress?.trim()
    ? [new Address(params.merchantAddress.trim()).toScVal()]
    : [];
  return submitFreighterOp(
    params.ownerAddress,
    contract.call(
      "create_policy",
      new Address(params.ownerAddress).toScVal(),
      new Address(params.agentAddress.trim()).toScVal(),
      new Address(TESTNET_XLM_SAC).toScVal(),
      nativeToScVal(params.perTxStroops, { type: "i128" }),
      nativeToScVal(params.dailyStroops, { type: "i128" }),
      nativeToScVal(params.depositStroops, { type: "i128" }),
      nativeToScVal(0n, { type: "u64" }),
      xdr.ScVal.scvVec(merchants)
    )
  );
}

export async function submitOwnerDeposit(
  ownerAddress: string,
  policyId: bigint,
  amountStroops: bigint
): Promise<string> {
  return submitFreighterOp(
    ownerAddress,
    contract.call(
      "deposit",
      nativeToScVal(policyId, { type: "u64" }),
      nativeToScVal(amountStroops, { type: "i128" })
    )
  );
}

export async function submitOwnerUpdateLimits(
  ownerAddress: string,
  policyId: bigint,
  perTxStroops: bigint,
  dailyStroops: bigint
): Promise<string> {
  return submitFreighterOp(
    ownerAddress,
    contract.call(
      "update_limits",
      nativeToScVal(policyId, { type: "u64" }),
      nativeToScVal(perTxStroops, { type: "i128" }),
      nativeToScVal(dailyStroops, { type: "i128" }),
      nativeToScVal(0n, { type: "u64" })
    )
  );
}

export async function submitOwnerSetMerchant(
  ownerAddress: string,
  policyId: bigint,
  merchantAddress: string,
  allowed: boolean
): Promise<string> {
  return submitFreighterOp(
    ownerAddress,
    contract.call(
      "set_merchant",
      nativeToScVal(policyId, { type: "u64" }),
      new Address(merchantAddress.trim()).toScVal(),
      nativeToScVal(allowed, { type: "bool" })
    )
  );
}

export async function submitOwnerRotateAgent(
  ownerAddress: string,
  policyId: bigint,
  newAgentAddress: string
): Promise<string> {
  return submitFreighterOp(
    ownerAddress,
    contract.call(
      "rotate_agent",
      nativeToScVal(policyId, { type: "u64" }),
      new Address(newAgentAddress.trim()).toScVal()
    )
  );
}
