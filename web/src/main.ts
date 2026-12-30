import "./styles.css";
import {
  CONTRACT_ID,
  PolicyView,
  ReceiptView,
  SAMPLE_MERCHANTS,
  SettlementRecord,
  checkMerchantAllowed,
  connectFreighterWallet,
  explorerAccountUrl,
  explorerTxUrl,
  fetchPolicyAndBudget,
  fetchReceiptByNonce,
  fetchRecentSettlements,
  shortAddr,
  stroopsToXlm,
  submitOwnerPauseToggle,
  tokenLabel,
} from "./stellar";

interface AppState {
  policyId: number;
  loadingPolicy: boolean;
  policyError: string | null;
  policy: PolicyView | null;
  remainingDaily: bigint;
  settlements: SettlementRecord[];
  loadingSettlements: boolean;
  merchantInput: string;
  merchantResult: { address: string; allowed: boolean } | null;
  merchantError: string | null;
  checkingMerchant: boolean;
  nonceInput: string;
  receiptResult: ReceiptView | null | undefined; // undefined = not searched yet, null = not found
  receiptError: string | null;
  checkingReceipt: boolean;
  walletAddress: string | null;
  walletNotice: { kind: "info" | "error" | "success"; text: string } | null;
  submittingOwnerAction: boolean;
}

