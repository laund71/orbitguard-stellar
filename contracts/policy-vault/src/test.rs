use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, BytesN, Env,
};

struct Fixture<'a> {
    env: Env,
    vault: OrbitGuardPolicyVaultClient<'a>,
    token: TokenClient<'a>,
    token_id: Address,
    owner: Address,
    agent: Address,
    merchant: Address,
    untrusted: Address,
}

fn setup<'a>() -> Fixture<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_767_000_000;
    });

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_sac = StellarAssetClient::new(&env, &token_id);
    let token = TokenClient::new(&env, &token_id);

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);
    let untrusted = Address::generate(&env);

    token_sac.mint(&owner, &100_000_000); // 10 XLM (7 decimals)

    let contract_id = env.register(OrbitGuardPolicyVault, ());
    let vault = OrbitGuardPolicyVaultClient::new(&env, &contract_id);

    Fixture {
        env,
        vault,
        token,
        token_id,
        owner,
        agent,
        merchant,
        untrusted,
    }
}

fn nonce(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

#[test]
fn happy_path_create_and_pay_x402() {
    let f = setup();
    let merchants = vec![&f.env, f.merchant.clone()];
    let policy_id = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &20_000_000, // 2 XLM per tx
        &50_000_000, // 5 XLM daily
        &60_000_000, // 6 XLM initial deposit
        &0,
        &merchants,
    );
    assert_eq!(policy_id, 1);
    assert_eq!(f.vault.version(), 3);
    assert!(f.vault.is_merchant_allowed(&policy_id, &f.merchant));
    assert!(!f.vault.is_merchant_allowed(&policy_id, &f.untrusted));

    let n1 = nonce(&f.env, 1);
    let receipt = f.vault.pay_x402(&policy_id, &f.merchant, &5_000_000, &n1);
    assert_eq!(receipt.policy_id, 1);
    assert_eq!(receipt.amount, 5_000_000);
    assert_eq!(receipt.merchant, f.merchant);
    assert_eq!(f.token.balance(&f.merchant), 5_000_000);

    let stored = f
        .vault
        .get_receipt(&policy_id, &n1)
        .expect("receipt stored");
    assert_eq!(stored, receipt);

    let policy = f.vault.get_policy(&policy_id);
    assert_eq!(policy.balance, 55_000_000);
    assert_eq!(policy.daily_spent, 5_000_000);
    assert_eq!(policy.total_spent, 5_000_000);
    assert_eq!(policy.tx_count, 1);
    assert_eq!(f.vault.remaining_daily_budget(&policy_id), 45_000_000);
}

#[test]
fn blocks_replay_nonce() {
    let f = setup();
    let policy_id = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &20_000_000,
        &50_000_000,
        &60_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    let n = nonce(&f.env, 42);
    f.vault.pay_x402(&policy_id, &f.merchant, &5_000_000, &n);
    let res = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &5_000_000, &n);
    assert_eq!(res, Err(Ok(VaultError::NonceAlreadyUsed)));
}

#[test]
fn blocks_unapproved_merchant_and_supports_revocation() {
    let f = setup();
    let policy_id = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &20_000_000,
        &50_000_000,
        &60_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    let res = f
        .vault
        .try_pay_x402(&policy_id, &f.untrusted, &5_000_000, &nonce(&f.env, 2));
    assert_eq!(res, Err(Ok(VaultError::MerchantNotAllowed)));

    // Revoke previously approved merchant
    f.vault.set_merchant(&policy_id, &f.merchant, &false);
    let res2 = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &5_000_000, &nonce(&f.env, 3));
    assert_eq!(res2, Err(Ok(VaultError::MerchantNotAllowed)));
}

