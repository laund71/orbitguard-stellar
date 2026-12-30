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
    assert_eq!(f.vault.version(), 1);
    assert!(f.vault.is_merchant_allowed(&policy_id, &f.merchant));
    assert!(!f.vault.is_merchant_allowed(&policy_id, &f.untrusted));

    let n1 = nonce(&f.env, 1);
    let receipt = f.vault.pay_x402(&policy_id, &f.merchant, &5_000_000, &n1);
    assert_eq!(receipt.policy_id, 1);
    assert_eq!(receipt.amount, 5_000_000);
    assert_eq!(receipt.merchant, f.merchant);
    assert_eq!(f.token.balance(&f.merchant), 5_000_000);

    let stored = f.vault.get_receipt(&n1).expect("receipt stored");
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
