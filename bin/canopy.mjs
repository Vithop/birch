#!/usr/bin/env node
// Canopy CLI — git tree review dashboard, snapshot exporter, and MCP server.
import fs from 'node:fs';
import path from 'node:path';
import { analyzeRepo, repoInfo, saveGoal, VERSION } from '../src/index.mjs';
import { startServer } from '../src/server.mjs';
import { buildSnapshotHtml, buildCompactWidgetHtml } from '../src/snapshot.mjs';
import { runMcpServer } from '../src/mcp.mjs';

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) { flags[a.slice(2)] = next; i++; }
        else flags[a.slice(2)] = true;
      }
    } else pos.push(a);
  }
  return { pos, flags };
}

function help() {
  console.log(`Canopy v${VERSION} — Review the git tree from above

Usage:
  canopy serve [options]       Start the live review dashboard on 127.0.0.1
  canopy mcp                   Run as an MCP stdio server
  canopy snapshot [options]    Export a self-contained HTML review snapshot
  canopy summary [options]     Print a high-level health & direction summary
  canopy goal <text> [options] Save the project goal for alignment/drift tracking

Options:
  --repo <path>    Git repository path (default: current directory)
  --port <n>       Port for serve (default: 4317, 0 for random free port)
  --limit <n>      Max commits to inspect (default: 400)
  --range <rev>    Git revision range (e.g. main..HEAD)
  --out <file>     Output file for snapshot (default: canopy-review.html)
  --compact        Emit a compact inline chat widget HTML for snapshot
  --shared         Save goal in .canopy/goal.md instead of .git/canopy/goal.md
  --json           Emit JSON output for summary
`);
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0] || 'help';
  const repo = typeof flags.repo === 'string' ? flags.repo : process.cwd();
  const limit = Number(flags.limit || 400);
  const range = typeof flags.range === 'string' ? flags.range : null;

  if (cmd === 'help' || flags.help || flags.h) return help();
  if (cmd === 'version' || flags.version || flags.v) return console.log(VERSION);

  if (cmd === 'mcp') {
    return runMcpServer();
  }

  if (cmd === 'serve') {
    const port = flags.port !== undefined ? Number(flags.port) : 4317;
    const srv = await startServer({ repo, port, limit, range });
    console.log(`Canopy serving ${srv.repo}`);
    console.log(`Local dashboard: ${srv.localhostUrl}`);
    const stop = async () => { await srv.close(); process.exit(0); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  if (cmd === 'snapshot') {
    const model = analyzeRepo(repo, { limit, range });
    const html = flags.compact ? buildCompactWidgetHtml(model) : buildSnapshotHtml(model);
    const out = path.resolve(typeof flags.out === 'string' ? flags.out : 'canopy-review.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html, 'utf8');
    console.log(`Wrote ${flags.compact ? 'compact widget' : 'snapshot'} to ${out} (${Buffer.byteLength(html)} bytes)`);
    return;
  }

  if (cmd === 'summary') {
    const m = analyzeRepo(repo, { limit, range });
    if (flags.json) return console.log(JSON.stringify(m, null, 2));
    const s = m.summary;
    const h = m.health;
    console.log(`${m.meta.repo}${m.meta.branch ? ` (${m.meta.branch})` : ''} — ${s.commits} commits (${s.agentCommits} agent, ${s.humanCommits} human), ${s.merges} merges`);
    console.log(`Health: ${h.score ?? '—'}/100 (${h.mood}) · Sentiment: ${h.sentiment?.label || '—'} (${h.sentiment?.score ?? 0}) · Avg msg quality: ${s.avgQuality ?? '—'}/100`);
    console.log(`Flagged high-risk: ${s.flaggedCommits} · New deps: ${s.newDependencies.map((d) => d.name).join(', ') || 'none'}`);
    if (m.goal?.goal) console.log(`Goal drift: ${m.goal.drift != null ? Math.round(m.goal.drift * 100) + '%' : 'n/a'} · Alignment: ${m.goal.alignment != null ? Math.round(m.goal.alignment * 100) + '%' : 'n/a'}`);
    console.log(`Top areas: ${m.hotspots.areas.slice(0, 5).map((a) => `${a.area} (${a.churn})`).join(', ')}`);
    return;
  }

  if (cmd === 'goal') {
    const text = pos.slice(1).join(' ').trim();
    if (!text) {
      console.error('Usage: canopy goal "<project goal>" [--shared]');
      process.exit(1);
    }
    const info = repoInfo(repo);
    const file = saveGoal(info, text, { shared: Boolean(flags.shared) });
    console.log(`Saved ${flags.shared ? 'shared' : 'private'} goal to ${file}`);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  help();
  process.exit(1);
}

main().catch((err) => {
  console.error(`canopy: ${err.message}`);
  process.exit(1);
});
