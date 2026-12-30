import "./styles.css";
import {
  CONTRACT_ID,
  PolicyView,
  ReceiptView,
  SAMPLE_MERCHANTS,
  SAMPLE_RECEIPT,
  SettlementRecord,
  checkMerchantAllowed,
  connectFreighterWallet,
  explorerAccountUrl,
  explorerTxUrl,
  fetchPolicyAndBudget,
  fetchReceiptByNonce,
  fetchRecentSettlements,
  friendlyRpcError,
  shortAddr,
  stroopsToXlm,
  submitOwnerCreatePolicy,
  submitOwnerDeposit,
  submitOwnerPauseToggle,
  submitOwnerRotateAgent,
  submitOwnerSetMerchant,
  submitOwnerUpdateLimits,
  tokenLabel,
  xlmToStroops,
} from "./stellar";

type StudioTab = "create" | "deposit" | "limits" | "merchant" | "rotate";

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
  copiedKey: string | null;
  receiptPolicyId: number;
  nonceInput: string;
  receiptResult: ReceiptView | null | undefined;
  receiptError: string | null;
  checkingReceipt: boolean;
  walletAddress: string | null;
  walletNotice: { kind: "info" | "error" | "success"; text: string } | null;
  submittingOwnerAction: boolean;
  studioTab: StudioTab;
  createAgent: string;
  createPerTx: string;
  createDaily: string;
  createDeposit: string;
  createMerchant: string;
  depositAmount: string;
  updatePerTx: string;
  updateDaily: string;
  ownerMerchantAddr: string;
  rotateAgentAddr: string;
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
  copiedKey: null,
  receiptPolicyId: SAMPLE_RECEIPT.policyId,
  nonceInput: "",
  receiptResult: undefined,
  receiptError: null,
  checkingReceipt: false,
  walletAddress: null,
  walletNotice: null,
  submittingOwnerAction: false,
  studioTab: "create",
  createAgent: "",
  createPerTx: "2.0",
  createDaily: "5.0",
  createDeposit: "10.0",
  createMerchant: "",
  depositAmount: "5.0",
  updatePerTx: "2.0",
  updateDaily: "5.0",
  ownerMerchantAddr: "",
  rotateAgentAddr: "",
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
  return `Resets at UTC midnight (in ${hrs}h ${mins}m)`;
}

