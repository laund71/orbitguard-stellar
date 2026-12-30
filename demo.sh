#!/usr/bin/env bash
set -euo pipefail

echo "=== OrbitGuard Stellar Testnet Demo ==="
if [ ! -d node_modules ]; then
  echo "Installing Node dependencies..."
  npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
fi

npm run demo
