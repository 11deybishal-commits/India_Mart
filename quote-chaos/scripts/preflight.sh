#!/usr/bin/env bash
set -euo pipefail

NAME=quote-chaos
rm -f "../${NAME}.zip"

zip -r "../${NAME}.zip" . \
  -x "node_modules/*" ".eve/*" ".output/*" ".env.local" ".env" ".env.*" ".git/*" ".qc-data/*" "*.log"

echo "--- contents check ---"
if unzip -l "../${NAME}.zip" | grep -E "node_modules/|\.eve/|\.output/|\.env\.local"; then
  echo "ERROR: FORBIDDEN FILES PRESENT IN ZIP"
  exit 1
fi

unzip -l "../${NAME}.zip" | grep -E "README\.md|agent/instructions\.md|\.env\.example" >/dev/null
echo "OK: required files present"

echo "--- secret scan ---"
if unzip -p "../${NAME}.zip" | grep -E "gsk_[A-Za-z0-9]{10,}|hf_[A-Za-z0-9]{10,}"; then
  echo "ERROR: POSSIBLE SECRET DETECTED"
  exit 1
fi
echo "OK: no obvious API keys found in archive"
