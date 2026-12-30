#!/usr/bin/env bash
set -euo pipefail

echo "=== [1/5] Rust format & Clippy ==="
cargo fmt --check
cargo clippy --all-targets -- -D warnings

echo "=== [2/5] Soroban contract unit tests ==="
cargo test -- --nocapture

echo "=== [3/5] TypeScript typecheck ==="
npm run typecheck

echo "=== [4/5] TypeScript x402 unit & concurrency tests ==="
npm test

echo "=== [5/5] Web dashboard production build ==="
npm --prefix web ci --silent
npm run ui:build

echo "=== All CI checks passed! ==="
