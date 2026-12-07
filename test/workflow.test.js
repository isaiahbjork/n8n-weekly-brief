import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { root } from './helpers.js';

const FILES = ['weekly-brief.json', 'error-alert.json', 'weekly-brief-evaluation.json'];
const file = path.join(root, 'workflows', 'weekly-brief.json');
const wf = () => JSON.parse(fs.readFileSync(file, 'utf8'));

test('the committed workflows are what scripts/build-workflow.mjs makes from src/', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-build-'));
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-workflow.mjs'), '--out', tmp], { stdio: 'pipe' });
  for (const f of FILES) {
    assert.equal(fs.readFileSync(path.join(tmp, f), 'utf8'), fs.readFileSync(path.join(root, 'workflows', f), 'utf8'), `run \`npm run build\` and commit workflows/${f}`);
  }
  fs.rmSync(tmp, { recursive: true });
});

test('every Code node compiles and every connection points at a real node', () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  for (const f of FILES) {
    const w = JSON.parse(fs.readFileSync(path.join(root, 'workflows', f), 'utf8'));
    for (const n of w.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
      assert.doesNotThrow(() => new AsyncFunction('$', '$input', '$runIndex', '$env', n.parameters.jsCode), `${f}: ${n.name}`);
    }
    const names = new Set(w.nodes.map(n => n.name));
    for (const [from, { main }] of Object.entries(w.connections)) {
      assert.ok(names.has(from), from);
      for (const out of main) for (const c of out) assert.ok(names.has(c.node), `${from} -> ${c.node}`);
    }
  }
});

test('the export carries no credentials and no secrets', () => {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('sk' + '-ant-'));
  assert.ok(wf().nodes.every(n => !n.credentials), 'credentials are attached by scripts/provision.mjs, not committed');
  assert.match(text, /\$env\.ANTHROPIC_API_KEY/);
});
