import{R as le,C as ce,n as y,A as x,s as _,S as de,T as U,N,a as ee,b as ue}from"./stellar-sdk-3gvzvmlM.js";(function(){const n=document.createElement("link").relList;if(n&&n.supports&&n.supports("modulepreload"))return;for(const o of document.querySelectorAll('link[rel="modulepreload"]'))l(o);new MutationObserver(o=>{for(const a of o)if(a.type==="childList")for(const m of a.addedNodes)m.tagName==="LINK"&&m.rel==="modulepreload"&&l(m)}).observe(document,{childList:!0,subtree:!0});function i(o){const a={};return o.integrity&&(a.integrity=o.integrity),o.referrerPolicy&&(a.referrerPolicy=o.referrerPolicy),o.crossOrigin==="use-credentials"?a.credentials="include":o.crossOrigin==="anonymous"?a.credentials="omit":a.credentials="same-origin",a}function l(o){if(o.ep)return;o.ep=!0;const a=i(o);fetch(o.href,a)}})();const M="CABZXBUBFJYE6UZYWBTBMLJRYNPGZTOHA4PBG7AOJI3IZQ5WHQEJJMTR",pe="https://soroban-testnet.stellar.org",te="GDG2ROBISBAVT7RFRY7PKGMI3IAUGPKGRJ4P7KY5PXABUQVBUROEBLEG",ne="CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",me="CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",ie=12e3,F={policyId:1,nonce:"01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f"},j=[{policyId:"1",amountXlm:"0.80 XLM",merchant:"GCI6O44DXE46K2TGG4PBUMRWUQMKKKHXJXKAKSFEVAEZF4E32RSNO545",txHash:"3b18d796cf459bbd633af5fb07e5bb81bc9ba0f6df1152af380260d56636f91d",nonce:"585006be267dda27e85b448752369f0fbb232bda92e770b07d8a8576942ba9a9",timestamp:"2026-12-30T18:54:00Z",source:"verified-testnet"},{policyId:"1",amountXlm:"0.50 XLM",merchant:"GCI6O44DXE46K2TGG4PBUMRWUQMKKKHXJXKAKSFEVAEZF4E32RSNO545",txHash:"b7d7735ca87964ece06da9bf401eb5407568ada2e9924693733bed90b3258b60",nonce:"01b207038b05bdf0cd8622be9b4d2b0365eaa6e1569ad227c1f2b021e5d5421f",timestamp:"2026-12-30T18:53:45Z",source:"verified-testnet"}],O=[{label:"Policy #1 Approved Merchant",policyId:1,address:"GCI6O44DXE46K2TGG4PBUMRWUQMKKKHXJXKAKSFEVAEZF4E32RSNO545"},{label:"Unapproved Payee (Blocked)",policyId:1,address:"GBXZ7XSCW7DTNSAEPALPFTIBRB6QO6ZVOTFGVIMZVIR33FMAOU6FOXI3"}],P=new le(pe),v=new ce(M);function S(t,n=ie){return new Promise((i,l)=>{const o=setTimeout(()=>l(new Error("RPC_TIMEOUT")),n);t.then(a=>{clearTimeout(o),i(a)},a=>{clearTimeout(o),l(a)})})}function E(t,n){const i=t instanceof Error?t.message:String(t);return i.includes("RPC_TIMEOUT")||i.toLowerCase().includes("abort")?`${n} timed out after ${ie/1e3}s while contacting Stellar Testnet RPC. Please retry.`:i.includes("Error(Contract, #1)")||i.includes("#1")?`${n}: policy not found on Stellar Testnet.`:i.includes("Error(Contract, #11)")?`${n}: vault's own contract address cannot be used as a merchant or destination.`:i.includes("Error(Contract, #12)")?`${n}: token is not on the vault's configured asset allowlist.`:i.includes("Failed to fetch")||i.includes("NetworkError")?`${n}: unable to reach Stellar Testnet RPC. Check your network and retry.`:i.includes(te)||i.length>180?`${n}: Stellar Testnet RPC returned an error. Please retry.`:`${n}: ${i}`}function A(t){const n=t<0n?"-":"",i=t<0n?-t:t,l=i/10000000n,o=(i%10000000n).toString().padStart(7,"0").slice(0,2);return`${n}${l}.${o} XLM`}function C(t){const n=Number(t);if(!Number.isFinite(n)||n<0)throw new Error("Enter a valid non-negative XLM amount.");return BigInt(Math.round(n*1e7))}function b(t){return t.length<=14?t:`${t.slice(0,6)}...${t.slice(-6)}`}function T(t){return`https://stellar.expert/explorer/testnet/${t.startsWith("C")?"contract":"account"}/${t}`}function J(t){return`https://stellar.expert/explorer/testnet/tx/${t}`}function ye(t){return t===ne?"Native XLM (SEP-41 SAC)":t===me?"Testnet USDC (SEP-41)":b(t)}function be(t){const n=t.startsWith("0x")?t.slice(2):t;if(!/^[0-9a-fA-F]{64}$/.test(n))throw new Error("Nonce must be a 64-character hexadecimal string (32 bytes).");const i=new Uint8Array(32);for(let l=0;l<32;l++)i[l]=parseInt(n.slice(l*2,l*2+2),16);return i}function ae(t){return Array.from(t).map(n=>n.toString(16).padStart(2,"0")).join("")}async function L(t){var o;const n=await S(P.getAccount(te)),i=new U(n,{fee:"100000",networkPassphrase:N.TESTNET}).addOperation(t).setTimeout(30).build(),l=await S(P.simulateTransaction(i));if(ee.isSimulationError(l))throw new Error(l.error);return(o=l.result)!=null&&o.retval?_(l.result.retval):null}async function he(t){const[n,i]=await Promise.all([L(v.call("get_policy",y(t,{type:"u64"}))),L(v.call("remaining_daily_budget",y(t,{type:"u64"})))]);return{policy:n,remainingDaily:i}}async function se(t,n){const i=v.call("is_merchant_allowed",y(t,{type:"u64"}),new x(n.trim()).toScVal());return L(i)}async function fe(t,n){const i=be(n.trim()),l=v.call("get_receipt",y(t,{type:"u64"}),y(i,{type:"bytes"})),o=await L(l);return o?{...o,nonceHex:ae(o.nonce)}:null}async function ve(){try{const t=await S(P.getLatestLedger()),n=Math.max(1,t.sequence-1e4),i=await S(P.getEvents({startLedger:n,filters:[{type:"contract",contractIds:[M]}],limit:25})),l=[];for(const m of i.events){const h=m.topic.map(f=>{try{return _(f)}catch{return null}});if(h[0]==="x402_payment_event"){const f=_(m.value);if(f&&typeof f=="object"&&"amount"in f){const g=f.nonce instanceof Uint8Array?ae(f.nonce):void 0;l.push({policyId:String(h[1]??"?"),merchant:String(h[2]??""),amountXlm:A(BigInt(f.amount)),txHash:m.txHash,nonce:g,timestamp:m.ledgerClosedAt,source:"live-event"})}}}const o=new Set(l.map(m=>m.txHash));return[...l,...j.filter(m=>!o.has(m.txHash))].slice(0,12)}catch{return j}}function re(){return window.freighterApi??null}async function ge(){const t=re();if(!t||!t.requestAccess)throw new Error("Freighter / Varial browser extension not detected. Read-Only Demo Mode remains fully available.");const n=await t.requestAccess();if(typeof n=="string")return n;if(n.error)throw new Error(n.error);return n.address}async function R(t,n){const i=re();if(!i||!i.signTransaction)throw new Error("Connect a Freighter wallet first to sign owner transactions.");const l=await S(P.getAccount(t)),o=new U(l,{fee:"1000000",networkPassphrase:N.TESTNET}).addOperation(n).setTimeout(60).build(),a=await S(P.simulateTransaction(o));if(ee.isSimulationError(a))throw new Error(a.error);const m=ue(o,a).build(),h=await i.signTransaction(m.toXDR(),{networkPassphrase:N.TESTNET,address:t}),f=typeof h=="string"?h:h.error?(()=>{throw new Error(h.error)})():h.signedTxXdr,g=U.fromXDR(f,N.TESTNET),I=await S(P.sendTransaction(g));if(I.status==="ERROR")throw new Error("Transaction rejected by Stellar Testnet RPC.");return I.hash}async function we(t,n,i){return R(t,v.call("set_paused",y(n,{type:"u64"}),y(i,{type:"bool"})))}async function Ee(t){var i;const n=(i=t.merchantAddress)!=null&&i.trim()?[new x(t.merchantAddress.trim()).toScVal()]:[];return R(t.ownerAddress,v.call("create_policy",new x(t.ownerAddress).toScVal(),new x(t.agentAddress.trim()).toScVal(),new x(ne).toScVal(),y(t.perTxStroops,{type:"i128"}),y(t.dailyStroops,{type:"i128"}),y(t.depositStroops,{type:"i128"}),y(0n,{type:"u64"}),de.scvVec(n)))}async function $e(t,n,i){return R(t,v.call("deposit",y(n,{type:"u64"}),y(i,{type:"i128"})))}async function Ie(t,n,i,l){return R(t,v.call("update_limits",y(n,{type:"u64"}),y(i,{type:"i128"}),y(l,{type:"i128"}),y(0n,{type:"u64"})))}async function Te(t,n,i,l){return R(t,v.call("set_merchant",y(n,{type:"u64"}),new x(i.trim()).toScVal(),y(l,{type:"bool"})))}async function Ae(t,n,i){return R(t,v.call("rotate_agent",y(n,{type:"u64"}),new x(i.trim()).toScVal()))}const e={policyId:1,loadingPolicy:!0,policyError:null,policy:null,remainingDaily:0n,settlements:[],loadingSettlements:!0,merchantInput:O[0].address,merchantResult:null,merchantError:null,checkingMerchant:!1,copiedKey:null,receiptPolicyId:F.policyId,nonceInput:"",receiptResult:void 0,receiptError:null,checkingReceipt:!1,walletAddress:null,walletNotice:null,submittingOwnerAction:!1,studioTab:"create",createAgent:"",createPerTx:"2.0",createDaily:"5.0",createDeposit:"10.0",createMerchant:"",depositAmount:"5.0",updatePerTx:"2.0",updateDaily:"5.0",ownerMerchantAddr:"",rotateAgentAddr:""};function u(t){return t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}function xe(){const t=Math.floor(Date.now()/1e3),n=(Math.floor(t/86400)+1)*86400,i=Math.max(0,n-t),l=Math.floor(i/3600),o=Math.floor(i%3600/60);return`Resets at UTC midnight (in ${l}h ${o}m)`}function D(t){return t===0n?"No expiration":new Date(Number(t)*1e3).toLocaleString(void 0,{dateStyle:"medium",timeStyle:"short"})}function Pe(t){return t.paused&&t.balance===0n&&t.tx_count>0n}async function Y(t,n){try{await navigator.clipboard.writeText(n),e.copiedKey=t,p(),setTimeout(()=>{e.copiedKey===t&&(e.copiedKey=null,p())},1800)}catch{e.walletNotice={kind:"info",text:`Address: ${n}`},p()}}async function w(t){const n=e.policyId!==t;if(e.policyId=t,e.loadingPolicy=!0,e.policyError=null,e.merchantResult=null,e.merchantError=null,n){const i=O.find(l=>l.policyId===t);e.merchantInput=i?i.address:""}p();try{const{policy:i,remainingDaily:l}=await he(BigInt(t));e.policy=i,e.remainingDaily=l,e.updatePerTx=(Number(i.per_tx_limit)/1e7).toFixed(2),e.updateDaily=(Number(i.daily_limit)/1e7).toFixed(2);const o=e.merchantInput.trim();o&&se(BigInt(t),o).then(a=>{e.policyId===t&&e.merchantInput.trim()===o&&(e.merchantResult={address:o,allowed:a},p())}).catch(()=>{})}catch(i){e.policy=null,e.policyError=E(i,`Policy #${t}`)}finally{e.loadingPolicy=!1,p()}}async function oe(){e.loadingSettlements=!0,p(),e.settlements=await ve(),e.loadingSettlements=!1,p()}async function z(t,n){e.receiptPolicyId=t,e.nonceInput=n,e.checkingReceipt=!0,e.receiptError=null,e.receiptResult=void 0,p();try{e.receiptResult=await fe(BigInt(t),n)}catch(i){e.receiptError=E(i,"Receipt lookup")}finally{e.checkingReceipt=!1,p()}}function p(){const t=document.getElementById("app");if(!t)return;const n=document.activeElement,i=(n==null?void 0:n.id)||null,l=n instanceof HTMLInputElement?n.selectionStart:null,o=n instanceof HTMLInputElement?n.selectionEnd:null,a=e.policy,m=a&&a.daily_limit>0n?Math.min(100,Math.round(Number(a.daily_limit-e.remainingDaily)/Number(a.daily_limit)*100)):0,h=!!e.walletAddress&&!!a&&e.walletAddress===(a==null?void 0:a.owner),f=!!e.walletAddress&&!e.submittingOwnerAction,g=h&&!e.submittingOwnerAction,I=a?Pe(a)?'<span class="chip chip-neutral"><span class="dot"></span>Closed after demo</span>':a.paused?'<span class="chip chip-amber"><span class="dot"></span>Paused by Owner</span>':'<span class="chip chip-green"><span class="dot"></span>Active</span>':"";if(t.innerHTML=`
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
          <a class="chip chip-neutral mono" href="${T(M)}" target="_blank" rel="noreferrer">
            Contract: ${b(M)} ↗
          </a>
          ${e.walletAddress?`<span class="chip chip-green mono">Wallet: ${b(e.walletAddress)}</span>`:'<button type="button" class="btn btn-secondary" id="connect-wallet-btn">Connect Freighter / Varial</button>'}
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

        ${e.walletNotice?`<div class="alert alert-${e.walletNotice.kind}" role="status">${u(e.walletNotice.text)}</div>`:`<div class="alert alert-info" role="status">
                <strong>Read-Only Demo Mode active.</strong> Policy #1 is a live, funded showcase vault on Stellar Testnet. Connect Freighter / Varial optionally to create, fund, configure, rotate agents, or pause vaults.
              </div>`}

        <section class="policy-bar" aria-label="Policy selector">
          <div class="policy-tabs" role="group" aria-label="Quick select Testnet policies">
            ${Array.from(new Set([1,e.policyId,...e.settlements.map(r=>Number(r.policyId)).filter(r=>Number.isInteger(r)&&r>=1)])).sort((r,$)=>r-$).slice(0,6).map(r=>`
              <button
                type="button"
                id="policy-tab-${r}"
                aria-pressed="${e.policyId===r}"
                class="tab-btn ${e.policyId===r?"active":""}"
                data-policy-id="${r}"
              >
                Policy #${r}${r===1?" · Showcase":""}
              </button>`).join("")}
          </div>
          <form class="lookup-form" id="policy-lookup-form">
            <label for="policy-id-input" class="detail-key">Inspect ID</label>
            <input
              id="policy-id-input"
              class="input mono"
              type="number"
              min="1"
              step="1"
              value="${e.policyId}"
              aria-label="Policy ID number"
            />
            <button type="submit" class="btn btn-primary" id="policy-load-btn">Load</button>
          </form>
        </section>

        ${e.policyError?`<div class="alert alert-error alert-row" role="alert">
                 <span>${u(e.policyError)}</span>
                 <button type="button" class="btn btn-secondary btn-xs" id="retry-policy-btn">Retry</button>
               </div>`:""}

        <section class="kpi-grid" aria-label="Policy metrics" aria-busy="${e.loadingPolicy}">
          <article class="card">
            <p class="kpi-label">Vault Balance</p>
            ${e.loadingPolicy?'<div class="skeleton"></div>':`<p class="kpi-value mono">${a?A(a.balance):"—"}</p>
                   <p class="kpi-sub">Locked in Soroban policy vault</p>`}
          </article>

          <article class="card">
            <p class="kpi-label">Per-Tx Cap</p>
            ${e.loadingPolicy?'<div class="skeleton"></div>':`<p class="kpi-value mono">${a?A(a.per_tx_limit):"—"}</p>
                   <p class="kpi-sub">Hard single-call x402 limit</p>`}
          </article>

          <article class="card">
            <p class="kpi-label">Remaining Daily Budget</p>
            ${e.loadingPolicy?'<div class="skeleton"></div>':`<p class="kpi-value mono">${a?A(e.remainingDaily):"—"}</p>
                   <div class="progress-track" role="progressbar" aria-label="Daily budget usage" aria-valuenow="${m}" aria-valuemin="0" aria-valuemax="100">
                     <div class="progress-fill" style="width: ${m}%"></div>
                   </div>
                   <p class="progress-pct">${a?`${m}% of daily budget used`:"—"}</p>
                   <p class="kpi-sub">${a?`of ${A(a.daily_limit)} · ${xe()}`:"—"}</p>`}
          </article>

          <article class="card">
            <p class="kpi-label">Status &amp; Settled Volume</p>
            ${e.loadingPolicy?'<div class="skeleton"></div>':a?`<div style="margin-bottom: 6px;">${I}</div>
                     <p class="kpi-sub mono nowrap">${a.tx_count.toString()} settled tx · ${A(a.total_spent)}</p>`:'<p class="kpi-value">—</p>'}
          </article>
        </section>

        <div class="two-col">
          <section class="card" aria-label="Policy configuration and roles" aria-busy="${e.loadingPolicy}">
            <div class="section-head">
              <div>
                <h2 class="section-title">On-Chain Policy Guardrails</h2>
                <p class="section-desc">Live state read from Soroban contract storage</p>
              </div>
              ${a?`<div class="action-stack">
                      <button
                        type="button"
                        class="btn btn-secondary"
                        id="toggle-pause-btn"
                        ${g?"":"disabled"}
                      >
                        ${a.paused?"Resume Policy":"Emergency Pause"}
                      </button>
                      ${h?"":'<span class="disabled-reason">Connect policy owner Freighter wallet to toggle</span>'}
                    </div>`:""}
            </div>

            ${e.loadingPolicy?'<div class="skeleton" style="height: 120px;"></div>':a?`<div class="detail-list">
                      <div class="detail-row">
                        <span class="detail-key">Owner Address</span>
                        <span class="detail-val mono">
                          <a href="${T(a.owner)}" target="_blank" rel="noreferrer">${b(a.owner)} ↗</a>
                        </span>
                      </div>
                      <div class="detail-row">
                        <span class="detail-key">Delegated AI Agent</span>
                        <span class="detail-val mono">
                          <a href="${T(a.agent)}" target="_blank" rel="noreferrer">${b(a.agent)} ↗</a>
                        </span>
                      </div>
                      <div class="detail-row">
                        <span class="detail-key">SEP-41 Asset</span>
                        <span class="detail-val mono">
                          <a href="${T(a.token)}" target="_blank" rel="noreferrer">${ye(a.token)} ↗</a>
                        </span>
                      </div>
                      <div class="detail-row">
                        <span class="detail-key">Policy Expiration</span>
                        <span class="detail-val">${D(a.expires_at)}</span>
                      </div>
                      <div class="detail-row">
                        <span class="detail-key">Created At</span>
                        <span class="detail-val">${D(a.created_at)}</span>
                      </div>
                    </div>`:e.policyError?'<div class="empty-state">Could not load guardrails for this policy ID. Retry above or switch to Policy #1 (Showcase).</div>':'<div class="empty-state">Select a valid Policy ID above to inspect its on-chain configuration.</div>'}
          </section>

          <section class="card" aria-label="Merchant allowlist inspector">
            <div class="section-head">
              <div>
                <h2 class="section-title">Merchant Allowlist Check</h2>
                <p class="section-desc">Verify on-chain whether a payee is permitted for Policy #${e.policyId}</p>
              </div>
            </div>

            <form class="inline-form" id="merchant-check-form">
              <input
                id="merchant-input"
                class="input mono"
                type="text"
                placeholder="Stellar G... merchant address"
                value="${u(e.merchantInput)}"
                aria-label="Merchant Stellar public key"
              />
              <button type="submit" class="btn btn-primary" id="merchant-check-btn" ${e.checkingMerchant?"disabled":""}>
                ${e.checkingMerchant?"Checking...":"Check"}
              </button>
              <button type="button" class="btn btn-secondary" id="copy-merchant-btn" ${e.merchantInput.trim()?"":"disabled"}>
                ${e.copiedKey==="merchant"?"Copied":"Copy"}
              </button>
            </form>

            <div class="sample-pills">
              ${O.map((r,$)=>`
                <button type="button" class="pill-btn" data-sample-merchant="${$}">
                  ${u(r.label)}
                </button>`).join("")}
            </div>

            ${e.merchantError?`<div class="alert alert-error" role="alert">${u(e.merchantError)}</div>`:e.merchantResult?`<div class="result-box ${e.merchantResult.allowed?"result-ok":"result-bad"}">
                      <strong>${e.merchantResult.allowed?"ALLOWLISTED":"BLOCKED"}</strong>
                      <span class="mono">${b(e.merchantResult.address)}</span>
                      <span>${e.merchantResult.allowed?"is approved to receive x402 payments from Policy #"+e.policyId:"is NOT allowlisted for Policy #"+e.policyId+" (on-chain pay_x402 reverts with MerchantNotAllowed)."}</span>
                    </div>`:'<p class="kpi-sub" style="margin-top: 10px;">Pick a sample payee above or paste any Stellar G... address to query <code>is_merchant_allowed</code> live.</p>'}
          </section>
        </div>

        <section class="card owner-studio" aria-label="Owner Vault Studio">
          <div class="section-head">
            <div>
              <h2 class="section-title">Owner Vault Studio (Freighter or CLI)</h2>
              <p class="section-desc">Create new vaults, fund balances, adjust caps, and manage merchants directly on Stellar Testnet</p>
            </div>
            <span class="chip ${e.walletAddress?"chip-green":"chip-neutral"}">
              ${e.walletAddress?"Freighter Connected":"Read-Only Preview"}
            </span>
          </div>

          <div class="studio-tabs" role="group" aria-label="Owner actions">
            ${[["create","Create Policy"],["deposit","Fund Vault"],["limits","Configure Caps"],["merchant","Allowlist Merchant"],["rotate","Rotate Agent"]].map(([r,$])=>`
              <button
                type="button"
                id="studio-tab-${r}"
                aria-pressed="${e.studioTab===r}"
                class="tab-btn ${e.studioTab===r?"active":""}"
                data-studio-tab="${r}"
              >${$}</button>`).join("")}
          </div>

          ${Se(f,g)}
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
              value="${e.receiptPolicyId}"
              aria-label="Receipt Policy ID"
            />
            <input
              id="nonce-input"
              class="input mono"
              type="text"
              placeholder="Paste 64-character hex x402 nonce (32 bytes)"
              value="${u(e.nonceInput)}"
              aria-label="64-character hex payment nonce"
            />
            <button type="submit" class="btn btn-primary" id="verify-receipt-btn" ${e.checkingReceipt?"disabled":""}>
              ${e.checkingReceipt?"Verifying...":"Verify On-Chain"}
            </button>
          </form>

          ${e.receiptError?`<div class="alert alert-error" role="alert" style="margin-top: 10px;">${u(e.receiptError)}</div>`:e.receiptResult===null?`<div class="result-box result-bad" style="margin-top: 10px;">
                    <strong>NO RECEIPT FOUND</strong> — No on-chain PaymentReceipt exists for Policy #${e.receiptPolicyId} with that nonce.
                  </div>`:e.receiptResult?`<div class="result-box result-ok" style="margin-top: 10px;">
                      <strong>VERIFIED ON-CHAIN RECEIPT</strong> · Policy #${e.receiptResult.policy_id.toString()} · ${A(e.receiptResult.amount)} paid to
                      <a class="mono" href="${T(e.receiptResult.merchant)}" target="_blank" rel="noreferrer">${b(e.receiptResult.merchant)} ↗</a>
                      by agent <span class="mono">${b(e.receiptResult.agent)}</span>
                      at ${D(e.receiptResult.paid_at)}.
                    </div>`:'<p class="kpi-sub" style="margin-top: 10px;">Click <strong>Use sample receipt</strong> to verify a real Policy #1 x402 settlement on-chain right now.</p>'}
        </section>

        <section class="card" style="margin-top: 16px;" aria-label="Recent settled x402 payments" aria-busy="${e.loadingSettlements}">
          <div class="section-head">
            <div>
              <h2 class="section-title">Recent Settled x402 Payments</h2>
              <p class="section-desc">Live Soroban <code>X402PaymentEvent</code> stream merged with verified Testnet transactions</p>
            </div>
            <button type="button" class="btn btn-secondary btn-xs" id="refresh-settlements-btn">Refresh</button>
          </div>

          ${e.loadingSettlements?'<div class="skeleton" style="height: 110px;"></div>':`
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
                    ${e.settlements.map(r=>`
                      <tr>
                        <td class="mono"><button type="button" class="policy-link-btn" data-jump-policy="${u(r.policyId)}">#${u(r.policyId)}</button></td>
                        <td class="mono">${u(r.amountXlm)}</td>
                        <td class="mono">
                          <a href="${T(r.merchant)}" target="_blank" rel="noreferrer">${b(r.merchant)} ↗</a>
                        </td>
                        <td class="mono">
                          <a href="${J(r.txHash)}" target="_blank" rel="noreferrer">${b(r.txHash)} ↗</a>
                        </td>
                        <td class="mono">${u(r.timestamp.replace("T"," ").replace("Z"," UTC"))}</td>
                      </tr>`).join("")}
                  </tbody>
                </table>
              </div>

              <div class="settlement-cards">
                ${e.settlements.map(r=>`
                  <article class="settlement-card">
                    <div class="settlement-card-top">
                      <button type="button" class="policy-link-btn mono" data-jump-policy="${u(r.policyId)}">Policy #${u(r.policyId)}</button>
                      <strong class="mono">${u(r.amountXlm)}</strong>
                    </div>
                    <div class="settlement-card-row">
                      <span class="detail-key">Merchant</span>
                      <a class="mono" href="${T(r.merchant)}" target="_blank" rel="noreferrer">${b(r.merchant)} ↗</a>
                    </div>
                    <div class="settlement-card-row">
                      <span class="detail-key">Transaction</span>
                      <a class="mono" href="${J(r.txHash)}" target="_blank" rel="noreferrer">${b(r.txHash)} ↗</a>
                    </div>
                    <div class="settlement-card-row">
                      <span class="detail-key">Settled</span>
                      <span class="mono">${u(r.timestamp.replace("T"," ").replace("Z"," UTC"))}</span>
                    </div>
                  </article>`).join("")}
              </div>`}
        </section>
      </main>
    </div>
  `,ke(),i){const r=document.getElementById(i);if(r&&(r.focus(),r instanceof HTMLInputElement&&l!==null&&o!==null))try{r.setSelectionRange(l,o)}catch{}}}function Se(t,n){return e.studioTab==="create"?`
      <form id="studio-create-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-agent-input">Delegated Agent Public Key (G...)</label>
            <input id="studio-agent-input" class="input mono" type="text" placeholder="G..." value="${u(e.createAgent)}" required />
          </div>
          <div class="field-group">
            <label for="studio-merchant-input">Initial Allowlisted Merchant (optional G...)</label>
            <input id="studio-merchant-input" class="input mono" type="text" placeholder="G..." value="${u(e.createMerchant)}" />
          </div>
          <div class="field-group">
            <label for="studio-pertx-input">Per-Tx Cap (XLM)</label>
            <input id="studio-pertx-input" class="input mono" type="number" step="0.1" min="0.1" value="${u(e.createPerTx)}" required />
          </div>
          <div class="field-group">
            <label for="studio-daily-input">Daily Budget Cap (XLM, resets UTC midnight)</label>
            <input id="studio-daily-input" class="input mono" type="number" step="0.1" min="0.1" value="${u(e.createDaily)}" required />
          </div>
          <div class="field-group">
            <label for="studio-deposit-input">Initial Deposit (XLM)</label>
            <input id="studio-deposit-input" class="input mono" type="number" step="0.1" min="0" value="${u(e.createDeposit)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-create-submit" ${t?"":"disabled"}>Create &amp; Fund Policy</button>
          ${e.walletAddress?"":'<span class="disabled-reason">Connect Freighter wallet to sign &amp; submit, or use CLI below</span>'}
        </div>
        <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- create-policy --agent &lt;AGENT_G...&gt; --per-tx ${u(e.createPerTx)} --daily ${u(e.createDaily)} --deposit ${u(e.createDeposit)} --merchant &lt;MERCHANT_G...&gt;</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${e.copiedKey==="cli"?"Copied":"Copy CLI"}</button></div>
      </form>`:e.studioTab==="deposit"?`
      <form id="studio-deposit-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-deposit-amt">Deposit Amount into Policy #${e.policyId} (XLM)</label>
            <input id="studio-deposit-amt" class="input mono" type="number" step="0.1" min="0.1" value="${u(e.depositAmount)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-deposit-submit" ${n?"":"disabled"}>Deposit to Policy #${e.policyId}</button>
          ${n?"":'<span class="disabled-reason">Connect Policy #'+e.policyId+" owner Freighter wallet to deposit</span>"}
        </div>
        <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- deposit --policy ${e.policyId} --amount ${u(e.depositAmount)}</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${e.copiedKey==="cli"?"Copied":"Copy CLI"}</button></div>
      </form>`:e.studioTab==="limits"?`
      <form id="studio-limits-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-upd-pertx">New Per-Tx Cap (XLM)</label>
            <input id="studio-upd-pertx" class="input mono" type="number" step="0.1" min="0.1" value="${u(e.updatePerTx)}" required />
          </div>
          <div class="field-group">
            <label for="studio-upd-daily">New Daily Cap (XLM, resets UTC midnight)</label>
            <input id="studio-upd-daily" class="input mono" type="number" step="0.1" min="0.1" value="${u(e.updateDaily)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-limits-submit" ${n?"":"disabled"}>Update Policy #${e.policyId} Caps</button>
          ${n?"":'<span class="disabled-reason">Connect Policy #'+e.policyId+" owner Freighter wallet to update caps</span>"}
        </div>
      </form>`:e.studioTab==="rotate"?`
      <form id="studio-rotate-form">
        <div class="studio-grid">
          <div class="field-group">
            <label for="studio-rotate-agent">New Delegated Agent Public Key (G...)</label>
            <input id="studio-rotate-agent" class="input mono" type="text" placeholder="G..." value="${u(e.rotateAgentAddr)}" required />
          </div>
        </div>
        <div class="alert-row">
          <button type="submit" class="btn btn-primary" id="studio-rotate-submit" ${n?"":"disabled"}>Rotate Agent on Policy #${e.policyId}</button>
          ${n?"":'<span class="disabled-reason">Connect Policy #'+e.policyId+" owner Freighter / Varial wallet to rotate agent</span>"}
        </div>
        <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- rotate-agent --policy ${e.policyId} --new-agent &lt;NEW_AGENT_G...&gt;</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${e.copiedKey==="cli"?"Copied":"Copy CLI"}</button></div>
      </form>`:`
    <form id="studio-merchant-form">
      <div class="studio-grid">
        <div class="field-group">
          <label for="studio-owner-merchant">Merchant Stellar Public Key (G...)</label>
          <input id="studio-owner-merchant" class="input mono" type="text" placeholder="G..." value="${u(e.ownerMerchantAddr)}" required />
        </div>
      </div>
      <div class="alert-row">
        <div style="display: flex; gap: 8px;">
          <button type="submit" class="btn btn-primary" id="studio-merchant-allow" ${n?"":"disabled"}>Allowlist Merchant</button>
          <button type="button" class="btn btn-secondary" id="studio-merchant-revoke" ${n?"":"disabled"}>Revoke Merchant</button>
        </div>
        ${n?"":'<span class="disabled-reason">Connect Policy #'+e.policyId+" owner Freighter wallet to edit allowlist</span>"}
      </div>
      <div class="cli-box"><pre class="mono" id="studio-cli-text">npm run cli -- allow-merchant --policy ${e.policyId} --merchant &lt;MERCHANT_G...&gt;</pre><button type="button" class="cli-copy-btn" id="copy-studio-cli-btn">${e.copiedKey==="cli"?"Copied":"Copy CLI"}</button></div>
    </form>`}function ke(){var o,a,m,h,f,g,I,r,$,G,K,X,V,H,q,Z;(o=document.getElementById("connect-wallet-btn"))==null||o.addEventListener("click",async()=>{try{const s=await ge();e.walletAddress=s,e.walletNotice={kind:"success",text:`Connected Freighter wallet ${b(s)}. Owner actions are enabled for policies you own.`}}catch(s){e.walletNotice={kind:"info",text:s instanceof Error?s.message:String(s)}}p()}),document.querySelectorAll("[data-policy-id]").forEach(s=>{s.addEventListener("click",()=>{const c=Number(s.dataset.policyId);Number.isInteger(c)&&c>=1&&w(c)})}),(a=document.getElementById("policy-lookup-form"))==null||a.addEventListener("submit",s=>{s.preventDefault();const c=document.getElementById("policy-id-input"),d=Number((c==null?void 0:c.value)??1);Number.isInteger(d)&&d>=1&&w(d)}),(m=document.getElementById("retry-policy-btn"))==null||m.addEventListener("click",()=>{w(e.policyId)}),(h=document.getElementById("toggle-pause-btn"))==null||h.addEventListener("click",async()=>{if(!(!e.walletAddress||!e.policy)){e.submittingOwnerAction=!0,p();try{const s=!e.policy.paused,c=await we(e.walletAddress,e.policy.id,s);e.walletNotice={kind:"success",text:`Submitted ${s?"pause":"resume"} transaction (${b(c)}). Reloading policy...`},setTimeout(()=>void w(e.policyId),3500)}catch(s){e.walletNotice={kind:"error",text:E(s,"Pause toggle")}}finally{e.submittingOwnerAction=!1,p()}}});const t=document.getElementById("merchant-input");t==null||t.addEventListener("input",()=>{e.merchantInput=t.value}),(f=document.getElementById("copy-merchant-btn"))==null||f.addEventListener("click",()=>{Y("merchant",e.merchantInput.trim())}),document.querySelectorAll("[data-sample-merchant]").forEach(s=>{s.addEventListener("click",()=>{const c=Number(s.dataset.sampleMerchant),d=O[c];d&&(e.merchantInput=d.address,e.merchantResult=null,e.merchantError=null,p())})}),(g=document.getElementById("merchant-check-form"))==null||g.addEventListener("submit",async s=>{s.preventDefault();const c=e.merchantInput.trim();if(c){e.checkingMerchant=!0,e.merchantError=null,e.merchantResult=null,p();try{const d=await se(BigInt(e.policyId),c);e.merchantResult={address:c,allowed:d}}catch(d){e.merchantError=E(d,"Merchant check")}finally{e.checkingMerchant=!1,p()}}}),document.querySelectorAll("[data-studio-tab]").forEach(s=>{s.addEventListener("click",()=>{const c=s.dataset.studioTab;c&&(e.studioTab=c,p())})}),(I=document.getElementById("studio-create-form"))==null||I.addEventListener("submit",async s=>{var c,d,k,W,Q;if(s.preventDefault(),!!e.walletAddress){e.createAgent=((c=document.getElementById("studio-agent-input"))==null?void 0:c.value)??"",e.createMerchant=((d=document.getElementById("studio-merchant-input"))==null?void 0:d.value)??"",e.createPerTx=((k=document.getElementById("studio-pertx-input"))==null?void 0:k.value)??"2.0",e.createDaily=((W=document.getElementById("studio-daily-input"))==null?void 0:W.value)??"5.0",e.createDeposit=((Q=document.getElementById("studio-deposit-input"))==null?void 0:Q.value)??"10.0",e.submittingOwnerAction=!0,p();try{const B=await Ee({ownerAddress:e.walletAddress,agentAddress:e.createAgent,perTxStroops:C(e.createPerTx),dailyStroops:C(e.createDaily),depositStroops:C(e.createDeposit),merchantAddress:e.createMerchant});e.walletNotice={kind:"success",text:`Policy created! Tx: ${b(B)}`}}catch(B){e.walletNotice={kind:"error",text:E(B,"Create policy")}}finally{e.submittingOwnerAction=!1,p()}}}),(r=document.getElementById("studio-deposit-form"))==null||r.addEventListener("submit",async s=>{var c;if(s.preventDefault(),!(!e.walletAddress||!e.policy)){e.depositAmount=((c=document.getElementById("studio-deposit-amt"))==null?void 0:c.value)??"5.0",e.submittingOwnerAction=!0,p();try{const d=await $e(e.walletAddress,e.policy.id,C(e.depositAmount));e.walletNotice={kind:"success",text:`Deposit submitted! Tx: ${b(d)}`},setTimeout(()=>void w(e.policyId),3500)}catch(d){e.walletNotice={kind:"error",text:E(d,"Deposit")}}finally{e.submittingOwnerAction=!1,p()}}}),($=document.getElementById("studio-limits-form"))==null||$.addEventListener("submit",async s=>{var c,d;if(s.preventDefault(),!(!e.walletAddress||!e.policy)){e.updatePerTx=((c=document.getElementById("studio-upd-pertx"))==null?void 0:c.value)??"2.0",e.updateDaily=((d=document.getElementById("studio-upd-daily"))==null?void 0:d.value)??"5.0",e.submittingOwnerAction=!0,p();try{const k=await Ie(e.walletAddress,e.policy.id,C(e.updatePerTx),C(e.updateDaily));e.walletNotice={kind:"success",text:`Limits updated! Tx: ${b(k)}`},setTimeout(()=>void w(e.policyId),3500)}catch(k){e.walletNotice={kind:"error",text:E(k,"Update limits")}}finally{e.submittingOwnerAction=!1,p()}}});const n=async s=>{var c;if(!(!e.walletAddress||!e.policy)&&(e.ownerMerchantAddr=((c=document.getElementById("studio-owner-merchant"))==null?void 0:c.value)??"",!!e.ownerMerchantAddr.trim())){e.submittingOwnerAction=!0,p();try{const d=await Te(e.walletAddress,e.policy.id,e.ownerMerchantAddr,s);e.walletNotice={kind:"success",text:`Merchant ${s?"allowlisted":"revoked"}! Tx: ${b(d)}`}}catch(d){e.walletNotice={kind:"error",text:E(d,"Update merchant")}}finally{e.submittingOwnerAction=!1,p()}}};(G=document.getElementById("studio-merchant-form"))==null||G.addEventListener("submit",s=>{s.preventDefault(),n(!0)}),(K=document.getElementById("studio-merchant-revoke"))==null||K.addEventListener("click",()=>{n(!1)});const i=document.getElementById("receipt-policy-input");i==null||i.addEventListener("input",()=>{const s=Number(i.value);Number.isInteger(s)&&s>=1&&(e.receiptPolicyId=s)});const l=document.getElementById("nonce-input");l==null||l.addEventListener("input",()=>{e.nonceInput=l.value}),(X=document.getElementById("use-sample-receipt-btn"))==null||X.addEventListener("click",()=>{z(F.policyId,F.nonce)}),(V=document.getElementById("receipt-verify-form"))==null||V.addEventListener("submit",s=>{s.preventDefault();const c=e.nonceInput.trim();c&&z(e.receiptPolicyId,c)}),(H=document.getElementById("copy-studio-cli-btn"))==null||H.addEventListener("click",()=>{var c,d;const s=(d=(c=document.getElementById("studio-cli-text"))==null?void 0:c.textContent)==null?void 0:d.trim();s&&Y("cli",s)}),document.querySelectorAll("[data-jump-policy]").forEach(s=>{s.addEventListener("click",()=>{const c=Number(s.dataset.jumpPolicy);Number.isInteger(c)&&c>=1&&(w(c),window.scrollTo({top:0,behavior:"smooth"}))})}),(q=document.getElementById("studio-rotate-form"))==null||q.addEventListener("submit",async s=>{var c;if(s.preventDefault(),!(!e.walletAddress||!e.policy)&&(e.rotateAgentAddr=((c=document.getElementById("studio-rotate-agent"))==null?void 0:c.value)??"",!!e.rotateAgentAddr.trim())){e.submittingOwnerAction=!0,p();try{const d=await Ae(e.walletAddress,e.policy.id,e.rotateAgentAddr);e.walletNotice={kind:"success",text:`Agent rotated! Tx: ${b(d)}`},setTimeout(()=>void w(e.policyId),3500)}catch(d){e.walletNotice={kind:"error",text:E(d,"Rotate agent")}}finally{e.submittingOwnerAction=!1,p()}}}),(Z=document.getElementById("refresh-settlements-btn"))==null||Z.addEventListener("click",()=>{oe()})}p();w(1);oe();