#[test]
fn enforces_per_tx_and_daily_limits_with_utc_rollover() {
    let f = setup();
    let policy_id = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000, // 1 XLM per tx
        &15_000_000, // 1.5 XLM daily
        &50_000_000, // 5 XLM balance
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    // Exceeds per-tx cap
    let over_tx = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &10_000_001, &nonce(&f.env, 10));
    assert_eq!(over_tx, Err(Ok(VaultError::ExceedsPerTxLimit)));

    // 1.0 XLM ok
    f.vault
        .pay_x402(&policy_id, &f.merchant, &10_000_000, &nonce(&f.env, 11));

    // +0.6 XLM exceeds 1.5 XLM daily cap
    let over_daily = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &6_000_000, &nonce(&f.env, 12));
    assert_eq!(over_daily, Err(Ok(VaultError::ExceedsDailyLimit)));

    // Advance ledger by 1 UTC day -> daily budget resets!
    f.env.ledger().with_mut(|li| {
        li.timestamp += SECONDS_PER_DAY;
    });
    assert_eq!(f.vault.remaining_daily_budget(&policy_id), 15_000_000);

    f.vault
        .pay_x402(&policy_id, &f.merchant, &10_000_000, &nonce(&f.env, 13));
    assert_eq!(f.vault.remaining_daily_budget(&policy_id), 5_000_000);
}

#[test]
fn enforces_pause_expiry_and_owner_deposit_withdraw() {
    let f = setup();
    let now = f.env.ledger().timestamp();
    let policy_id = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &30_000_000,
        &10_000_000,
        &(now + 3_600),
        &vec![&f.env, f.merchant.clone()],
    );

    // Pause blocks payments
    f.vault.set_paused(&policy_id, &true);
    let paused_res = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &1_000_000, &nonce(&f.env, 20));
    assert_eq!(paused_res, Err(Ok(VaultError::PolicyPaused)));

    // Unpause resumes payments
    f.vault.set_paused(&policy_id, &false);
    f.vault
        .pay_x402(&policy_id, &f.merchant, &4_000_000, &nonce(&f.env, 21));

    // Owner deposits +10 XLM and withdraws 12 XLM
    let new_bal = f.vault.deposit(&policy_id, &10_000_000);
    assert_eq!(new_bal, 16_000_000);
    let after_wd = f.vault.withdraw(&policy_id, &12_000_000, &f.owner);
    assert_eq!(after_wd, 4_000_000);

    // Insufficient vault balance check
    let low_bal = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &5_000_000, &nonce(&f.env, 22));
    assert_eq!(low_bal, Err(Ok(VaultError::InsufficientVaultBalance)));

    // Expiry blocks payments
    f.env.ledger().with_mut(|li| {
        li.timestamp = now + 3_601;
    });
    let expired_res = f
        .vault
        .try_pay_x402(&policy_id, &f.merchant, &1_000_000, &nonce(&f.env, 23));
    assert_eq!(expired_res, Err(Ok(VaultError::PolicyExpired)));
}

#[test]
fn validates_invalid_limits_and_update_limits() {
    let f = setup();
    let bad = f.vault.try_create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &50_000_000,
        &10_000_000, // daily < per_tx -> invalid
        &10_000_000,
        &0,
        &vec![&f.env],
    );
    assert_eq!(bad, Err(Ok(VaultError::InvalidLimits)));

    let policy_id = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );
    f.vault
        .update_limits(&policy_id, &15_000_000, &30_000_000, &0);
    let p = f.vault.get_policy(&policy_id);
    assert_eq!(p.per_tx_limit, 15_000_000);
    assert_eq!(p.daily_limit, 30_000_000);
}

#[test]
fn isolates_multiple_policies_independently() {
    let f = setup();
    let agent2 = Address::generate(&f.env);

    let p1 = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );
    let p2 = f.vault.create_policy(
        &f.owner,
        &agent2,
        &f.token_id,
        &5_000_000,
        &10_000_000,
        &10_000_000,
        &0,
        &vec![&f.env, f.untrusted.clone()],
    );
    assert_eq!(p1, 1);
    assert_eq!(p2, 2);

    // Pausing p1 does not affect p2
    f.vault.set_paused(&p1, &true);
    let r2 = f
        .vault
        .pay_x402(&p2, &f.untrusted, &5_000_000, &nonce(&f.env, 77));
    assert_eq!(r2.policy_id, 2);
    assert_eq!(f.vault.get_policy(&p1).balance, 20_000_000);
    assert_eq!(f.vault.get_policy(&p2).balance, 5_000_000);
}

