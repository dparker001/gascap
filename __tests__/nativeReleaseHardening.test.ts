/**
 * Native release hardening (Phase 0, 2026-12-19).
 * docs/NATIVE_HARDENING_REVIEW.md finding #1 (Option B) + Android backup.
 *
 *  1. The release patch script turns WebView debugging off on BOTH platforms,
 *     touches nothing else, and fails closed when the result is not off.
 *  2. BOTH Codemagic release workflows run it BEFORE `npx cap sync`, so the
 *     shipped native config is the patched one.
 *  3. The committed capacitor.config.json is left as-is (dev keeps debugging).
 *  4. The Android app does not opt in to OS backup of app data (sessions).
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import os from 'os';
import path from 'path';
import { disableWebviewDebugging, assertDebuggingOff } from '../scripts/release-webview-debug-off.mjs';

const repoRoot = path.resolve(__dirname, '..');
const script = path.join(repoRoot, 'scripts/release-webview-debug-off.mjs');
const committed = JSON.parse(readFileSync(path.join(repoRoot, 'capacitor.config.json'), 'utf8'));

describe('release-webview-debug-off', () => {
  it('sets both platforms to false and changes no other key', () => {
    const out = disableWebviewDebugging(committed);
    expect(out.ios.webContentsDebuggingEnabled).toBe(false);
    expect(out.android.webContentsDebuggingEnabled).toBe(false);
    const strip = (c: any) => ({
      ...c,
      ios: { ...c.ios, webContentsDebuggingEnabled: undefined },
      android: { ...c.android, webContentsDebuggingEnabled: undefined },
    });
    expect(strip(out)).toEqual(strip(committed));
  });

  it('does not mutate its input', () => {
    const input = structuredClone(committed);
    disableWebviewDebugging(input);
    expect(input).toEqual(committed);
  });

  it('adds the flag when a platform block is missing', () => {
    const out = disableWebviewDebugging({ appId: 'x' });
    expect(() => assertDebuggingOff(out)).not.toThrow();
  });

  it('assertDebuggingOff fails closed on true or missing', () => {
    expect(() => assertDebuggingOff(committed)).toThrow();
    expect(() => assertDebuggingOff({ ios: { webContentsDebuggingEnabled: false } })).toThrow(/android/);
  });

  it('CLI rewrites a real file and exits 0', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'capcfg-'));
    const file = path.join(dir, 'capacitor.config.json');
    writeFileSync(file, JSON.stringify(committed));
    execFileSync('node', [script, file]);
    assertDebuggingOff(JSON.parse(readFileSync(file, 'utf8')));
  });

  it('CLI exits non-zero on an unreadable config (fails closed)', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'capcfg-'));
    const file = path.join(dir, 'capacitor.config.json');
    writeFileSync(file, '{ not json');
    expect(() => execFileSync('node', [script, file], { stdio: 'pipe' })).toThrow();
  });
});

describe('codemagic.yaml release workflows', () => {
  const yaml = readFileSync(path.join(repoRoot, 'codemagic.yaml'), 'utf8');
  const workflow = (name: string) => {
    const start = yaml.indexOf(`\n  ${name}:`);
    expect(start).toBeGreaterThan(-1);
    const rest = yaml.slice(start + 1);
    const next = rest.slice(1).search(/\n  [a-z][a-z0-9-]*:\n/);
    return next === -1 ? rest : rest.slice(0, next + 1);
  };

  for (const [name, platform] of [['ios-capacitor', 'ios'], ['android-capacitor', 'android']] as const) {
    it(`${name} runs the patch before \`npx cap sync ${platform}\``, () => {
      const wf = workflow(name);
      const patch = wf.indexOf('node scripts/release-webview-debug-off.mjs');
      const sync = wf.indexOf(`npx cap sync ${platform}`);
      expect(patch).toBeGreaterThan(-1);
      expect(sync).toBeGreaterThan(-1);
      expect(patch).toBeLessThan(sync);
    });
  }
});

describe('committed native config', () => {
  it('capacitor.config.json is unchanged: dev builds keep WebView debugging', () => {
    expect(committed.ios.webContentsDebuggingEnabled).toBe(true);
    expect(committed.android.webContentsDebuggingEnabled).toBe(true);
  });

  it('Android does not opt in to OS backup of app data', () => {
    const manifest = readFileSync(path.join(repoRoot, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toMatch(/android:allowBackup="false"/);
    expect(manifest).not.toMatch(/android:allowBackup="true"/);
  });
});
