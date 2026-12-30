import {
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const DEFAULT_RPC_URL =
  process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const DEFAULT_NETWORK_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE ?? Networks.TESTNET;
export const DEFAULT_CONTRACT_ID =
  process.env.ORBITGUARD_CONTRACT_ID ??
  "CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR";
export const TESTNET_XLM_SAC_ID =
  process.env.STELLAR_TOKEN_CONTRACT_ID ??
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const TESTNET_USDC_SAC_ID =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export const VAULT_ERROR_CODES: Record<number, string> = {
  1: "PolicyNotFound",
  2: "InvalidAmount",
  3: "InvalidLimits",
  4: "PolicyPaused",
  5: "PolicyExpired",
  6: "MerchantNotAllowed",
  7: "ExceedsPerTxLimit",
  8: "ExceedsDailyLimit",
  9: "InsufficientVaultBalance",
  10: "NonceAlreadyUsed",
  11: "InvalidAddress",
  12: "TokenNotAllowed",
  13: "AlreadyInitialized",
  14: "NotAdmin",
};

export class VaultContractError extends Error {
  public readonly code: number | null;
  public readonly errorName: string;

  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = "VaultContractError";
    this.code = code;
    this.errorName =
      code !== null && VAULT_ERROR_CODES[code]
        ? VAULT_ERROR_CODES[code]
        : "UnknownVaultError";
  }
}

export function parseVaultError(rawError: string): VaultContractError {
  const match = rawError.match(/Error\(Contract,\s*#(\d+)\)/);
  if (match) {
    const code = Number(match[1]);
    const name = VAULT_ERROR_CODES[code] ?? `ContractError#${code}`;
    return new VaultContractError(`Soroban contract rejected: ${name} (#${code})`, code);
  }
  return new VaultContractError(rawError, null);
}

export interface PolicyState {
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

export interface PaymentReceiptState {
  policy_id: bigint;
  agent: string;
  merchant: string;
  token: string;
  amount: bigint;
  paid_at: bigint;
  nonce: Uint8Array;
}

export interface TxResult<T> {
  txHash: string;
  explorerUrl: string;
  result: T;
}

export function explorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function explorerContractUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function hexToBytes32(hex: string): Buffer {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length !== 64 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error(`Expected 32-byte hex nonce (64 hex chars), got length ${clean.length}`);
  }
  return Buffer.from(clean.toLowerCase(), "hex");
}

async function withRetry<T>(
  label: string,
  fn: () => Promise<T>,
  attempts = 3,
  baseDelayMs = 700
): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof VaultContractError && err.code !== null) {
        throw err;
      }
      lastErr = err;
      if (i < attempts) {
        await new Promise((r) => setTimeout(r, baseDelayMs * i));
      }
    }
  }
  throw new Error(`${label} failed after ${attempts} attempts: ${String(lastErr)}`);
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  await withRetry(`Friendbot(${publicKey.slice(0, 8)})`, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(
        `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`,
        { signal: controller.signal }
      );
      if (res.ok) return;
      const body = await res.text();
      if (body.includes("createAccountAlreadyExist")) return;
      throw new Error(`Friendbot HTTP ${res.status}: ${body.slice(0, 200)}`);
    } finally {
      clearTimeout(timer);
    }
  });
}

export class OrbitGuardVaultClient {
  public readonly server: rpc.Server;
  public readonly contract: Contract;
  public readonly contractId: string;
  public readonly networkPassphrase: string;

  constructor(options?: {
    rpcUrl?: string;
    contractId?: string;
    networkPassphrase?: string;
  }) {
    this.contractId = options?.contractId ?? DEFAULT_CONTRACT_ID;
    this.networkPassphrase =
      options?.networkPassphrase ?? DEFAULT_NETWORK_PASSPHRASE;
    this.server = new rpc.Server(options?.rpcUrl ?? DEFAULT_RPC_URL);
    this.contract = new Contract(this.contractId);
  }