#[test]
#[should_panic]
fn rejects_unauthorized_agent_payment_without_auth() {
    let env = Env::default();
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_sac = StellarAssetClient::new(&env, &token_id);

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);

    env.mock_all_auths();
    token_sac.mint(&owner, &50_000_000);
    let contract_id = env.register(OrbitGuardPolicyVault, ());
    let vault = OrbitGuardPolicyVaultClient::new(&env, &contract_id);
    let policy_id = vault.create_policy(
        &owner,
        &agent,
        &token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &0,
        &vec![&env, merchant.clone()],
    );

    // Clear mocked auths so agent.require_auth() must fail
    env.set_auths(&[]);
    vault.pay_x402(&policy_id, &merchant, &5_000_000, &nonce(&env, 99));
}

#[test]
fn rejects_zero_and_negative_amounts_everywhere() {
    let f = setup();

    // Zero or negative limits
    assert_eq!(
        f.vault.try_create_policy(
            &f.owner,
            &f.agent,
            &f.token_id,
            &0,
            &10_000_000,
            &10_000_000,
            &0,
            &vec![&f.env],
        ),
        Err(Ok(VaultError::InvalidLimits))
    );
    assert_eq!(
        f.vault.try_create_policy(
            &f.owner,
            &f.agent,
            &f.token_id,
            &-1,
            &10_000_000,
            &10_000_000,
            &0,
            &vec![&f.env],
        ),
        Err(Ok(VaultError::InvalidLimits))
    );
    // Negative initial deposit
    assert_eq!(
        f.vault.try_create_policy(
            &f.owner,
            &f.agent,
            &f.token_id,
            &10_000_000,
            &20_000_000,
            &-5,
            &0,
            &vec![&f.env],
        ),
        Err(Ok(VaultError::InvalidAmount))
    );

    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &10_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    assert_eq!(
        f.vault.try_deposit(&pid, &0),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        f.vault.try_deposit(&pid, &-100),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        f.vault.try_withdraw(&pid, &0, &f.owner),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        f.vault.try_withdraw(&pid, &-100, &f.owner),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        f.vault
            .try_pay_x402(&pid, &f.merchant, &0, &nonce(&f.env, 101)),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        f.vault
            .try_pay_x402(&pid, &f.merchant, &-1, &nonce(&f.env, 102)),
        Err(Ok(VaultError::InvalidAmount))
    );
}

#[test]
fn allows_exact_per_tx_and_daily_cap_boundaries() {
    let f = setup();
    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000, // exact per-tx cap
        &20_000_000, // exact daily cap (2x per-tx)
        &50_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    // Exact per-tx cap succeeds
    f.vault
        .pay_x402(&pid, &f.merchant, &10_000_000, &nonce(&f.env, 103));
    assert_eq!(f.vault.remaining_daily_budget(&pid), 10_000_000);

    // Second exact per-tx cap hits exact daily cap
    f.vault
        .pay_x402(&pid, &f.merchant, &10_000_000, &nonce(&f.env, 104));
    assert_eq!(f.vault.remaining_daily_budget(&pid), 0);

    // Even 1 stroop more is blocked by daily cap
    assert_eq!(
        f.vault
            .try_pay_x402(&pid, &f.merchant, &1, &nonce(&f.env, 105)),
        Err(Ok(VaultError::ExceedsDailyLimit))
    );
}

