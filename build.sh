#!/usr/bin/env bash
# Полная сборка плагина: проверка типов, бандл, упаковка архива.
set -euo pipefail
cd "$(dirname "$0")"

if [ -d node_modules/obsidian ]; then
  # Официальные типы установлены — локальные заглушки снимаются автоматически
  rm -f src/obsidian.d.ts src/tslib.d.ts
  echo "types: obsidian npm package"
else
  echo "node_modules/obsidian not found - run npm install; falling back to local type stubs"
fi

npx tsc -noEmit -skipLibCheck
# Юнит-тесты ядра: падение тестов останавливает сборку
npx tsc -p tsconfig.test.json
node test-build/test/runner.js
rm -rf test-build
node esbuild.config.mjs production

version=$(node -p "require('./manifest.json').version")
zip_name="pcrm-${version}.zip"
npx bestzip "$zip_name" manifest.json main.js styles.css
echo "built ${zip_name}"
