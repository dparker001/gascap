#!/usr/bin/env node
/**
 * scripts/release-webview-debug-off.mjs
 *
 * RELEASE BUILDS ONLY (Codemagic). Rewrites capacitor.config.json in the CI
 * checkout so `webContentsDebuggingEnabled` is false for BOTH the ios and
 * android blocks, then re-reads the file and FAILS CLOSED (exit 1) unless both
 * flags are now exactly false.
 *
 * Why a patch step and not an edit to the committed file:
 * docs/NATIVE_HARDENING_REVIEW.md finding #1, Option B. The committed config
 * keeps debugging ON for local/dev builds; only the TestFlight and Play Store
 * workflows in codemagic.yaml run this, before `npx cap sync`, so the shipped
 * apps cannot be inspected with Safari Web Inspector / Chrome DevTools.
 *
 * Touches no other key. Writes only the CI working copy — never committed.
 *
 * Usage: node scripts/release-webview-debug-off.mjs [path/to/capacitor.config.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function disableWebviewDebugging(config) {
  if (!config || typeof config !== 'object') throw new Error('capacitor config is not an object');
  const next = structuredClone(config);
  for (const platform of ['ios', 'android']) {
    if (!next[platform] || typeof next[platform] !== 'object') next[platform] = {};
    next[platform].webContentsDebuggingEnabled = false;
  }
  return next;
}

export function assertDebuggingOff(config) {
  for (const platform of ['ios', 'android']) {
    if (config?.[platform]?.webContentsDebuggingEnabled !== false) {
      throw new Error(`${platform}.webContentsDebuggingEnabled is not false`);
    }
  }
}

function main() {
  const file = path.resolve(process.argv[2] ?? 'capacitor.config.json');
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));
  const after = disableWebviewDebugging(before);
  fs.writeFileSync(file, JSON.stringify(after, null, 2) + '\n');
  const reread = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertDebuggingOff(reread);
  console.log(
    `webContentsDebuggingEnabled: ios ${before.ios?.webContentsDebuggingEnabled} → false, ` +
    `android ${before.android?.webContentsDebuggingEnabled} → false (${path.basename(file)})`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`release-webview-debug-off: FAILED — ${err.message}`);
    process.exit(1);
  }
}