#[test]
fn enforces_exact_utc_day_rollover_boundary() {
    let f = setup();
    // Start at exact UTC day boundary
    let day_start = (f.env.ledger().timestamp() / SECONDS_PER_DAY) * SECONDS_PER_DAY;
    f.env.ledger().with_mut(|li| li.timestamp = day_start);

    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &10_000_000,
        &30_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    f.vault
        .pay_x402(&pid, &f.merchant, &10_000_000, &nonce(&f.env, 106));

    // Last second of the same UTC day: still blocked
    f.env
        .ledger()
        .with_mut(|li| li.timestamp = day_start + SECONDS_PER_DAY - 1);
    assert_eq!(f.vault.remaining_daily_budget(&pid), 0);
    assert_eq!(
        f.vault
            .try_pay_x402(&pid, &f.merchant, &1, &nonce(&f.env, 107)),
        Err(Ok(VaultError::ExceedsDailyLimit))
    );

    // Exact first second of next UTC day: resets cleanly
    f.env
        .ledger()
        .with_mut(|li| li.timestamp = day_start + SECONDS_PER_DAY);
    assert_eq!(f.vault.remaining_daily_budget(&pid), 10_000_000);
    f.vault
        .pay_x402(&pid, &f.merchant, &10_000_000, &nonce(&f.env, 108));
}

#[test]
fn enforces_exact_expiry_boundary() {
    let f = setup();
    let now = f.env.ledger().timestamp();
    let expires_at = now + 500;
    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &expires_at,
        &vec![&f.env, f.merchant.clone()],
    );

    // At exact expires_at timestamp: still valid (now <= expires_at)
    f.env.ledger().with_mut(|li| li.timestamp = expires_at);
    f.vault
        .pay_x402(&pid, &f.merchant, &5_000_000, &nonce(&f.env, 109));

    // One second past expires_at: expired
    f.env.ledger().with_mut(|li| li.timestamp = expires_at + 1);
    assert_eq!(
        f.vault
            .try_pay_x402(&pid, &f.merchant, &1_000_000, &nonce(&f.env, 110)),
        Err(Ok(VaultError::PolicyExpired))
    );
}

#[test]
fn handles_merchant_revocation_and_reapproval_mid_day() {
    let f = setup();
    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &15_000_000,
        &30_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    f.vault
        .pay_x402(&pid, &f.merchant, &6_000_000, &nonce(&f.env, 111));
    f.vault.set_merchant(&pid, &f.merchant, &false);
    assert!(!f.vault.is_merchant_allowed(&pid, &f.merchant));
    assert_eq!(
        f.vault
            .try_pay_x402(&pid, &f.merchant, &1_000_000, &nonce(&f.env, 112)),
        Err(Ok(VaultError::MerchantNotAllowed))
    );

    // Re-approve mid-day: previous daily spend is still tracked
    f.vault.set_merchant(&pid, &f.merchant, &true);
    assert_eq!(f.vault.remaining_daily_budget(&pid), 9_000_000);
    f.vault
        .pay_x402(&pid, &f.merchant, &9_000_000, &nonce(&f.env, 113));
    assert_eq!(f.vault.remaining_daily_budget(&pid), 0);
}

#[test]
fn handles_double_pause_and_double_unpause_idempotently() {
    let f = setup();
    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    f.vault.set_paused(&pid, &true);
    f.vault.set_paused(&pid, &true);
    assert!(f.vault.get_policy(&pid).paused);

    f.vault.set_paused(&pid, &false);
    f.vault.set_paused(&pid, &false);
    assert!(!f.vault.get_policy(&pid).paused);

    f.vault
        .pay_x402(&pid, &f.merchant, &1_000_000, &nonce(&f.env, 114));
}

#[test]
fn rejects_withdrawal_exceeding_vault_balance() {
    let f = setup();
    let pid = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &10_000_000,
        &0,
        &vec![&f.env],
    );

    assert_eq!(
        f.vault.try_withdraw(&pid, &10_000_001, &f.owner),
        Err(Ok(VaultError::InsufficientVaultBalance))
    );
    assert_eq!(f.vault.get_policy(&pid).balance, 10_000_000);
}