  private async simulateRead<T>(
    sourcePublicKey: string,
    operation: xdr.Operation
  ): Promise<T> {
    const account = await withRetry("getAccount", () =>
      this.server.getAccount(sourcePublicKey)
    );
    const tx = new TransactionBuilder(account, {
      fee: "100000",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw parseVaultError(sim.error);
    }
    if (!sim.result?.retval) {
      return null as T;
    }
    return scValToNative(sim.result.retval) as T;
  }

  private async sendAndPoll(
    prepared: ReturnType<TransactionBuilder["build"]>
  ): Promise<{ txHash: string; returnValue?: xdr.ScVal }> {
    let sendRes: rpc.Api.SendTransactionResponse | null = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      sendRes = await this.server.sendTransaction(prepared);
      if (sendRes.status === "TRY_AGAIN_LATER") {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      break;
    }
    if (!sendRes || sendRes.status === "TRY_AGAIN_LATER") {
      throw new Error("Stellar RPC returned TRY_AGAIN_LATER after retries");
    }
    if (sendRes.status === "ERROR") {
      throw parseVaultError(
        `sendTransaction failed: ${JSON.stringify(sendRes.errorResult ?? sendRes)}`
      );
    }

    const txHash = sendRes.hash;
    for (let attempt = 0; attempt < 40; attempt++) {
      const statusRes = await this.server.getTransaction(txHash);
      if (statusRes.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { txHash, returnValue: statusRes.returnValue };
      }
      if (statusRes.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw parseVaultError(`Transaction ${txHash} failed on-chain`);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    throw new Error(`Timed out waiting for Stellar transaction ${txHash}`);
  }

  private async restoreArchivedEntries(
    signer: Keypair,
    restorePreamble: rpc.Api.SimulateTransactionRestoreResponse["restorePreamble"]
  ): Promise<void> {
    const account = await withRetry("getAccount(restore)", () =>
      this.server.getAccount(signer.publicKey())
    );
    const restoreTx = new TransactionBuilder(account, {
      fee: restorePreamble.minResourceFee,
      networkPassphrase: this.networkPassphrase,
    })
      .setSorobanData(restorePreamble.transactionData.build())
      .addOperation(Operation.restoreFootprint({}))
      .setTimeout(60)
      .build();
    restoreTx.sign(signer);
    await this.sendAndPoll(restoreTx);
  }

  private async submitWrite<T>(
    signer: Keypair,
    operation: xdr.Operation
  ): Promise<TxResult<T>> {
    const buildAndSimulate = async () => {
      const account = await withRetry("getAccount", () =>
        this.server.getAccount(signer.publicKey())
      );
      const tx = new TransactionBuilder(account, {
        fee: "1000000",
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(operation)
        .setTimeout(60)
        .build();
      const sim = await this.server.simulateTransaction(tx);
      return { tx, sim };
    };

    let { tx, sim } = await buildAndSimulate();
    if (rpc.Api.isSimulationError(sim)) {
      throw parseVaultError(sim.error);
    }

    // Automatically restore archived Soroban state if required by simulation
    if (rpc.Api.isSimulationRestore(sim)) {
      await this.restoreArchivedEntries(signer, sim.restorePreamble);
      ({ tx, sim } = await buildAndSimulate());
      if (rpc.Api.isSimulationError(sim)) {
        throw parseVaultError(sim.error);
      }
    }

    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);

    const { txHash, returnValue } = await this.sendAndPoll(prepared);
    const retval = returnValue
      ? (scValToNative(returnValue) as T)
      : (undefined as T);
    return {
      txHash,
      explorerUrl: explorerTxUrl(txHash),
      result: retval,
    };
  }

  /**
   * Confirms that txHash succeeded on Stellar RPC AND, when expectedPolicyId and
   * expectedNonceHex are supplied, binds the transaction to an X402PaymentEvent
   * emitted by THIS vault contract for that exact (policy_id, nonce).
   */
  async confirmTransaction(
    txHash: string,
    expectedPolicyId?: bigint,
    expectedNonceHex?: string
  ): Promise<boolean> {
    if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
      return false;
    }
    const statusRes = await this.server.getTransaction(txHash.toLowerCase());
    if (statusRes.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      return false;
    }
    if (expectedPolicyId === undefined && expectedNonceHex === undefined) {
      return true;
    }
    const groups = statusRes.events?.contractEventsXdr ?? [];
    const wantNonce = expectedNonceHex?.toLowerCase();
    for (const group of groups) {
      for (const ev of group) {
        const cidBuf = ev.contractId;
        if (!cidBuf) continue;
        const cid = Address.fromScAddress(
          xdr.ScAddress.scAddressTypeContract(cidBuf)
        ).toString();
        if (cid !== this.contractId) continue;

        const body = ev.body.v0;
        const topics = body.topics.map((t: xdr.ScVal) => {
          try {
            return scValToNative(t);
          } catch {
            return null;
          }
        });
        if (topics[0] !== "x402_payment_event") continue;
        if (
          expectedPolicyId !== undefined &&
          BigInt(topics[1] as bigint | number | string) !== expectedPolicyId
        ) {
          continue;
        }
        if (wantNonce !== undefined) {
          const val = scValToNative(body.data) as Record<string, unknown> | null;
          const nonceVal = val?.nonce;
          if (!(nonceVal instanceof Uint8Array)) continue;
          const gotNonce = Buffer.from(nonceVal).toString("hex").toLowerCase();
          if (gotNonce !== wantNonce) continue;
        }
        return true;
      }
    }
    return false;
  }

  async createPolicy(params: {
    owner: Keypair;
    agentPublicKey: string;
    tokenContractId: string;
    perTxLimitStroops: bigint;
    dailyLimitStroops: bigint;
    initialDepositStroops: bigint;
    expiresAtUnix?: bigint;
    initialMerchants: string[];
  }): Promise<TxResult<bigint>> {
    const merchantsScVal = xdr.ScVal.scvVec(
      params.initialMerchants.map((m) => new Address(m).toScVal())
    );
    const op = this.contract.call(
      "create_policy",
      new Address(params.owner.publicKey()).toScVal(),
      new Address(params.agentPublicKey).toScVal(),
      new Address(params.tokenContractId).toScVal(),
      nativeToScVal(params.perTxLimitStroops, { type: "i128" }),
      nativeToScVal(params.dailyLimitStroops, { type: "i128" }),
      nativeToScVal(params.initialDepositStroops, { type: "i128" }),
      nativeToScVal(params.expiresAtUnix ?? 0n, { type: "u64" }),
      merchantsScVal
    );
    return this.submitWrite<bigint>(params.owner, op);
  }

  async deposit(params: {
    owner: Keypair;
    policyId: bigint;
    amountStroops: bigint;
  }): Promise<TxResult<bigint>> {
    const op = this.contract.call(
      "deposit",
      nativeToScVal(params.policyId, { type: "u64" }),
      nativeToScVal(params.amountStroops, { type: "i128" })
    );
    return this.submitWrite<bigint>(params.owner, op);
  }

  async withdraw(params: {
    owner: Keypair;
    policyId: bigint;
    amountStroops: bigint;
    toPublicKey: string;
  }): Promise<TxResult<bigint>> {
    const op = this.contract.call(
      "withdraw",
      nativeToScVal(params.policyId, { type: "u64" }),
      nativeToScVal(params.amountStroops, { type: "i128" }),
      new Address(params.toPublicKey).toScVal()
    );
    return this.submitWrite<bigint>(params.owner, op);
  }

  async setMerchant(params: {
    owner: Keypair;
    policyId: bigint;
    merchantPublicKey: string;
    allowed: boolean;
  }): Promise<TxResult<void>> {
    const op = this.contract.call(
      "set_merchant",
      nativeToScVal(params.policyId, { type: "u64" }),
      new Address(params.merchantPublicKey).toScVal(),
      nativeToScVal(params.allowed, { type: "bool" })
    );
    return this.submitWrite<void>(params.owner, op);
  }

  async updateLimits(params: {
    owner: Keypair;
    policyId: bigint;
    perTxLimitStroops: bigint;
    dailyLimitStroops: bigint;
    expiresAtUnix?: bigint;
  }): Promise<TxResult<void>> {
    const op = this.contract.call(
      "update_limits",
      nativeToScVal(params.policyId, { type: "u64" }),
      nativeToScVal(params.perTxLimitStroops, { type: "i128" }),
      nativeToScVal(params.dailyLimitStroops, { type: "i128" }),
      nativeToScVal(params.expiresAtUnix ?? 0n, { type: "u64" })
    );
    return this.submitWrite<void>(params.owner, op);
  }

  async rotateAgent(params: {
    owner: Keypair;
    policyId: bigint;
    newAgentPublicKey: string;
  }): Promise<TxResult<void>> {
    const op = this.contract.call(
      "rotate_agent",
      nativeToScVal(params.policyId, { type: "u64" }),
      new Address(params.newAgentPublicKey).toScVal()
    );
    return this.submitWrite<void>(params.owner, op);
  }

  async setPaused(params: {
    owner: Keypair;
    policyId: bigint;
    paused: boolean;
  }): Promise<TxResult<void>> {
    const op = this.contract.call(
      "set_paused",
      nativeToScVal(params.policyId, { type: "u64" }),
      nativeToScVal(params.paused, { type: "bool" })
    );
    return this.submitWrite<void>(params.owner, op);
  }

  async payX402(params: {
    agent: Keypair;
    policyId: bigint;
    merchantPublicKey: string;
    amountStroops: bigint;
    nonceHex: string;
  }): Promise<TxResult<PaymentReceiptState>> {
    const op = this.contract.call(
      "pay_x402",
      nativeToScVal(params.policyId, { type: "u64" }),
      new Address(params.merchantPublicKey).toScVal(),
      nativeToScVal(params.amountStroops, { type: "i128" }),
      xdr.ScVal.scvBytes(hexToBytes32(params.nonceHex))
    );
    return this.submitWrite<PaymentReceiptState>(params.agent, op);
  }

  async getPolicy(sourcePublicKey: string, policyId: bigint): Promise<PolicyState> {
    const op = this.contract.call(
      "get_policy",
      nativeToScVal(policyId, { type: "u64" })
    );
    return this.simulateRead<PolicyState>(sourcePublicKey, op);
  }

  async isMerchantAllowed(
    sourcePublicKey: string,
    policyId: bigint,
    merchantPublicKey: string
  ): Promise<boolean> {
    const op = this.contract.call(
      "is_merchant_allowed",
      nativeToScVal(policyId, { type: "u64" }),
      new Address(merchantPublicKey).toScVal()
    );
    return this.simulateRead<boolean>(sourcePublicKey, op);
  }

  async getReceipt(
    sourcePublicKey: string,
    policyId: bigint,
    nonceHex: string
  ): Promise<PaymentReceiptState | null> {
    const op = this.contract.call(
      "get_receipt",
      nativeToScVal(policyId, { type: "u64" }),
      xdr.ScVal.scvBytes(hexToBytes32(nonceHex))
    );
    return this.simulateRead<PaymentReceiptState | null>(sourcePublicKey, op);
  }

  async remainingDailyBudget(
    sourcePublicKey: string,
    policyId: bigint
  ): Promise<bigint> {
    const op = this.contract.call(
      "remaining_daily_budget",
      nativeToScVal(policyId, { type: "u64" })
    );
    return this.simulateRead<bigint>(sourcePublicKey, op);
  }
}
