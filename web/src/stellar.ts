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
  "CBR7I3EB6M3TB5W352TRKEKAN56X4UGKDZDG3HZMQKCIB42R2S6THRYA";
export const RPC_URL = "https://soroban-testnet.stellar.org";
// Public funded Testnet account used ONLY as read-only simulation source (never signs or submits)
export const READ_ONLY_SOURCE =
  "GDG2ROBISBAVT7RFRY7PKGMI3IAUGPKGRJ4P7KY5PXABUQVBUROEBLEG";
export const TESTNET_XLM_SAC =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const TESTNET_USDC_SAC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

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
  source: "live-event" | "verified-testnet";
}

// Verified live Testnet transactions from OrbitGuard deployments & clean-clone runs
export const VERIFIED_SETTLEMENTS: SettlementRecord[] = [
  {
    policyId: "2",
    amountXlm: "0.50 XLM",
    merchant: "GA4R6RZLS2SLVDUMZMA65YPQQJIYLVYVHFUHB6IVQRGXSAA2LG6PRCEE",
    txHash: "f418fc0abafd84f6620632274694fdb419147e1a7fb906e2bb5986d528151817",
    timestamp: "2026-12-30T17:48:24Z",
    source: "verified-testnet",
  },
  {
    policyId: "1",
    amountXlm: "0.50 XLM",
    merchant: "GDGKMWUS4U3X3SDH4AVB6NDK6NECMXVL44JUKEYR4VLCU4EHUBV2RWQZ",
    txHash: "6b5d7de5c183b377a442e9726ca87349bd564e7ccab08310d97ed477f67c113c",
    timestamp: "2026-12-30T17:44:52Z",
    source: "verified-testnet",
  },
];

export const SAMPLE_MERCHANTS = [
  {
    label: "Policy #1 Approved Merchant",
    policyId: 1,
    address: "GDGKMWUS4U3X3SDH4AVB6NDK6NECMXVL44JUKEYR4VLCU4EHUBV2RWQZ",
  },
  {
    label: "Policy #1 Untrusted Payee",
    policyId: 1,
    address: "GBXZ7XSCW7DTNSAEPALPFTIBRB6QO6ZVOTFGVIMZVIR33FMAOU6FOXI3",
  },
  {
    label: "Policy #2 Approved Merchant",
    policyId: 2,
    address: "GA4R6RZLS2SLVDUMZMA65YPQQJIYLVYVHFUHB6IVQRGXSAA2LG6PRCEE",
  },
];

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);

export function stroopsToXlm(stroops: bigint): string {
  const neg = stroops < 0n ? "-" : "";
  const abs = stroops < 0n ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, 2);
  return `${neg}${whole}.${frac} XLM`;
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
  const account = await server.getAccount(READ_ONLY_SOURCE);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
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
  nonceHex: string
): Promise<ReceiptView | null> {
  const bytes = hexToUint8Array(nonceHex.trim());
  const op = contract.call(
    "get_receipt",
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
    const latest = await server.getLatestLedger();
    const startLedger = Math.max(1, latest.sequence - 10_000);
    const ev = await server.getEvents({
      startLedger,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 25,
    });
    const liveRecords: SettlementRecord[] = [];
    for (const item of ev.events) {
      const topics = item.topic.map((t) => {
        try {
          return scValToNative(t);
        } catch {
          return null;
        }
      });
      if (topics[0] === "x402_payment_event" || topics.length >= 3) {
        const val = scValToNative(item.value) as Record<string, unknown> | null;
        if (val && typeof val === "object" && "amount" in val) {
          liveRecords.push({
            policyId: String(topics[1] ?? "?"),
            merchant: String(topics[2] ?? ""),
            amountXlm: stroopsToXlm(BigInt(val.amount as bigint | number | string)),
            txHash: item.txHash,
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

// Optional Freighter / Varial browser wallet integration for Owner Actions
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

export async function submitOwnerPauseToggle(
  ownerAddress: string,
  policyId: bigint,
  paused: boolean
): Promise<string> {
  const api = detectFreighter();
  if (!api || !api.signTransaction) {
    throw new Error("Freighter wallet is required to sign owner actions.");
  }
  const account = await server.getAccount(ownerAddress);
  const op = contract.call(
    "set_paused",
    nativeToScVal(policyId, { type: "u64" }),
    nativeToScVal(paused, { type: "bool" })
  );
  const tx = new TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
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
  const sent = await server.sendTransaction(parsed);
  if (sent.status === "ERROR") {
    throw new Error("Transaction rejected by Stellar Testnet RPC.");
  }
  return sent.hash;
}