#[test]
fn prevents_i128_overflow_on_large_limits_and_deposits() {
    let env = Env::default();
    env.mock_all_auths();
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_sac = StellarAssetClient::new(&env, &token_id);

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);

    token_sac.mint(&owner, &1_000_000);
    let contract_id = env.register(OrbitGuardPolicyVault, ());
    let vault = OrbitGuardPolicyVaultClient::new(&env, &contract_id);

    // Policy with i128::MAX limits is valid and must not panic on arithmetic
    let pid = vault.create_policy(
        &owner,
        &agent,
        &token_id,
        &i128::MAX,
        &i128::MAX,
        &1_000_000,
        &0,
        &vec![&env, merchant.clone()],
    );
    vault.pay_x402(&pid, &merchant, &500_000, &nonce(&env, 115));
    assert_eq!(vault.remaining_daily_budget(&pid), i128::MAX - 500_000);
    // Attempting to pay i128::MAX triggers checked_add overflow guard -> ExceedsDailyLimit
    assert_eq!(
        vault.try_pay_x402(&pid, &merchant, &i128::MAX, &nonce(&env, 116)),
        Err(Ok(VaultError::ExceedsDailyLimit))
    );
}

#[test]
fn isolates_multiple_policies_sharing_same_agent() {
    let f = setup();
    let p1 = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &10_000_000,
        &20_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );
    let p2 = f.vault.create_policy(
        &f.owner,
        &f.agent, // exact same agent address
        &f.token_id,
        &5_000_000,
        &15_000_000,
        &20_000_000,
        &0,
        &vec![&f.env, f.untrusted.clone()],
    );

    // Exhaust p1 daily cap; p2 remains completely unaffected
    f.vault
        .pay_x402(&p1, &f.merchant, &10_000_000, &nonce(&f.env, 117));
    assert_eq!(f.vault.remaining_daily_budget(&p1), 0);
    assert_eq!(f.vault.remaining_daily_budget(&p2), 15_000_000);

    // Merchant allowlists are isolated per policy even for the same agent
    assert_eq!(
        f.vault
            .try_pay_x402(&p2, &f.merchant, &1_000_000, &nonce(&f.env, 118)),
        Err(Ok(VaultError::MerchantNotAllowed))
    );
    f.vault
        .pay_x402(&p2, &f.untrusted, &5_000_000, &nonce(&f.env, 119));
    assert_eq!(f.vault.get_policy(&p2).balance, 15_000_000);
}

fn setup_no_auth_policy() -> (
    Env,
    OrbitGuardPolicyVaultClient<'static>,
    Address,
    Address,
    Address,
    u64,
) {
    let env = Env::default();
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_sac = StellarAssetClient::new(&env, &token_id);

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);

    env.mock_all_auths();
    token_sac.mint(&owner, &50_000_000);
    let contract_id = env.register(OrbitGuardPolicyVault, ());
    let vault = OrbitGuardPolicyVaultClient::new(&env, &contract_id);
    let pid = vault.create_policy(
        &owner,
        &agent,
        &token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &0,
        &vec![&env, merchant.clone()],
    );
    env.set_auths(&[]);
    (env, vault, owner, agent, merchant, pid)
}

#[test]
#[should_panic]
fn rejects_unauthorized_deposit_without_owner_auth() {
    let (_env, vault, _owner, _agent, _merchant, pid) = setup_no_auth_policy();
    vault.deposit(&pid, &1_000_000);
}

#[test]
#[should_panic]
fn rejects_unauthorized_withdraw_without_owner_auth() {
    let (_env, vault, owner, _agent, _merchant, pid) = setup_no_auth_policy();
    vault.withdraw(&pid, &1_000_000, &owner);
}

#[test]
#[should_panic]
fn rejects_unauthorized_set_merchant_without_owner_auth() {
    let (_env, vault, _owner, _agent, merchant, pid) = setup_no_auth_policy();
    vault.set_merchant(&pid, &merchant, &false);
}

#[test]
#[should_panic]
fn rejects_unauthorized_update_limits_without_owner_auth() {
    let (_env, vault, _owner, _agent, _merchant, pid) = setup_no_auth_policy();
    vault.update_limits(&pid, &5_000_000, &10_000_000, &0);
}

#[test]
#[should_panic]
fn rejects_unauthorized_set_paused_without_owner_auth() {
    let (_env, vault, _owner, _agent, _merchant, pid) = setup_no_auth_policy();
    vault.set_paused(&pid, &true);
}

fn create_std_policy(f: &Fixture) -> u64 {
    f.vault.create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &20_000_000,
        &50_000_000,
        &40_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    )
}

