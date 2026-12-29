import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRepo } from '../src/index.mjs';
import { startServer } from '../src/server.mjs';
import { buildSnapshotHtml, buildCompactWidgetHtml } from '../src/snapshot.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

function makeSampleRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'birch-test-'));
  execFileSync('bash', [path.join(ROOT, 'scripts', 'make-sample-repo.sh'), dir], { stdio: 'pipe' });
  return dir;
}

test('analyzeRepo extracts graph, agent share, deps, core flags, quality, hotspots, health, and goal drift', () => {
  const dir = makeSampleRepo();
  try {
    const m = analyzeRepo(dir);
    assert.equal(m.meta.branch, 'main');
    assert.ok(m.summary.commits >= 15);
    assert.ok(m.summary.merges >= 1);
    assert.ok(m.summary.agentCommits > m.summary.humanCommits);
    assert.ok(m.graph.width >= 2);
    assert.ok(m.graph.edges.length >= m.commits.length - 1);

    // Dependency detection should catch better-sqlite3, jsonwebtoken, bcrypt, nodemon (and NOT root express)
    const depNames = new Set(m.summary.newDependencies.map((d) => d.name));
    assert.ok(depNames.has('better-sqlite3'));
    assert.ok(depNames.has('jsonwebtoken'));
    assert.ok(depNames.has('bcrypt'));
    assert.ok(!depNames.has('express'));

    // Vague commit check catches "wip" and "Updated server"
    const wip = m.commits.find((c) => c.subject === 'wip');
    assert.ok(wip);
    assert.ok(wip.quality.issues.some((i) => i.code === 'vague'));

    const updatedServer = m.commits.find((c) => c.subject === 'Updated server');
    assert.ok(updatedServer);
    assert.ok(updatedServer.quality.issues.some((i) => i.code === 'vague'));
    assert.ok(updatedServer.risk.flags.some((f) => f.kind === 'core'));

    // Sentiment flags "hack: quick workaround for broken chart render" as strongly negative
    const hack = m.commits.find((c) => c.subject.startsWith('hack:'));
    assert.ok(hack);
    assert.ok(hack.sentiment.score < -0.5);

    // Health score & 7 indicators
    assert.ok(m.health.score >= 0 && m.health.score <= 100);
    assert.equal(m.health.indicators.length, 7);

    // Hotspots put src/ui at the top
    assert.equal(m.hotspots.areas[0].area, 'src/ui');

    // Goal alignment & drift present
    assert.ok(m.goal?.goal?.text);
    assert.ok(m.goal.drift > 0);

    // Branches: default, active, merged + 2-sentence summaries
    assert.equal(m.branches.length, 3);
    const mainBr = m.branches.find((b) => b.name === 'main');
    const authBr = m.branches.find((b) => b.name === 'agent/auth');
    const storBr = m.branches.find((b) => b.name === 'agent/storage');
    assert.equal(mainBr.status, 'default');
    assert.equal(authBr.status, 'active');
    assert.equal(authBr.ahead, 8);
    assert.equal(authBr.behind, 1);
    assert.equal(storBr.status, 'merged');
    for (const b of m.branches) {
      const sentences = b.summary.split(/\.(?:\s+|$)/).filter(Boolean);
      assert.equal(sentences.length, 2, `Expected 2 sentences for ${b.name}, got: ${b.summary}`);
      assert.equal(b.summarySource, 'auto');
    }

    // Story mode: origin -> branch/merge chapters -> present
    assert.ok(m.story.chapters.length >= 4);
    assert.equal(m.story.chapters[0].kind, 'origin');
    assert.equal(m.story.chapters[m.story.chapters.length - 1].kind, 'present');
    assert.ok(m.story.chapters.some((ch) => ch.kind === 'branch' && ch.branch === 'agent/storage'));
    assert.ok(m.story.chapters.some((ch) => ch.kind === 'merge'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('snapshot builders produce self-contained escaped HTML', () => {
  const dir = makeSampleRepo();
  try {
    const m = analyzeRepo(dir);
    const full = buildSnapshotHtml(m);
    assert.ok(full.includes('id="birch-data"'));
    assert.ok(!full.includes('href="/styles.css"'));
    assert.ok(!full.includes('src="/app.js"'));
    assert.ok(full.includes('Story Mode'));
    assert.ok(full.includes('Branches'));

    const compact = buildCompactWidgetHtml(m);
    assert.ok(compact.includes('Branches &amp; summaries'));
    assert.ok(compact.includes('agent/auth'));
    assert.ok(compact.includes('Story Mode:'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('live HTTP server serves UI, model, and goal persistence', async () => {
  const dir = makeSampleRepo();
  const srv = await startServer({ repo: dir, port: 0, pollMs: 60000 });
  try {
    const htmlRes = await fetch(srv.url + '/');
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Birch'));

    const modelRes = await fetch(srv.url + '/api/model');
    assert.equal(modelRes.status, 200);
    const model = await modelRes.json();
    assert.equal(model.meta.repo, path.basename(dir));

    const goalRes = await fetch(srv.url + '/api/goal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Ship v2 with SQLite and auth tests', shared: false }),
    });
    assert.equal(goalRes.status, 200);
    const updated = await (await fetch(srv.url + '/api/model')).json();
    assert.equal(updated.goal.goal.scope, 'private');
    assert.ok(updated.goal.goal.text.includes('Ship v2'));

    // New story branch creation
    const badBr = await fetch(srv.url + '/api/branch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'bad branch name', from: 'main' }),
    });
    assert.equal(badBr.status, 400);

    const newBr = await fetch(srv.url + '/api/branch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'feat/notifications', from: 'main', description: 'Adds email and webhook alerts for overdue tasks', checkout: true }),
    });
    assert.equal(newBr.status, 201);
    const afterBr = await (await fetch(srv.url + '/api/model')).json();
    const created = afterBr.branches.find((b) => b.name === 'feat/notifications');
    assert.ok(created);
    assert.equal(afterBr.meta.branch, 'feat/notifications');
    assert.equal(created.summarySource, 'ai');
    assert.ok(created.summary.includes('email and webhook alerts'));
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP stdio server responds to initialize, tools/list, and birch_summary / birch_publish_insights', async () => {
  const dir = makeSampleRepo();
  const proc = spawn('node', [path.join(ROOT, 'bin', 'birch.mjs'), 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const responses = new Map();
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) {
        const msg = JSON.parse(line);
        responses.set(msg.id, msg);
      }
    }
  });

  const rpc = (id, method, params) => new Promise((resolve, reject) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    const started = Date.now();
    const t = setInterval(() => {
      if (responses.has(id)) { clearInterval(t); resolve(responses.get(id)); }
      else if (Date.now() - started > 8000) { clearInterval(t); reject(new Error(`timeout for ${method}`)); }
    }, 20);
  });

  try {
    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(init.result.serverInfo.name, 'birch-review');

    const list = await rpc(2, 'tools/list', {});
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes('birch_open_review'));
    assert.ok(names.includes('birch_summary'));
    assert.ok(names.includes('birch_snapshot'));
    assert.ok(names.includes('birch_publish_insights'));

    const sum = await rpc(3, 'tools/call', { name: 'birch_summary', arguments: { repo: dir } });
    const payload = JSON.parse(sum.result.content[0].text);
    assert.ok(payload.health.score >= 0);
    assert.ok(payload.flaggedCommits.length > 0);
    assert.equal(payload.branches.length, 3);
    assert.ok(payload.story.chapters.length >= 4);

    const ins = await rpc(4, 'tools/call', {
      name: 'birch_publish_insights',
      arguments: {
        repo: dir,
        verdict: 'UI drift detected',
        summary: 'Agent spent most churn in src/ui.',
        risks: ['Untested auth fixes'],
        branchSummaries: {
          'agent/auth': 'Adds JWT session handling and an unrequested admin dashboard. It is ready for review after pruning scope and adding tests.',
        },
      },
    });
    const insPayload = JSON.parse(ins.result.content[0].text);
    assert.equal(insPayload.ok, true);
    const updated = analyzeRepo(dir);
    assert.equal(updated.insights.verdict, 'UI drift detected');
    assert.equal(updated.insights.stale, false);
    const authBr = updated.branches.find((b) => b.name === 'agent/auth');
    assert.equal(authBr.summarySource, 'ai');
    assert.ok(authBr.summary.includes('JWT session handling'));
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