function formatTimestamp(unixSec: bigint): string {
  if (unixSec === 0n) return "No expiration";
  return new Date(Number(unixSec) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function isClosedDemoPolicy(p: PolicyView): boolean {
  return p.paused && p.balance === 0n && p.tx_count > 0n;
}

async function copyText(key: string, value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    state.copiedKey = key;
    render();
    setTimeout(() => {
      if (state.copiedKey === key) {
        state.copiedKey = null;
        render();
      }
    }, 1800);
  } catch {
    state.walletNotice = { kind: "info", text: `Address: ${value}` };
    render();
  }
}

async function loadPolicy(id: number): Promise<void> {
  const switching = state.policyId !== id;
  state.policyId = id;
  state.loadingPolicy = true;
  state.policyError = null;
  state.merchantResult = null;
  state.merchantError = null;
  if (switching) {
    const sample = SAMPLE_MERCHANTS.find((m) => m.policyId === id);
    state.merchantInput = sample ? sample.address : "";
  }
  render();

  try {
    const { policy, remainingDaily } = await fetchPolicyAndBudget(BigInt(id));
    state.policy = policy;
    state.remainingDaily = remainingDaily;
    state.updatePerTx = (Number(policy.per_tx_limit) / 10_000_000).toFixed(2);
    state.updateDaily = (Number(policy.daily_limit) / 10_000_000).toFixed(2);
    const autoMerchant = state.merchantInput.trim();
    if (autoMerchant) {
      checkMerchantAllowed(BigInt(id), autoMerchant)
        .then((allowed) => {
          if (state.policyId === id && state.merchantInput.trim() === autoMerchant) {
            state.merchantResult = { address: autoMerchant, allowed };
            render();
          }
        })
        .catch(() => {});
    }
  } catch (err) {
    state.policy = null;
    state.policyError = friendlyRpcError(err, `Policy #${id}`);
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

async function runReceiptLookup(policyId: number, nonce: string): Promise<void> {
  state.receiptPolicyId = policyId;
  state.nonceInput = nonce;
  state.checkingReceipt = true;
  state.receiptError = null;
  state.receiptResult = undefined;
  render();
  try {
    state.receiptResult = await fetchReceiptByNonce(BigInt(policyId), nonce);
  } catch (err) {
    state.receiptError = friendlyRpcError(err, "Receipt lookup");
  } finally {
    state.checkingReceipt = false;
    render();
  }
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  // Capture focus before DOM replacement so keyboard users never lose focus on re-render
  const active = document.activeElement as HTMLElement | null;
  const activeId = active?.id || null;
  const selStart =
    active instanceof HTMLInputElement ? active.selectionStart : null;
  const selEnd =
    active instanceof HTMLInputElement ? active.selectionEnd : null;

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
  const canCreate = Boolean(state.walletAddress) && !state.submittingOwnerAction;
  const canManageCurrent = isOwnerConnected && !state.submittingOwnerAction;

  const statusChip = !p
    ? ""
    : isClosedDemoPolicy(p)
      ? '<span class="chip chip-neutral"><span class="dot"></span>Closed after demo</span>'
      : p.paused
        ? '<span class="chip chip-amber"><span class="dot"></span>Paused by Owner</span>'
        : '<span class="chip chip-green"><span class="dot"></span>Active</span>';

  root.innerHTML = `
    <a class="skip-link" href="#main-content">Skip to main content</a>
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
              : `<button type="button" class="btn btn-secondary" id="connect-wallet-btn">Connect Freighter / Varial</button>`
          }
        </div>
      </header>

      <main id="main-content">
        <section class="hero-banner" aria-label="Product overview">
          <h2 class="hero-headline">Give an AI agent a spending limit, not your wallet.</h2>
          <p class="hero-sub">
            OrbitGuard enforces per-tx caps, UTC daily budgets, merchant allowlists, and an owner kill-switch inside a Stellar Soroban vault, settling standard x402 v2 HTTP payments with verifiable on-chain receipts.
          </p>
          <div class="flow-strip">
            <div class="flow-step">
              <span class="flow-num">1</span><span class="flow-title">HTTP 402 Challenge</span>
              <p class="flow-desc">API responds 402 with canonical x402 v2 PAYMENT-REQUIRED header and unique 32-byte nonce.</p>
            </div>
            <div class="flow-step">
              <span class="flow-num">2</span><span class="flow-title">On-Chain Policy Check</span>
              <p class="flow-desc">Soroban vault checks agent auth, merchant allowlist, per-tx cap, and UTC daily budget before paying.</p>
            </div>
            <div class="flow-step">
              <span class="flow-num">3</span><span class="flow-title">Receipt &amp; 200 OK</span>
              <p class="flow-desc">Server verifies (policy_id, nonce) receipt + tx hash via Stellar RPC and unlocks the resource.</p>
            </div>
          </div>
        </section>

        ${
          state.walletNotice
            ? `<div class="alert alert-${state.walletNotice.kind}" role="status">${escapeHtml(state.walletNotice.text)}</div>`
            : `<div class="alert alert-info" role="status">
                <strong>Read-Only Demo Mode active.</strong> Policy #1 is a live, funded showcase vault on Stellar Testnet. Connect Freighter / Varial optionally to create, fund, configure, rotate agents, or pause vaults.
              </div>`
        }

        <section class="policy-bar" aria-label="Policy selector">
          <div class="policy-tabs" role="group" aria-label="Quick select Testnet policies">
            ${Array.from(
              new Set([
                1,
                state.policyId,
                ...state.settlements
                  .map((s) => Number(s.policyId))
                  .filter((n) => Number.isInteger(n) && n >= 1),
              ])
            )
              .sort((a, b) => a - b)
              .slice(0, 6)
              .map(
                (id) => `
              <button
                type="button"
                id="policy-tab-${id}"
                aria-pressed="${state.policyId === id}"
                class="tab-btn ${state.policyId === id ? "active" : ""}"
                data-policy-id="${id}"
              >
                Policy #${id}${id === 1 ? " · Showcase" : ""}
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
            <button type="submit" class="btn btn-primary" id="policy-load-btn">Load</button>
          </form>
        </section>

        ${
          state.policyError
            ? `<div class="alert alert-error alert-row" role="alert">
                 <span>${escapeHtml(state.policyError)}</span>
                 <button type="button" class="btn btn-secondary btn-xs" id="retry-policy-btn">Retry</button>
               </div>`
            : ""
        }

        <section class="kpi-grid" aria-label="Policy metrics" aria-busy="${state.loadingPolicy}">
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
                   <div class="progress-track" role="progressbar" aria-label="Daily budget usage" aria-valuenow="${dailyPct}" aria-valuemin="0" aria-valuemax="100">
                     <div class="progress-fill" style="width: ${dailyPct}%"></div>
                   </div>
                   <p class="progress-pct">${p ? `${dailyPct}% of daily budget used` : "—"}</p>
                   <p class="kpi-sub">${p ? `of ${stroopsToXlm(p.daily_limit)} · ${formatUtcReset()}` : "—"}</p>`
            }
          </article>

          <article class="card">
            <p class="kpi-label">Status &amp; Settled Volume</p>
            ${
              state.loadingPolicy
                ? '<div class="skeleton"></div>'
                : p
                  ? `<div style="margin-bottom: 6px;">${statusChip}</div>
                     <p class="kpi-sub mono nowrap">${p.tx_count.toString()} settled tx · ${stroopsToXlm(p.total_spent)}</p>`
                  : '<p class="kpi-value">—</p>'
            }
          </article>
        </section>

        <div class="two-col">
          <section class="card" aria-label="Policy configuration and roles" aria-busy="${state.loadingPolicy}">
            <div class="section-head">
              <div>
                <h2 class="section-title">On-Chain Policy Guardrails</h2>
                <p class="section-desc">Live state read from Soroban contract storage</p>
              </div>
              ${
                p
                  ? `<div class="action-stack">
                      <button
                        type="button"
                        class="btn btn-secondary"
                        id="toggle-pause-btn"
                        ${!canManageCurrent ? "disabled" : ""}
                      >
                        ${p.paused ? "Resume Policy" : "Emergency Pause"}
                      </button>
                      ${
                        !isOwnerConnected
                          ? '<span class="disabled-reason">Connect policy owner Freighter wallet to toggle</span>'
                          : ""
                      }
                    </div>`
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
                  : state.policyError
                    ? '<div class="empty-state">Could not load guardrails for this policy ID. Retry above or switch to Policy #1 (Showcase).</div>'
                    : '<div class="empty-state">Select a valid Policy ID above to inspect its on-chain configuration.</div>'
            }
          </section>

          <section class="card" aria-label="Merchant allowlist inspector">
            <div class="section-head">
              <div>
                <h2 class="section-title">Merchant Allowlist Check</h2>
                <p class="section-desc">Verify on-chain whether a payee is permitted for Policy #${state.policyId}</p>
              </div>
            </div>

            <form class="inline-form" id="merchant-check-form">
              <input
                id="merchant-input"
                class="input mono"
                type="text"
                placeholder="Stellar G... merchant address"
                value="${escapeHtml(state.merchantInput)}"
                aria-label="Merchant Stellar public key"
              />
              <button type="submit" class="btn btn-primary" id="merchant-check-btn" ${state.checkingMerchant ? "disabled" : ""}>
                ${state.checkingMerchant ? "Checking..." : "Check"}
              </button>
              <button type="button" class="btn btn-secondary" id="copy-merchant-btn" ${!state.merchantInput.trim() ? "disabled" : ""}>
                ${state.copiedKey === "merchant" ? "Copied" : "Copy"}
              </button>
            </form>

            <div class="sample-pills">
              ${SAMPLE_MERCHANTS.map(
                (m, idx) => `
                <button type="button" class="pill-btn" data-sample-merchant="${idx}">
                  ${escapeHtml(m.label)}
                </button>`
              ).join("")}
            </div>

            ${
              state.merchantError
                ? `<div class="alert alert-error" role="alert">${escapeHtml(state.merchantError)}</div>`
                : state.merchantResult
                  ? `<div class="result-box ${state.merchantResult.allowed ? "result-ok" : "result-bad"}">
                      <strong>${state.merchantResult.allowed ? "ALLOWLISTED" : "BLOCKED"}</strong>
                      <span class="mono">${shortAddr(state.merchantResult.address)}</span>
                      <span>${state.merchantResult.allowed ? "is approved to receive x402 payments from Policy #" + state.policyId : "is NOT allowlisted for Policy #" + state.policyId + " (on-chain pay_x402 reverts with MerchantNotAllowed)."}</span>
                    </div>`
                  : '<p class="kpi-sub" style="margin-top: 10px;">Pick a sample payee above or paste any Stellar G... address to query <code>is_merchant_allowed</code> live.</p>'
            }
          </section>
        </div>

        <section class="card owner-studio" aria-label="Owner Vault Studio">
          <div class="section-head">
            <div>
              <h2 class="section-title">Owner Vault Studio (Freighter or CLI)</h2>
              <p class="section-desc">Create new vaults, fund balances, adjust caps, and manage merchants directly on Stellar Testnet</p>
            </div>
            <span class="chip ${state.walletAddress ? "chip-green" : "chip-neutral"}">
              ${state.walletAddress ? "Freighter Connected" : "Read-Only Preview"}
            </span>
          </div>

          <div class="studio-tabs" role="group" aria-label="Owner actions">
            ${(
              [
                ["create", "Create Policy"],
                ["deposit", "Fund Vault"],
                ["limits", "Configure Caps"],
                ["merchant", "Allowlist Merchant"],
                ["rotate", "Rotate Agent"],
              ] as Array<[StudioTab, string]>
            )
              .map(
                ([key, label]) => `
              <button
                type="button"
                id="studio-tab-${key}"
                aria-pressed="${state.studioTab === key}"
                class="tab-btn ${state.studioTab === key ? "active" : ""}"
                data-studio-tab="${key}"
              >${label}</button>`
              )
              .join("")}
          </div>

          ${renderStudioBody(canCreate, canManageCurrent)}
        </section>

        <section class="card" style="margin-top: 16px;" aria-label="On-chain x402 receipt verifier">
          <div class="section-head">
            <div>
              <h2 class="section-title">x402 Payment Receipt Verifier</h2>
              <p class="section-desc">Query <code>get_receipt(policy_id, nonce)</code> directly on Soroban to audit any settled x402 call</p>
            </div>
            <button type="button" class="btn btn-secondary btn-xs" id="use-sample-receipt-btn">
              Use sample receipt
            </button>
          </div>

          <form class="inline-form" id="receipt-verify-form">
            <input
              id="receipt-policy-input"
              class="input mono"
              style="max-width: 110px;"
              type="number"
              min="1"
              step="1"
              value="${state.receiptPolicyId}"
              aria-label="Receipt Policy ID"
            />
            <input
              id="nonce-input"
              class="input mono"
              type="text"
              placeholder="Paste 64-character hex x402 nonce (32 bytes)"
              value="${escapeHtml(state.nonceInput)}"
              aria-label="64-character hex payment nonce"
            />
            <button type="submit" class="btn btn-primary" id="verify-receipt-btn" ${state.checkingReceipt ? "disabled" : ""}>
              ${state.checkingReceipt ? "Verifying..." : "Verify On-Chain"}
            </button>
          </form>

          ${
            state.receiptError
              ? `<div class="alert alert-error" role="alert" style="margin-top: 10px;">${escapeHtml(state.receiptError)}</div>`
              : state.receiptResult === null
                ? `<div class="result-box result-bad" style="margin-top: 10px;">
                    <strong>NO RECEIPT FOUND</strong> — No on-chain PaymentReceipt exists for Policy #${state.receiptPolicyId} with that nonce.
                  </div>`
                : state.receiptResult
                  ? `<div class="result-box result-ok" style="margin-top: 10px;">
                      <strong>VERIFIED ON-CHAIN RECEIPT</strong> · Policy #${state.receiptResult.policy_id.toString()} · ${stroopsToXlm(state.receiptResult.amount)} paid to
                      <a class="mono" href="${explorerAccountUrl(state.receiptResult.merchant)}" target="_blank" rel="noreferrer">${shortAddr(state.receiptResult.merchant)} ↗</a>
                      by agent <span class="mono">${shortAddr(state.receiptResult.agent)}</span>
                      at ${formatTimestamp(state.receiptResult.paid_at)}.
                    </div>`
                  : '<p class="kpi-sub" style="margin-top: 10px;">Click <strong>Use sample receipt</strong> to verify a real Policy #1 x402 settlement on-chain right now.</p>'
          }
        </section>

        <section class="card" style="margin-top: 16px;" aria-label="Recent settled x402 payments" aria-busy="${state.loadingSettlements}">
          <div class="section-head">
            <div>
              <h2 class="section-title">Recent Settled x402 Payments</h2>
              <p class="section-desc">Live Soroban <code>X402PaymentEvent</code> stream merged with verified Testnet transactions</p>
            </div>
            <button type="button" class="btn btn-secondary btn-xs" id="refresh-settlements-btn">Refresh</button>
          </div>

          ${
            state.loadingSettlements
              ? '<div class="skeleton" style="height: 110px;"></div>'
              : `
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Policy</th>
                      <th>Amount</th>
                      <th>Merchant</th>
                      <th>Transaction</th>
                      <th>Timestamp (UTC)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${state.settlements
                      .map(
                        (s) => `
                      <tr>
                        <td class="mono"><button type="button" class="policy-link-btn" data-jump-policy="${escapeHtml(s.policyId)}">#${escapeHtml(s.policyId)}</button></td>
                        <td class="mono">${escapeHtml(s.amountXlm)}</td>
                        <td class="mono">
                          <a href="${explorerAccountUrl(s.merchant)}" target="_blank" rel="noreferrer">${shortAddr(s.merchant)} ↗</a>
                        </td>
                        <td class="mono">
                          <a href="${explorerTxUrl(s.txHash)}" target="_blank" rel="noreferrer">${shortAddr(s.txHash)} ↗</a>
                        </td>
                        <td class="mono">${escapeHtml(s.timestamp.replace("T", " ").replace("Z", " UTC"))}</td>
                      </tr>`
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>

              <div class="settlement-cards">
                ${state.settlements
                  .map(
                    (s) => `
                  <article class="settlement-card">
                    <div class="settlement-card-top">
                      <button type="button" class="policy-link-btn mono" data-jump-policy="${escapeHtml(s.policyId)}">Policy #${escapeHtml(s.policyId)}</button>
                      <strong class="mono">${escapeHtml(s.amountXlm)}</strong>
                    </div>
                    <div class="settlement-card-row">
                      <span class="detail-key">Merchant</span>
                      <a class="mono" href="${explorerAccountUrl(s.merchant)}" target="_blank" rel="noreferrer">${shortAddr(s.merchant)} ↗</a>
                    </div>
                    <div class="settlement-card-row">
                      <span class="detail-key">Transaction</span>
                      <a class="mono" href="${explorerTxUrl(s.txHash)}" target="_blank" rel="noreferrer">${shortAddr(s.txHash)} ↗</a>
                    </div>
                    <div class="settlement-card-row">
                      <span class="detail-key">Settled</span>
                      <span class="mono">${escapeHtml(s.timestamp.replace("T", " ").replace("Z", " UTC"))}</span>
                    </div>
                  </article>`
                  )
                  .join("")}
              </div>`
          }
        </section>
      </main>
    </div>
  `;

  bindEvents();

  if (activeId) {
    const el = document.getElementById(activeId);
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement && selStart !== null && selEnd !== null) {
        try {
          el.setSelectionRange(selStart, selEnd);
        } catch {
          // number inputs don't support setSelectionRange
        }
      }
    }
  }
}

function renderStudioBody(canCreate: boolean, canManageCurrent: boolean): string {
  if (state.studioTab === "create") {
    return `
      <form id="studio-create-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-agent-input">Delegated Agent Public Key (G...)</label>
            <input id="studio-agent-input" class="input mono" type="text" placeholder="G..." value="${escapeHtml(state.createAgent)}" required />
          </div>
          <div class="field-group">
            <label for="studio-merchant-input">Initial Allowlisted Merchant (optional G...)</label>
            <input id="studio-merchant-input" class="input mono" type="text" placeholder="G..." value="${escapeHtml(state.createMerchant)}" />
          </div>
          <div class="field-group">
            <label for="studio-pertx-input">Per-Tx Cap (XLM)</label>
            <input id="studio-pertx-input" class="input mono" type="number" step="0.1" min="0.1" value="${escapeHtml(state.createPerTx)}" required />
          </div>
          <div class="field-group">
            <label for="studio-daily-input">Daily Budget Cap (XLM, resets UTC midnight)</label>
            <input id="studio-daily-input" class="input mono" type="number" step="0.1" min="0.1" value="${escapeHtml(state.createDaily)}" required />
          </div>
          <div class="field-group">
            <label for="studio-deposit-input">Initial Deposit (XLM)</label>
            <input id="studio-deposit-input" class="input mono" type="number" step="0.1" min="0" value="${escapeHtml(state.createDeposit)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-create-submit" ${!canCreate ? "disabled" : ""}>Create &amp; Fund Policy</button>
          ${!state.walletAddress ? '<span class="disabled-reason">Connect Freighter wallet to sign &amp; submit, or use CLI below</span>' : ""}
        </div>
        <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- create-policy --agent &lt;AGENT_G...&gt; --per-tx ${escapeHtml(state.createPerTx)} --daily ${escapeHtml(state.createDaily)} --deposit ${escapeHtml(state.createDeposit)} --merchant &lt;MERCHANT_G...&gt;</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${state.copiedKey === "cli" ? "Copied" : "Copy CLI"}</button></div>
      </form>`;
  }

  if (state.studioTab === "deposit") {
    return `
      <form id="studio-deposit-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-deposit-amt">Deposit Amount into Policy #${state.policyId} (XLM)</label>
            <input id="studio-deposit-amt" class="input mono" type="number" step="0.1" min="0.1" value="${escapeHtml(state.depositAmount)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-deposit-submit" ${!canManageCurrent ? "disabled" : ""}>Deposit to Policy #${state.policyId}</button>
          ${!canManageCurrent ? '<span class="disabled-reason">Connect Policy #' + state.policyId + ' owner Freighter wallet to deposit</span>' : ""}
        </div>
        <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- deposit --policy ${state.policyId} --amount ${escapeHtml(state.depositAmount)}</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${state.copiedKey === "cli" ? "Copied" : "Copy CLI"}</button></div>
      </form>`;
  }

  if (state.studioTab === "limits") {
    return `
      <form id="studio-limits-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-upd-pertx">New Per-Tx Cap (XLM)</label>
            <input id="studio-upd-pertx" class="input mono" type="number" step="0.1" min="0.1" value="${escapeHtml(state.updatePerTx)}" required />
          </div>
          <div class="field-group">
            <label for="studio-upd-daily">New Daily Cap (XLM, resets UTC midnight)</label>
            <input id="studio-upd-daily" class="input mono" type="number" step="0.1" min="0.1" value="${escapeHtml(state.updateDaily)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-limits-submit" ${!canManageCurrent ? "disabled" : ""}>Update Policy #${state.policyId} Caps</button>
          ${!canManageCurrent ? '<span class="disabled-reason">Connect Policy #' + state.policyId + ' owner Freighter wallet to update caps</span>' : ""}
        </div>
      </form>`;
  }

  if (state.studioTab === "rotate") {
    return `
      <form id="studio-rotate-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-rotate-agent">New Delegated Agent Public Key (G...)</label>
            <input id="studio-rotate-agent" class="input mono" type="text" placeholder="G..." value="${escapeHtml(state.rotateAgentAddr)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-rotate-submit" ${!canManageCurrent ? "disabled" : ""}>Rotate Agent on Policy #${state.policyId}</button>
          ${!canManageCurrent ? '<span class="disabled-reason">Connect Policy #' + state.policyId + ' owner Freighter / Varial wallet to rotate agent</span>' : ""}
        </div>
        <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- rotate-agent --policy ${state.policyId} --new-agent &lt;NEW_AGENT_G...&gt;</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${state.copiedKey === "cli" ? "Copied" : "Copy CLI"}</button></div>
      </form>`;
  }

  return `
    <form id="studio-merchant-form">
      <div class="studio-grid">
        <div class="field-group">
          <label for="studio-owner-merchant">Merchant Stellar Public Key (G...)</label>
          <input id="studio-owner-merchant" class="input mono" type="text" placeholder="G..." value="${escapeHtml(state.ownerMerchantAddr)}" required />
        </div>
      </div>
      <div class="alert-row">
        <div style="display: flex; gap: 8px;">
          <button type="submit" class="btn btn-primary" id="studio-merchant-allow" ${!canManageCurrent ? "disabled" : ""}>Allowlist Merchant</button>
          <button type="button" class="btn btn-secondary" id="studio-merchant-revoke" ${!canManageCurrent ? "disabled" : ""}>Revoke Merchant</button>
        </div>
        ${!canManageCurrent ? '<span class="disabled-reason">Connect Policy #' + state.policyId + ' owner Freighter wallet to edit allowlist</span>' : ""}
      </div>
      <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- allow-merchant --policy ${state.policyId} --merchant &lt;MERCHANT_G...&gt;</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${state.copiedKey === "cli" ? "Copied" : "Copy CLI"}</button></div>
    </form>`;
}

function bindEvents(): void {
  document.getElementById("connect-wallet-btn")?.addEventListener("click", async () => {
    try {
      const addr = await connectFreighterWallet();
      state.walletAddress = addr;
      state.walletNotice = {
        kind: "success",
        text: `Connected Freighter wallet ${shortAddr(addr)}. Owner actions are enabled for policies you own.`,
      };
    } catch (err) {
      state.walletNotice = {
        kind: "info",
        text: err instanceof Error ? err.message : String(err),
      };
    }
    render();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-policy-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.policyId);
      if (Number.isInteger(id) && id >= 1) void loadPolicy(id);
    });
  });

  document.getElementById("policy-lookup-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("policy-id-input") as HTMLInputElement | null;
    const id = Number(input?.value ?? 1);
    if (Number.isInteger(id) && id >= 1) void loadPolicy(id);
  });

  document.getElementById("retry-policy-btn")?.addEventListener("click", () => {
    void loadPolicy(state.policyId);
  });

  document.getElementById("toggle-pause-btn")?.addEventListener("click", async () => {
    if (!state.walletAddress || !state.policy) return;
    state.submittingOwnerAction = true;
    render();
    try {
      const nextPaused = !state.policy.paused;
      const hash = await submitOwnerPauseToggle(state.walletAddress, state.policy.id, nextPaused);
      state.walletNotice = {
        kind: "success",
        text: `Submitted ${nextPaused ? "pause" : "resume"} transaction (${shortAddr(hash)}). Reloading policy...`,
      };
      setTimeout(() => void loadPolicy(state.policyId), 3500);
    } catch (err) {
      state.walletNotice = {
        kind: "error",
        text: friendlyRpcError(err, "Pause toggle"),
      };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  });

  const merchantInput = document.getElementById("merchant-input") as HTMLInputElement | null;
  merchantInput?.addEventListener("input", () => {
    state.merchantInput = merchantInput.value;
  });

  document.getElementById("copy-merchant-btn")?.addEventListener("click", () => {
    void copyText("merchant", state.merchantInput.trim());
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sample-merchant]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.sampleMerchant);
      const sample = SAMPLE_MERCHANTS[idx];
      if (!sample) return;
      state.merchantInput = sample.address;
      state.merchantResult = null;
      state.merchantError = null;
      render();
    });
  });

  document.getElementById("merchant-check-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const addr = state.merchantInput.trim();
    if (!addr) return;
    state.checkingMerchant = true;
    state.merchantError = null;
    state.merchantResult = null;
    render();
    try {
      const allowed = await checkMerchantAllowed(BigInt(state.policyId), addr);
      state.merchantResult = { address: addr, allowed };
    } catch (err) {
      state.merchantError = friendlyRpcError(err, "Merchant check");
    } finally {
      state.checkingMerchant = false;
      render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-studio-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.studioTab as StudioTab | undefined;
      if (tab) {
        state.studioTab = tab;
        render();
      }
    });
  });

  document.getElementById("studio-create-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.walletAddress) return;
    state.createAgent = (document.getElementById("studio-agent-input") as HTMLInputElement)?.value ?? "";
    state.createMerchant = (document.getElementById("studio-merchant-input") as HTMLInputElement)?.value ?? "";
    state.createPerTx = (document.getElementById("studio-pertx-input") as HTMLInputElement)?.value ?? "2.0";
    state.createDaily = (document.getElementById("studio-daily-input") as HTMLInputElement)?.value ?? "5.0";
    state.createDeposit = (document.getElementById("studio-deposit-input") as HTMLInputElement)?.value ?? "10.0";
    state.submittingOwnerAction = true;
    render();
    try {
      const hash = await submitOwnerCreatePolicy({
        ownerAddress: state.walletAddress,
        agentAddress: state.createAgent,
        perTxStroops: xlmToStroops(state.createPerTx),
        dailyStroops: xlmToStroops(state.createDaily),
        depositStroops: xlmToStroops(state.createDeposit),
        merchantAddress: state.createMerchant,
      });
      state.walletNotice = { kind: "success", text: `Policy created! Tx: ${shortAddr(hash)}` };
    } catch (err) {
      state.walletNotice = { kind: "error", text: friendlyRpcError(err, "Create policy") };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  });

  document.getElementById("studio-deposit-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.walletAddress || !state.policy) return;
    state.depositAmount = (document.getElementById("studio-deposit-amt") as HTMLInputElement)?.value ?? "5.0";
    state.submittingOwnerAction = true;
    render();
    try {
      const hash = await submitOwnerDeposit(
        state.walletAddress,
        state.policy.id,
        xlmToStroops(state.depositAmount)
      );
      state.walletNotice = { kind: "success", text: `Deposit submitted! Tx: ${shortAddr(hash)}` };
      setTimeout(() => void loadPolicy(state.policyId), 3500);
    } catch (err) {
      state.walletNotice = { kind: "error", text: friendlyRpcError(err, "Deposit") };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  });

  document.getElementById("studio-limits-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.walletAddress || !state.policy) return;
    state.updatePerTx = (document.getElementById("studio-upd-pertx") as HTMLInputElement)?.value ?? "2.0";
    state.updateDaily = (document.getElementById("studio-upd-daily") as HTMLInputElement)?.value ?? "5.0";
    state.submittingOwnerAction = true;
    render();
    try {
      const hash = await submitOwnerUpdateLimits(
        state.walletAddress,
        state.policy.id,
        xlmToStroops(state.updatePerTx),
        xlmToStroops(state.updateDaily)
      );
      state.walletNotice = { kind: "success", text: `Limits updated! Tx: ${shortAddr(hash)}` };
      setTimeout(() => void loadPolicy(state.policyId), 3500);
    } catch (err) {
      state.walletNotice = { kind: "error", text: friendlyRpcError(err, "Update limits") };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  });

  const handleOwnerMerchant = async (allowed: boolean) => {
    if (!state.walletAddress || !state.policy) return;
    state.ownerMerchantAddr = (document.getElementById("studio-owner-merchant") as HTMLInputElement)?.value ?? "";
    if (!state.ownerMerchantAddr.trim()) return;
    state.submittingOwnerAction = true;
    render();
    try {
      const hash = await submitOwnerSetMerchant(
        state.walletAddress,
        state.policy.id,
        state.ownerMerchantAddr,
        allowed
      );
      state.walletNotice = {
        kind: "success",
        text: `Merchant ${allowed ? "allowlisted" : "revoked"}! Tx: ${shortAddr(hash)}`,
      };
    } catch (err) {
      state.walletNotice = { kind: "error", text: friendlyRpcError(err, "Update merchant") };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  };

  document.getElementById("studio-merchant-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void handleOwnerMerchant(true);
  });
  document.getElementById("studio-merchant-revoke")?.addEventListener("click", () => {
    void handleOwnerMerchant(false);
  });

  const receiptPolicyInput = document.getElementById("receipt-policy-input") as HTMLInputElement | null;
  receiptPolicyInput?.addEventListener("input", () => {
    const v = Number(receiptPolicyInput.value);
    if (Number.isInteger(v) && v >= 1) state.receiptPolicyId = v;
  });

  const nonceInput = document.getElementById("nonce-input") as HTMLInputElement | null;
  nonceInput?.addEventListener("input", () => {
    state.nonceInput = nonceInput.value;
  });

  document.getElementById("use-sample-receipt-btn")?.addEventListener("click", () => {
    void runReceiptLookup(SAMPLE_RECEIPT.policyId, SAMPLE_RECEIPT.nonce);
  });

  document.getElementById("receipt-verify-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const n = state.nonceInput.trim();
    if (!n) return;
    void runReceiptLookup(state.receiptPolicyId, n);
  });

  document.getElementById("copy-studio-cli-btn")?.addEventListener("click", () => {
    const txt = document.getElementById("studio-cli-text")?.textContent?.trim();
    if (txt) void copyText("cli", txt);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-jump-policy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.jumpPolicy);
      if (Number.isInteger(id) && id >= 1) {
        void loadPolicy(id);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  });

  document.getElementById("studio-rotate-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.walletAddress || !state.policy) return;
    state.rotateAgentAddr = (document.getElementById("studio-rotate-agent") as HTMLInputElement)?.value ?? "";
    if (!state.rotateAgentAddr.trim()) return;
    state.submittingOwnerAction = true;
    render();
    try {
      const hash = await submitOwnerRotateAgent(state.walletAddress, state.policy.id, state.rotateAgentAddr);
      state.walletNotice = { kind: "success", text: `Agent rotated! Tx: ${shortAddr(hash)}` };
      setTimeout(() => void loadPolicy(state.policyId), 3500);
    } catch (err) {
      state.walletNotice = { kind: "error", text: friendlyRpcError(err, "Rotate agent") };
    } finally {
      state.submittingOwnerAction = false;
      render();
    }
  });

  document.getElementById("refresh-settlements-btn")?.addEventListener("click", () => {
    void loadSettlements();
  });
}

// Initial boot
render();
void loadPolicy(1);
void loadSettlements();