#[test]
fn receipts_are_isolated_per_policy_id_preventing_cross_policy_nonce_burn() {
    let f = setup();
    let pid1 = create_std_policy(&f);

    let owner2 = Address::generate(&f.env);
    let agent2 = Address::generate(&f.env);
    let sac = StellarAssetClient::new(&f.env, &f.token_id);
    sac.mint(&owner2, &50_000_000);
    let pid2 = f.vault.create_policy(
        &owner2,
        &agent2,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &20_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );

    let shared_nonce = nonce(&f.env, 77);
    let r1 = f
        .vault
        .pay_x402(&pid1, &f.merchant, &5_000_000, &shared_nonce);
    assert_eq!(r1.policy_id, pid1);

    // Same nonce on a different policy must succeed (no cross-policy DoS)
    let r2 = f
        .vault
        .pay_x402(&pid2, &f.merchant, &6_000_000, &shared_nonce);
    assert_eq!(r2.policy_id, pid2);
    assert_eq!(r2.amount, 6_000_000);

    // Both receipts are independently retrievable by (policy_id, nonce)
    assert_eq!(
        f.vault.get_receipt(&pid1, &shared_nonce).unwrap().amount,
        5_000_000
    );
    assert_eq!(
        f.vault.get_receipt(&pid2, &shared_nonce).unwrap().amount,
        6_000_000
    );

    // Same nonce replayed on the same policy is still rejected
    let replay = f
        .vault
        .try_pay_x402(&pid1, &f.merchant, &1_000_000, &shared_nonce);
    assert_eq!(replay, Err(Ok(VaultError::NonceAlreadyUsed)));
}

#[test]
fn rejects_vault_self_address_as_merchant_withdraw_dest_or_token() {
    let f = setup();
    let self_addr = f.vault.address.clone();

    let bad_create = f.vault.try_create_policy(
        &f.owner,
        &f.agent,
        &f.token_id,
        &10_000_000,
        &20_000_000,
        &10_000_000,
        &0,
        &vec![&f.env, self_addr.clone()],
    );
    assert_eq!(bad_create, Err(Ok(VaultError::InvalidAddress)));

    let bad_token = f.vault.try_create_policy(
        &f.owner,
        &f.agent,
        &self_addr,
        &10_000_000,
        &20_000_000,
        &0,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );
    assert_eq!(bad_token, Err(Ok(VaultError::InvalidAddress)));

    let pid = create_std_policy(&f);

    let bad_merchant = f.vault.try_set_merchant(&pid, &self_addr, &true);
    assert_eq!(bad_merchant, Err(Ok(VaultError::InvalidAddress)));

    let bad_withdraw = f.vault.try_withdraw(&pid, &1_000_000, &self_addr);
    assert_eq!(bad_withdraw, Err(Ok(VaultError::InvalidAddress)));

    let bad_pay = f
        .vault
        .try_pay_x402(&pid, &self_addr, &1_000_000, &nonce(&f.env, 88));
    assert_eq!(bad_pay, Err(Ok(VaultError::InvalidAddress)));
}

#[test]
fn token_allowlist_restricts_new_policies_to_configured_assets() {
    let f = setup();
    let admin = Address::generate(&f.env);

    let other_admin = Address::generate(&f.env);
    let other_sac = f.env.register_stellar_asset_contract_v2(other_admin);
    let other_token_id = other_sac.address();
    let other_token_client = StellarAssetClient::new(&f.env, &other_token_id);
    other_token_client.mint(&f.owner, &50_000_000);

    assert!(f.vault.is_token_allowed(&other_token_id));

    f.vault.init(&admin, &vec![&f.env, f.token_id.clone()]);
    assert!(f.vault.is_token_allowed(&f.token_id));
    assert!(!f.vault.is_token_allowed(&other_token_id));

    let reinit = f.vault.try_init(&admin, &vec![&f.env, f.token_id.clone()]);
    assert_eq!(reinit, Err(Ok(VaultError::AlreadyInitialized)));

    let rejected = f.vault.try_create_policy(
        &f.owner,
        &f.agent,
        &other_token_id,
        &10_000_000,
        &20_000_000,
        &10_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );
    assert_eq!(rejected, Err(Ok(VaultError::TokenNotAllowed)));

    let pid = create_std_policy(&f);
    assert_eq!(pid, 1);

    f.vault.set_allowed_token(&other_token_id, &true);
    assert!(f.vault.is_token_allowed(&other_token_id));
    let pid2 = f.vault.create_policy(
        &f.owner,
        &f.agent,
        &other_token_id,
        &10_000_000,
        &20_000_000,
        &10_000_000,
        &0,
        &vec![&f.env, f.merchant.clone()],
    );
    assert_eq!(pid2, 2);

    f.vault.set_allowed_token(&other_token_id, &false);
    assert!(!f.vault.is_token_allowed(&other_token_id));
}