const state: AppState = {
  policyId: 1,
  loadingPolicy: true,
  policyError: null,
  policy: null,
  remainingDaily: 0n,
  settlements: [],
  loadingSettlements: true,
  merchantInput: SAMPLE_MERCHANTS[0].address,
  merchantResult: null,
  merchantError: null,
  checkingMerchant: false,
  nonceInput: "",
  receiptResult: undefined,
  receiptError: null,
  checkingReceipt: false,
  walletAddress: null,
  walletNotice: null,
  submittingOwnerAction: false,
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatUtcReset(): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const nextMidnight = (Math.floor(nowSec / 86_400) + 1) * 86_400;
  const diff = Math.max(0, nextMidnight - nowSec);
  const hrs = Math.floor(diff / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  return `Resets in ${hrs}h ${mins}m (UTC)`;
}

function formatTimestamp(unixSec: bigint): string {
  if (unixSec === 0n) return "No expiration";
  return new Date(Number(unixSec) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

async function loadPolicy(id: number): Promise<void> {
  state.policyId = id;
  state.loadingPolicy = true;
  state.policyError = null;
  state.merchantResult = null;
  state.merchantError = null;
  render();

  try {
    const { policy, remainingDaily } = await fetchPolicyAndBudget(BigInt(id));
    state.policy = policy;
    state.remainingDaily = remainingDaily;
  } catch (err) {
    state.policy = null;
    const msg = err instanceof Error ? err.message : String(err);
    state.policyError = msg.includes("#1")
      ? `Policy #${id} does not exist on Stellar Testnet yet. Try Policy #1 or #2.`
      : `Unable to read Policy #${id} from Stellar Testnet RPC: ${msg}`;
  } finally {
    state.loadingPolicy = false;
    render();
  }
}

async function loadSettlements(): Promise<void> {
  state.loadingSettlements = true;
  render();
  state.settlements = await fetchRecentSettlements();
  state.loadingSettlements = false;
  render();
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const p = state.policy;
  const dailyPct =
    p && p.daily_limit > 0n
      ? Math.min(
          100,
          Math.round(
            (Number(p.daily_limit - state.remainingDaily) /
              Number(p.daily_limit)) *
              100
          )
        )
      : 0;

  const isOwnerConnected =
    Boolean(state.walletAddress) && Boolean(p) && state.walletAddress === p?.owner;

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">OG</div>
          <div>
            <h1 class="brand-title">OrbitGuard</h1>
            <p class="brand-sub">On-chain AI agent spending-policy vault &amp; x402 payment rails</p>
          </div>
        </div>
        <div class="topbar-actions">
          <span class="chip chip-blue"><span class="dot"></span>Stellar Testnet · Protocol 30</span>
          <a class="chip chip-neutral mono" href="${explorerAccountUrl(CONTRACT_ID)}" target="_blank" rel="noreferrer">
            Contract: ${shortAddr(CONTRACT_ID)} ↗
          </a>
          ${
            state.walletAddress
              ? `<span class="chip chip-green mono">Wallet: ${shortAddr(state.walletAddress)}</span>`
              : `<button type="button" class="btn btn-secondary" id="connect-wallet-btn">Connect Freighter</button>`
          }
        </div>
      </header>

      ${
        state.walletNotice
          ? `<div class="alert alert-${state.walletNotice.kind}" role="status">${escapeHtml(state.walletNotice.text)}</div>`
          : `<div class="alert alert-info" role="status">
              <strong>Read-Only Demo Mode active.</strong> Inspect live Stellar Testnet policies, budgets, merchant allowlists, and x402 receipts with zero wallet required. Connect Freighter / Varial optionally for owner pause controls.
            </div>`
      }

      <section class="policy-bar" aria-label="Policy selector">
        <div class="policy-tabs" role="tablist" aria-label="Recent Testnet Policies">
          ${[1, 2, 3]
            .map(
              (id) => `
            <button
              type="button"
              role="tab"
              aria-selected="${state.policyId === id}"
              class="tab-btn ${state.policyId === id ? "active" : ""}"
              data-policy-id="${id}"
            >
              Policy #${id}
            </button>`
            )
            .join("")}
        </div>
        <form class="lookup-form" id="policy-lookup-form">
          <label for="policy-id-input" class="detail-key">Inspect ID</label>
          <input
            id="policy-id-input"
            class="input mono"
            type="number"
            min="1"
            step="1"
            value="${state.policyId}"
            aria-label="Policy ID number"
          />
          <button type="submit" class="btn btn-primary">Load</button>
        </form>
      </section>

      ${
        state.policyError
          ? `<div class="alert alert-error" role="alert">${escapeHtml(state.policyError)}</div>`
          : ""
      }

      <section class="kpi-grid" aria-label="Policy metrics">
        <article class="card">
          <p class="kpi-label">Vault Balance</p>
          ${
            state.loadingPolicy
              ? '<div class="skeleton"></div>'
              : `<p class="kpi-value mono">${p ? stroopsToXlm(p.balance) : "—"}</p>
                 <p class="kpi-sub">Locked in Soroban policy vault</p>`
          }
        </article>

        <article class="card">
          <p class="kpi-label">Per-Tx Cap</p>
          ${
            state.loadingPolicy
              ? '<div class="skeleton"></div>'
              : `<p class="kpi-value mono">${p ? stroopsToXlm(p.per_tx_limit) : "—"}</p>
                 <p class="kpi-sub">Hard single-call x402 limit</p>`
          }
        </article>

        <article class="card">
          <p class="kpi-label">Remaining Daily Budget</p>
          ${
            state.loadingPolicy
              ? '<div class="skeleton"></div>'
              : `<p class="kpi-value mono">${p ? stroopsToXlm(state.remainingDaily) : "—"}</p>
                 <div class="progress-track" aria-label="Daily budget usage">
                   <div class="progress-fill" style="width: ${dailyPct}%"></div>
                 </div>
                 <p class="kpi-sub">${p ? `of ${stroopsToXlm(p.daily_limit)} · ${formatUtcReset()}` : "—"}</p>`
          }
        </article>

        <article class="card">
          <p class="kpi-label">Status &amp; Settled Volume</p>
          ${
            state.loadingPolicy
              ? '<div class="skeleton"></div>'
              : p
                ? `<div style="margin-bottom: 6px;">
                     ${
                       p.paused
                         ? '<span class="chip chip-amber"><span class="dot"></span>Paused by Owner</span>'
                         : '<span class="chip chip-green"><span class="dot"></span>Active</span>'
                     }
                   </div>
                   <p class="kpi-sub mono">${p.tx_count.toString()} settled x402 tx · ${stroopsToXlm(p.total_spent)} total</p>`
                : '<p class="kpi-value">—</p>'
          }
        </article>
      </section>

      <div class="two-col">
        <section class="card" aria-label="Policy configuration and roles">
          <div class="section-head">
            <div>
              <h2 class="section-title">On-Chain Policy Guardrails</h2>
              <p class="section-desc">Live state read from Soroban contract storage</p>
            </div>
            ${
              p
                ? `<button
                    type="button"
                    class="btn btn-secondary"
                    id="toggle-pause-btn"
                    ${!isOwnerConnected || state.submittingOwnerAction ? "disabled" : ""}
                    title="${isOwnerConnected ? "Sign with Freighter as policy owner" : "Connect the policy owner Freighter wallet to toggle pause"}"
                  >
                    ${p.paused ? "Resume Policy" : "Emergency Pause"}
                  </button>`
                : ""
            }
          </div>

          ${
            state.loadingPolicy
              ? '<div class="skeleton" style="height: 120px;"></div>'
              : p
                ? `<div class="detail-list">
                    <div class="detail-row">
                      <span class="detail-key">Owner Address</span>
                      <span class="detail-val mono">
                        <a href="${explorerAccountUrl(p.owner)}" target="_blank" rel="noreferrer">${shortAddr(p.owner)} ↗</a>
                      </span>
                    </div>
                    <div class="detail-row">
                      <span class="detail-key">Delegated AI Agent</span>
                      <span class="detail-val mono">
                        <a href="${explorerAccountUrl(p.agent)}" target="_blank" rel="noreferrer">${shortAddr(p.agent)} ↗</a>
                      </span>
                    </div>
                    <div class="detail-row">
                      <span class="detail-key">SEP-41 Asset</span>
                      <span class="detail-val mono">
                        <a href="${explorerAccountUrl(p.token)}" target="_blank" rel="noreferrer">${tokenLabel(p.token)} ↗</a>
                      </span>
                    </div>
                    <div class="detail-row">
                      <span class="detail-key">Policy Expiration</span>
                      <span class="detail-val">${formatTimestamp(p.expires_at)}</span>
                    </div>
                    <div class="detail-row">
                      <span class="detail-key">Created At</span>
                      <span class="detail-val">${formatTimestamp(p.created_at)}</span>
                    </div>
                  </div>`
                : '<div class="empty-state">Select a valid Policy ID above to inspect its on-chain configuration.</div>'
          }
        </section>

        <section class="card" aria-label="Merchant allowlist inspector">
          <div class="section-head">
            <div>
              <h2 class="section-title">Merchant Allowlist Check</h2>
              <p class="section-desc">Verify on-chain whether Policy #${state.policyId} allows paying a Stellar address</p>
            </div>
          </div>

          <form id="merchant-check-form">
            <div class="field">
              <label for="merchant-addr-input">Merchant Stellar address (G... or C...)</label>
              <div class="form-row">
                <input
                  id="merchant-addr-input"
                  class="input mono"
                  type="text"
                  value="${escapeHtml(state.merchantInput)}"
                  placeholder="G..."
                  required
                />
                <button type="submit" class="btn btn-primary" ${state.checkingMerchant ? "disabled" : ""}>
                  ${state.checkingMerchant ? "Checking..." : "Check On-Chain"}
                </button>
              </div>
            </div>
          </form>

          <div class="quick-pills">
            ${SAMPLE_MERCHANTS.map(
              (m, idx) => `
              <button type="button" class="btn btn-subtle" data-sample-merchant="${idx}">
                ${escapeHtml(m.label)}
              </button>`
            ).join("")}
          </div>

          <div style="margin-top: 14px;">
            ${
              state.merchantError
                ? `<div class="alert alert-error" style="margin:0;">${escapeHtml(state.merchantError)}</div>`
                : state.merchantResult
                  ? state.merchantResult.allowed
                    ? `<span class="chip chip-green"><span class="dot"></span>Allowed on Policy #${state.policyId} (${shortAddr(state.merchantResult.address)})</span>`
                    : `<span class="chip chip-red"><span class="dot"></span>Blocked — MerchantNotAllowed on Policy #${state.policyId} (${shortAddr(state.merchantResult.address)})</span>`
                  : '<p class="kpi-sub">Run a live RPC check against <code>is_merchant_allowed</code>.</p>'
            }
          </div>
        </section>
      </div>

      <section class="card" style="margin-bottom: 20px;" aria-label="On-chain receipt verifier">
        <div class="section-head">
          <div>
            <h2 class="section-title">On-Chain x402 Receipt Verifier</h2>
            <p class="section-desc">Query <code>get_receipt(nonce)</code> directly on Stellar Testnet RPC</p>
          </div>
        </div>
        <form id="receipt-check-form">
          <div class="field" style="margin-bottom: 0;">
            <label for="nonce-input">32-byte payment nonce (64 hex characters)</label>
            <div class="form-row">
              <input
                id="nonce-input"
                class="input mono"
                type="text"
                value="${escapeHtml(state.nonceInput)}"
                placeholder="64-character hex nonce from X-PAYMENT header"
              />
              <button type="submit" class="btn btn-primary" ${state.checkingReceipt ? "disabled" : ""}>
                ${state.checkingReceipt ? "Verifying..." : "Verify Receipt"}
              </button>
            </div>
          </div>
        </form>
        <div style="margin-top: 12px;">
          ${
            state.receiptError
              ? `<div class="alert alert-error" style="margin:0;">${escapeHtml(state.receiptError)}</div>`
              : state.receiptResult === null
                ? '<span class="chip chip-amber">No on-chain PaymentReceipt found for this nonce</span>'
                : state.receiptResult
                  ? `<div class="alert alert-success" style="margin:0;">
                      <strong>Verified on-chain receipt:</strong> Policy #${state.receiptResult.policy_id.toString()} paid
                      <span class="mono">${stroopsToXlm(state.receiptResult.amount)}</span> to
                      <span class="mono">${shortAddr(state.receiptResult.merchant)}</span> at ${formatTimestamp(state.receiptResult.paid_at)}.
                    </div>`
                  : ""
          }
        </div>
      </section>

      <section class="card" aria-label="Recent pay_x402 settlements">
        <div class="section-head">
          <div>
            <h2 class="section-title">Recent Testnet x402 Settlements</h2>
            <p class="section-desc">Verified <code>pay_x402</code> transactions settled through OrbitGuard</p>
          </div>
          <button type="button" class="btn btn-subtle" id="refresh-settlements-btn">Refresh</button>
        </div>

        ${
          state.loadingSettlements
            ? '<div class="skeleton" style="height: 90px;"></div>'
            : state.settlements.length === 0
              ? '<div class="empty-state">No recent settlements found. Run <code>./demo.sh</code> to settle live Testnet x402 payments.</div>'
              : `<div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Policy</th>
                        <th>Amount</th>
                        <th>Merchant</th>
                        <th>Settled At</th>
                        <th>Source</th>
                        <th>Transaction</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${state.settlements
                        .map(
                          (s) => `
                        <tr>
                          <td class="mono">#${escapeHtml(s.policyId)}</td>
                          <td class="mono"><strong>${escapeHtml(s.amountXlm)}</strong></td>
                          <td class="mono"><a href="${explorerAccountUrl(s.merchant)}" target="_blank" rel="noreferrer">${shortAddr(s.merchant)} ↗</a></td>
                          <td>${new Date(s.timestamp).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</td>
                          <td><span class="chip ${s.source === "live-event" ? "chip-green" : "chip-blue"}">${s.source === "live-event" ? "Live RPC Event" : "Verified Testnet"}</span></td>
                          <td class="mono"><a href="${explorerTxUrl(s.txHash)}" target="_blank" rel="noreferrer">${shortAddr(s.txHash)} ↗</a></td>
                        </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>`
        }
      </section>

      <footer class="footer">
        <span>OrbitGuard · Built for Stellar Hacks: Full Orbit (Protocol 30) · Testnet Only</span>
        <span>
          <a href="https://github.com/laund71/orbitguard-stellar" target="_blank" rel="noreferrer">GitHub Repo ↗</a>
          &nbsp;·&nbsp;
          <a href="${explorerAccountUrl(CONTRACT_ID)}" target="_blank" rel="noreferrer">stellar.expert ↗</a>
        </span>
      </footer>
    </div>
  `;

  bindEvents();
}

function bindEvents(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-policy-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.policyId);
      if (Number.isInteger(id) && id > 0) void loadPolicy(id);
    });
  });

  document.getElementById("policy-lookup-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("policy-id-input") as HTMLInputElement | null;
    const id = Number(input?.value);
    if (Number.isInteger(id) && id > 0) void loadPolicy(id);
  });

  document.getElementById("merchant-check-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("merchant-addr-input") as HTMLInputElement | null;
    const addr = input?.value.trim() ?? "";
    if (!addr) return;
    state.merchantInput = addr;
    state.checkingMerchant = true;
    state.merchantError = null;
    render();
    try {
      const allowed = await checkMerchantAllowed(BigInt(state.policyId), addr);
      state.merchantResult = { address: addr, allowed };
    } catch (err) {
      state.merchantResult = null;
      state.merchantError = err instanceof Error ? err.message : String(err);
    } finally {
      state.checkingMerchant = false;
      render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sample-merchant]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sample = SAMPLE_MERCHANTS[Number(btn.dataset.sampleMerchant)];
      if (!sample) return;
      state.merchantInput = sample.address;
      if (state.policyId !== sample.policyId) {
        await loadPolicy(sample.policyId);
      }
      state.checkingMerchant = true;
      state.merchantError = null;
      render();
      try {
        const allowed = await checkMerchantAllowed(BigInt(state.policyId), sample.address);
        state.merchantResult = { address: sample.address, allowed };
      } catch (err) {
        state.merchantError = err instanceof Error ? err.message : String(err);
      } finally {
        state.checkingMerchant = false;
        render();
      }
    });
  });

  document.getElementById("receipt-check-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("nonce-input") as HTMLInputElement | null;
    const nonce = input?.value.trim() ?? "";
    state.nonceInput = nonce;
    state.checkingReceipt = true;
    state.receiptError = null;
    render();
    try {
      state.receiptResult = await fetchReceiptByNonce(nonce);
    } catch (err) {
      state.receiptResult = undefined;
      state.receiptError = err instanceof Error ? err.message : String(err);
    } finally {
      state.checkingReceipt = false;
      render();
    }
  });

  document.getElementById("connect-wallet-btn")?.addEventListener("click", async () => {
    try {
      const addr = await connectFreighterWallet();
      state.walletAddress = addr;
      state.walletNotice = {
        kind: "success",
        text: `Connected Freighter wallet ${shortAddr(addr)}. Owner actions unlock when viewing a policy owned by this address.`,
      };
    } catch (err) {
      state.walletNotice = {
        kind: "info",
        text: err instanceof Error ? err.message : String(err),
      };
    }
    render();
  });

  document.getElementById("toggle-pause-btn")?.addEventListener("click", async () => {
    if (!state.walletAddress || !state.policy) return;
    state.submittingOwnerAction = true;
    render();
    try {
      const nextPaused = !state.policy.paused;
      const hash = await submitOwnerPauseToggle(
        state.walletAddress,
        state.policy.id,
        nextPaused
      );
      state.walletNotice = {
        kind: "success",
        text: `Submitted set_paused(${nextPaused}) tx ${shortAddr(hash)}. Refreshing policy state...`,
      };
      await loadPolicy(state.policyId);
    } catch (err) {
      state.walletNotice = {
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  });

  document.getElementById("refresh-settlements-btn")?.addEventListener("click", () => {
    void loadSettlements();
  });
}

render();
void loadPolicy(1);
void loadSettlements();
