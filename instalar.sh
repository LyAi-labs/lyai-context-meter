#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
npx --yes esbuild@0.28.2 src/extension.ts --bundle --platform=node --target=node20 --outfile=dist/extension.js --external:vscode
npx --yes @vscode/vsce@3.6.0 package --allow-missing-repository --skip-license -o lyai-context-meter.vsix
SRV=$(ls -td ~/.vscode-server/cli/servers/Stable-*/server/bin/code-server 2>/dev/null | head -1 || true)
if [ -n "$SRV" ] && [ -x "$SRV" ]; then
  "$SRV" --install-extension "$PWD/lyai-context-meter.vsix" --force
fi