#[test]
fn emits_events_for_deposit_withdraw_merchant_and_limit_updates() {
    use soroban_sdk::testutils::Events;

    let f = setup();
    let pid = create_std_policy(&f);

    f.vault.deposit(&pid, &5_000_000);
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.vault.address)
            .events()
            .len(),
        1,
        "deposit should emit DepositEvent"
    );

    f.vault.withdraw(&pid, &2_000_000, &f.owner);
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.vault.address)
            .events()
            .len(),
        1,
        "withdraw should emit WithdrawEvent"
    );

    let new_merchant = Address::generate(&f.env);
    f.vault.set_merchant(&pid, &new_merchant, &true);
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.vault.address)
            .events()
            .len(),
        1,
        "set_merchant should emit MerchantUpdatedEvent"
    );

    f.vault.update_limits(&pid, &15_000_000, &30_000_000, &0);
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.vault.address)
            .events()
            .len(),
        1,
        "update_limits should emit LimitsUpdatedEvent"
    );
}

#[test]
fn extends_ttls_on_pay_x402_owner_ops_and_extend_receipt_ttl() {
    let f = setup();
    let pid = create_std_policy(&f);
    let n = nonce(&f.env, 91);
    f.vault.pay_x402(&pid, &f.merchant, &5_000_000, &n);

    f.env.ledger().with_mut(|li| {
        li.sequence_number += 40_000;
    });
    f.vault.extend_receipt_ttl(&pid, &n);
    f.vault.deposit(&pid, &1_000_000);
    f.vault.set_merchant(&pid, &f.merchant, &true);
    f.vault.update_limits(&pid, &20_000_000, &50_000_000, &0);
    f.vault.set_paused(&pid, &false);

    let r = f
        .vault
        .get_receipt(&pid, &n)
        .expect("receipt still alive after TTL bump");
    assert_eq!(r.amount, 5_000_000);
}

#[test]
fn owner_can_rotate_agent_emits_event_and_rejects_self_address() {
    use soroban_sdk::testutils::Events;

    let f = setup();
    let pid = create_std_policy(&f);
    let new_agent = Address::generate(&f.env);

    // Reject vault's own address
    let bad = f.vault.try_rotate_agent(&pid, &f.vault.address);
    assert_eq!(bad, Err(Ok(VaultError::InvalidAddress)));

    // Owner rotates agent
    f.vault.rotate_agent(&pid, &new_agent);
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.vault.address)
            .events()
            .len(),
        1,
        "rotate_agent should emit AgentRotatedEvent"
    );

    let updated = f.vault.get_policy(&pid);
    assert_eq!(updated.agent, new_agent);

    // New agent can execute x402 payment and receipt records new_agent
    let n = nonce(&f.env, 99);
    let receipt = f.vault.pay_x402(&pid, &f.merchant, &5_000_000, &n);
    assert_eq!(receipt.agent, new_agent);
}

#[test]
#[should_panic]
fn rejects_unauthorized_rotate_agent_without_owner_auth() {
    let (env, vault, _owner, _agent, _merchant, pid) = setup_no_auth_policy();
    let attacker_agent = Address::generate(&env);
    vault.rotate_agent(&pid, &attacker_agent);
}
