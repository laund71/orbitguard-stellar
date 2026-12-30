#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Vec,
};

const SECONDS_PER_DAY: u64 = 86_400;
const INSTANCE_TTL_THRESHOLD: u32 = 50_000;
const INSTANCE_TTL_BUMP: u32 = 200_000;
const PERSISTENT_TTL_THRESHOLD: u32 = 50_000;
const PERSISTENT_TTL_BUMP: u32 = 518_400; // ~30 days at ~5s ledgers

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    PolicyNotFound = 1,
    InvalidAmount = 2,
    InvalidLimits = 3,
    PolicyPaused = 4,
    PolicyExpired = 5,
    MerchantNotAllowed = 6,
    ExceedsPerTxLimit = 7,
    ExceedsDailyLimit = 8,
    InsufficientVaultBalance = 9,
    NonceAlreadyUsed = 10,
    InvalidAddress = 11,
    TokenNotAllowed = 12,
    AlreadyInitialized = 13,
    NotAdmin = 14,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    TokenRestrictionEnabled,
    AllowedToken(Address),
    NextPolicyId,
    Policy(u64),
    MerchantAllowed(u64, Address),
    Receipt(u64, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub id: u64,
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub balance: i128,
    pub per_tx_limit: i128,
    pub daily_limit: i128,
    pub daily_spent: i128,
    pub current_day: u64,
    pub total_spent: i128,
    pub tx_count: u64,
    pub expires_at: u64,
    pub paused: bool,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentReceipt {
    pub policy_id: u64,
    pub agent: Address,
    pub merchant: Address,
    pub token: Address,
    pub amount: i128,
    pub paid_at: u64,
    pub nonce: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCreatedEvent {
    #[topic]
    pub policy_id: u64,
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub per_tx_limit: i128,
    pub daily_limit: i128,
    pub initial_deposit: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositEvent {
    #[topic]
    pub policy_id: u64,
    pub owner: Address,
    pub token: Address,
    pub amount: i128,
    pub new_balance: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawEvent {
    #[topic]
    pub policy_id: u64,
    pub owner: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub new_balance: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantUpdatedEvent {
    #[topic]
    pub policy_id: u64,
    #[topic]
    pub merchant: Address,
    pub allowed: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LimitsUpdatedEvent {
    #[topic]
    pub policy_id: u64,
    pub per_tx_limit: i128,
    pub daily_limit: i128,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct X402PaymentEvent {
    #[topic]
    pub policy_id: u64,
    #[topic]
    pub merchant: Address,
    pub agent: Address,
    pub token: Address,
    pub amount: i128,
    pub nonce: BytesN<32>,
    pub paid_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyPauseEvent {
    #[topic]
    pub policy_id: u64,
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenAllowlistEvent {
    #[topic]
    pub token: Address,
    pub allowed: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentRotatedEvent {
    #[topic]
    pub policy_id: u64,
    pub old_agent: Address,
    pub new_agent: Address,
}

#[contract]
pub struct OrbitGuardPolicyVault;

#[contractimpl]
impl OrbitGuardPolicyVault {
    /// Returns the contract schema version.
    pub fn version(_env: Env) -> u32 {
        3
    }

    /// Optional one-time initialization to set an admin and an initial SEP-41 token allowlist.
    /// When allowed_tokens is non-empty, token restriction is enabled immediately so only
    /// vetted assets (e.g., native XLM SAC or approved USDC SAC) can be used in new policies.
    pub fn init(env: Env, admin: Address, allowed_tokens: Vec<Address>) -> Result<(), VaultError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(VaultError::AlreadyInitialized);
        }
        admin.require_auth();

        let self_addr = env.current_contract_address();
        for tok in allowed_tokens.iter() {
            if tok == self_addr {
                return Err(VaultError::InvalidAddress);
            }
        }

        env.storage().instance().set(&DataKey::Admin, &admin);
        let restrict = !allowed_tokens.is_empty();
        env.storage()
            .instance()
            .set(&DataKey::TokenRestrictionEnabled, &restrict);

        for tok in allowed_tokens.iter() {
            let key = DataKey::AllowedToken(tok.clone());
            env.storage().persistent().set(&key, &true);
            extend_persistent(&env, &key);
            TokenAllowlistEvent {
                token: tok,
                allowed: true,
            }
            .publish(&env);
        }

        bump_instance(&env);
        Ok(())
    }

    /// Adds or removes a SEP-41 token contract from the vault allowlist. Admin only.
    pub fn set_allowed_token(env: Env, token: Address, allowed: bool) -> Result<(), VaultError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(VaultError::NotAdmin)?;
        admin.require_auth();

        if allowed && token == env.current_contract_address() {
            return Err(VaultError::InvalidAddress);
        }

        let key = DataKey::AllowedToken(token.clone());
        if allowed {
            env.storage().persistent().set(&key, &true);
            extend_persistent(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }

        bump_instance(&env);
        TokenAllowlistEvent { token, allowed }.publish(&env);
        Ok(())
    }

    /// Enables or disables global token allowlist enforcement for new policies. Admin only.
    pub fn set_token_restriction(env: Env, enabled: bool) -> Result<(), VaultError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(VaultError::NotAdmin)?;
        admin.require_auth();

        env.storage()
            .instance()
            .set(&DataKey::TokenRestrictionEnabled, &enabled);
        bump_instance(&env);
        Ok(())
    }

    /// Returns whether a SEP-41 token is currently permitted for new policies.
    pub fn is_token_allowed(env: Env, token: Address) -> bool {
        let restricted: bool = env
            .storage()
            .instance()
            .get(&DataKey::TokenRestrictionEnabled)
            .unwrap_or(false);
        if !restricted {
            return true;
        }
        env.storage()
            .persistent()
            .get(&DataKey::AllowedToken(token))
            .unwrap_or(false)
    }

    /// Creates a new isolated spending-policy vault for an AI agent.
    /// The owner funds the vault and sets per-tx cap, daily cap (resets at UTC midnight),
    /// expiration, and initial allowlisted merchants.
    #[allow(clippy::too_many_arguments)]
    pub fn create_policy(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        per_tx_limit: i128,
        daily_limit: i128,
        initial_deposit: i128,
        expires_at: u64,
        initial_merchants: Vec<Address>,
    ) -> Result<u64, VaultError> {
        owner.require_auth();

        let self_addr = env.current_contract_address();
        if token == self_addr {
            return Err(VaultError::InvalidAddress);
        }

        let restricted: bool = env
            .storage()
            .instance()
            .get(&DataKey::TokenRestrictionEnabled)
            .unwrap_or(false);
        if restricted {
            let tok_key = DataKey::AllowedToken(token.clone());
            let allowed: bool = env.storage().persistent().get(&tok_key).unwrap_or(false);
            if !allowed {
                return Err(VaultError::TokenNotAllowed);
            }
            extend_persistent(&env, &tok_key);
        }

        for merchant in initial_merchants.iter() {
            if merchant == self_addr {
                return Err(VaultError::InvalidAddress);
            }
        }

        let now = env.ledger().timestamp();
        if per_tx_limit <= 0 || daily_limit <= 0 || daily_limit < per_tx_limit {
            return Err(VaultError::InvalidLimits);
        }
        if initial_deposit < 0 {
            return Err(VaultError::InvalidAmount);
        }
        if expires_at != 0 && expires_at <= now {
            return Err(VaultError::PolicyExpired);
        }

        if initial_deposit > 0 {
            let token_client = token::Client::new(&env, &token);
            token_client.transfer(&owner, self_addr.clone(), &initial_deposit);
        }

        let policy_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextPolicyId)
            .unwrap_or(1);
        env.storage()
            .instance()
            .set(&DataKey::NextPolicyId, &(policy_id + 1));
        bump_instance(&env);

        let policy = Policy {
            id: policy_id,
            owner: owner.clone(),
            agent: agent.clone(),
            token: token.clone(),
            balance: initial_deposit,
            per_tx_limit,
            daily_limit,
            daily_spent: 0,
            current_day: now / SECONDS_PER_DAY,
            total_spent: 0,
            tx_count: 0,
            expires_at,
            paused: false,
            created_at: now,
        };

        save_policy(&env, &policy);

        for merchant in initial_merchants.iter() {
            let m_key = DataKey::MerchantAllowed(policy_id, merchant.clone());
            env.storage().persistent().set(&m_key, &true);
            extend_persistent(&env, &m_key);
            MerchantUpdatedEvent {
                policy_id,
                merchant,
                allowed: true,
            }
            .publish(&env);
        }

        PolicyCreatedEvent {
            policy_id,
            owner,
            agent,
            token,
            per_tx_limit,
            daily_limit,
            initial_deposit,
        }
        .publish(&env);

        Ok(policy_id)
    }

    /// Deposits additional SEP-41 tokens into an existing policy vault. Owner only.
    pub fn deposit(env: Env, policy_id: u64, amount: i128) -> Result<i128, VaultError> {
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut policy = load_policy(&env, policy_id)?;
        policy.owner.require_auth();

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&policy.owner, env.current_contract_address(), &amount);

        policy.balance = policy
            .balance
            .checked_add(amount)
            .ok_or(VaultError::InvalidAmount)?;
        save_policy(&env, &policy);
        bump_instance(&env);

        DepositEvent {
            policy_id,
            owner: policy.owner,
            token: policy.token,
            amount,
            new_balance: policy.balance,
        }
        .publish(&env);

        Ok(policy.balance)
    }

    /// Withdraws SEP-41 tokens from the policy vault to a destination address. Owner only.
    /// Rejects the vault's own contract address as destination to prevent stranding funds.
    pub fn withdraw(
        env: Env,
        policy_id: u64,
        amount: i128,
        to: Address,
    ) -> Result<i128, VaultError> {
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let self_addr = env.current_contract_address();
        if to == self_addr {
            return Err(VaultError::InvalidAddress);
        }

        let mut policy = load_policy(&env, policy_id)?;
        policy.owner.require_auth();

        if amount > policy.balance {
            return Err(VaultError::InsufficientVaultBalance);
        }

        policy.balance -= amount;
        save_policy(&env, &policy);
        bump_instance(&env);

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&self_addr, &to, &amount);

        WithdrawEvent {
            policy_id,
            owner: policy.owner,
            to,
            token: policy.token,
            amount,
            new_balance: policy.balance,
        }
        .publish(&env);

        Ok(policy.balance)
    }

    /// Adds or removes a merchant from a policy's allowlist. Owner only.
    /// Rejects the vault's own contract address as an allowlisted merchant.
    pub fn set_merchant(
        env: Env,
        policy_id: u64,
        merchant: Address,
        allowed: bool,
    ) -> Result<(), VaultError> {
        if allowed && merchant == env.current_contract_address() {
            return Err(VaultError::InvalidAddress);
        }

        let policy = load_policy(&env, policy_id)?;
        policy.owner.require_auth();

        let m_key = DataKey::MerchantAllowed(policy_id, merchant.clone());
        if allowed {
            env.storage().persistent().set(&m_key, &true);
            extend_persistent(&env, &m_key);
        } else {
            env.storage().persistent().remove(&m_key);
        }

        extend_persistent(&env, &DataKey::Policy(policy_id));
        bump_instance(&env);

        MerchantUpdatedEvent {
            policy_id,
            merchant,
            allowed,
        }
        .publish(&env);

        Ok(())
    }

    /// Updates per-tx limit, daily limit, and expiration timestamp. Owner only.
    pub fn update_limits(
        env: Env,
        policy_id: u64,
        per_tx_limit: i128,
        daily_limit: i128,
        expires_at: u64,
    ) -> Result<(), VaultError> {
        if per_tx_limit <= 0 || daily_limit <= 0 || daily_limit < per_tx_limit {
            return Err(VaultError::InvalidLimits);
        }
        let mut policy = load_policy(&env, policy_id)?;
        policy.owner.require_auth();

        let now = env.ledger().timestamp();
        if expires_at != 0 && expires_at <= now {
            return Err(VaultError::PolicyExpired);
        }

        policy.per_tx_limit = per_tx_limit;
        policy.daily_limit = daily_limit;
        policy.expires_at = expires_at;
        save_policy(&env, &policy);
        bump_instance(&env);

        LimitsUpdatedEvent {
            policy_id,
            per_tx_limit,
            daily_limit,
            expires_at,
        }
        .publish(&env);

        Ok(())
    }

    /// Rotates the delegated AI agent address for an existing policy vault without draining funds.
    /// Owner only. Rejects the vault's own contract address as new_agent.
    pub fn rotate_agent(env: Env, policy_id: u64, new_agent: Address) -> Result<(), VaultError> {
        if new_agent == env.current_contract_address() {
            return Err(VaultError::InvalidAddress);
        }
        let mut policy = load_policy(&env, policy_id)?;
        policy.owner.require_auth();

        let old_agent = policy.agent.clone();
        policy.agent = new_agent.clone();
        save_policy(&env, &policy);
        bump_instance(&env);

        AgentRotatedEvent {
            policy_id,
            old_agent,
            new_agent,
        }
        .publish(&env);
        Ok(())
    }

    /// Emergency kill-switch to pause or resume agent spending immediately. Owner only.
    pub fn set_paused(env: Env, policy_id: u64, paused: bool) -> Result<(), VaultError> {
        let mut policy = load_policy(&env, policy_id)?;
        policy.owner.require_auth();

        policy.paused = paused;
        save_policy(&env, &policy);
        bump_instance(&env);

        PolicyPauseEvent { policy_id, paused }.publish(&env);
        Ok(())
    }

    /// Executes a policy-checked x402 payment on behalf of the AI agent.
    /// Enforces agent auth, pause state, expiry, per-policy nonce replay protection,
    /// merchant allowlist, per-tx cap, daily budget (resets at UTC midnight), and vault balance,
    /// then records an on-chain receipt keyed by (policy_id, nonce) and extends TTLs.
    pub fn pay_x402(
        env: Env,
        policy_id: u64,
        merchant: Address,
        amount: i128,
        nonce: BytesN<32>,
    ) -> Result<PaymentReceipt, VaultError> {
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let self_addr = env.current_contract_address();
        if merchant == self_addr {
            return Err(VaultError::InvalidAddress);
        }

        let mut policy = load_policy(&env, policy_id)?;
        policy.agent.require_auth();

        if policy.paused {
            return Err(VaultError::PolicyPaused);
        }

        let now = env.ledger().timestamp();
        if policy.expires_at != 0 && now > policy.expires_at {
            return Err(VaultError::PolicyExpired);
        }

        let receipt_key = DataKey::Receipt(policy_id, nonce.clone());
        if env.storage().persistent().has(&receipt_key) {
            return Err(VaultError::NonceAlreadyUsed);
        }

        let m_key = DataKey::MerchantAllowed(policy_id, merchant.clone());
        let allowed: bool = env.storage().persistent().get(&m_key).unwrap_or(false);
        if !allowed {
            return Err(VaultError::MerchantNotAllowed);
        }
        extend_persistent(&env, &m_key);

        if amount > policy.per_tx_limit {
            return Err(VaultError::ExceedsPerTxLimit);
        }

        let today = now / SECONDS_PER_DAY;
        if today > policy.current_day {
            policy.current_day = today;
            policy.daily_spent = 0;
        }

        let next_daily = policy
            .daily_spent
            .checked_add(amount)
            .ok_or(VaultError::ExceedsDailyLimit)?;
        if next_daily > policy.daily_limit {
            return Err(VaultError::ExceedsDailyLimit);
        }

        if amount > policy.balance {
            return Err(VaultError::InsufficientVaultBalance);
        }

        policy.balance -= amount;
        policy.daily_spent = next_daily;
        policy.total_spent = policy
            .total_spent
            .checked_add(amount)
            .ok_or(VaultError::InvalidAmount)?;
        policy.tx_count += 1;
        save_policy(&env, &policy);
        bump_instance(&env);

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&self_addr, &merchant, &amount);

        let receipt = PaymentReceipt {
            policy_id,
            agent: policy.agent.clone(),
            merchant: merchant.clone(),
            token: policy.token.clone(),
            amount,
            paid_at: now,
            nonce: nonce.clone(),
        };

        env.storage().persistent().set(&receipt_key, &receipt);
        extend_persistent(&env, &receipt_key);

        X402PaymentEvent {
            policy_id,
            merchant,
            agent: policy.agent,
            token: policy.token,
            amount,
            nonce,
            paid_at: now,
        }
        .publish(&env);

        Ok(receipt)
    }

    /// Permissionless TTL refresh for an existing on-chain receipt so long-lived proofs stay live.
    pub fn extend_receipt_ttl(
        env: Env,
        policy_id: u64,
        nonce: BytesN<32>,
    ) -> Result<(), VaultError> {
        let receipt_key = DataKey::Receipt(policy_id, nonce);
        if !env.storage().persistent().has(&receipt_key) {
            return Err(VaultError::PolicyNotFound);
        }
        extend_persistent(&env, &receipt_key);
        bump_instance(&env);
        Ok(())
    }

    /// Reads the current state of a policy vault.
    pub fn get_policy(env: Env, policy_id: u64) -> Result<Policy, VaultError> {
        load_policy(&env, policy_id)
    }

    /// Returns whether a merchant is currently allowlisted for a policy.
    pub fn is_merchant_allowed(env: Env, policy_id: u64, merchant: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::MerchantAllowed(policy_id, merchant))
            .unwrap_or(false)
    }

    /// Reads an on-chain x402 payment receipt by (policy_id, 32-byte nonce).
    /// x402 HTTP servers call this directly over Stellar RPC to verify payment settlement.
    pub fn get_receipt(env: Env, policy_id: u64, nonce: BytesN<32>) -> Option<PaymentReceipt> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(policy_id, nonce))
    }

    /// Computes remaining daily budget for the current UTC day (resets at UTC midnight).
    pub fn remaining_daily_budget(env: Env, policy_id: u64) -> Result<i128, VaultError> {
        let policy = load_policy(&env, policy_id)?;
        let today = env.ledger().timestamp() / SECONDS_PER_DAY;
        let spent_today = if today > policy.current_day {
            0
        } else {
            policy.daily_spent
        };
        let remaining = policy.daily_limit - spent_today;
        Ok(if remaining > 0 { remaining } else { 0 })
    }
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);
}

fn load_policy(env: &Env, policy_id: u64) -> Result<Policy, VaultError> {
    env.storage()
        .persistent()
        .get(&DataKey::Policy(policy_id))
        .ok_or(VaultError::PolicyNotFound)
}

fn save_policy(env: &Env, policy: &Policy) {
    let key = DataKey::Policy(policy.id);
    env.storage().persistent().set(&key, policy);
    extend_persistent(env, &key);
}

#[cfg(test)]
mod test;
