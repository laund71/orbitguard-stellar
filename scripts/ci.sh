#!/usr/bin/env bash
set -euo pipefail

echo "=== [1/4] Rust format & Clippy ==="
cargo fmt --check
cargo clippy --all-targets -- -D warnings

echo "=== [2/4] Soroban contract unit tests ==="
cargo test -- --nocapture

echo "=== [3/4] TypeScript typecheck ==="
npm run typecheck

echo "=== [4/4] TypeScript x402 unit & protocol tests ==="
npm test

echo "=== All CI checks passed! ==="
