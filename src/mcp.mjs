// Zero-dependency MCP stdio server for Birch (JSON-RPC 2.0, newline-delimited).
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeRepo, repoInfo, saveGoal, saveInsights, VERSION } from './index.mjs';
import { startServer } from './server.mjs';
import { buildSnapshotHtml, buildCompactWidgetHtml } from './snapshot.mjs';

const PROTOCOL_VERSION = '2024-11-05';

let activeServer = null;

const TOOLS = [
  {
    name: 'birch_open_review',
    description: 'Start (or reuse) the live Birch git tree review web UI on localhost for a repository and return its URL plus a brief health/direction summary.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Path to the git repository (defaults to current working directory).' },
        port: { type: 'number', description: 'Optional localhost port (0 picks a free port).' },
        limit: { type: 'number', description: 'Maximum commits to analyze (default 400).' },
      },
    },
  },
  {
    name: 'birch_summary',
    description: 'Return a high-level review digest of a git repository: health score, indicators, message sentiment, commit quality, top hotspots, themes, goal drift, new dependencies, and flagged high-risk commits.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Path to the git repository (defaults to current working directory).' },
        limit: { type: 'number', description: 'Maximum commits to analyze (default 400).' },
        range: { type: 'string', description: 'Optional git revision range (e.g. main..HEAD).' },
      },
    },
  },
  {
    name: 'birch_snapshot',
    description: 'Write a self-contained HTML snapshot of the Birch review (full dashboard or compact inline chat widget) to a file path.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Path to the git repository (defaults to current working directory).' },
        outputPath: { type: 'string', description: 'Absolute file path where the HTML snapshot should be written.' },
        compact: { type: 'boolean', description: 'If true, emit a compact inline widget suitable for <agent-embed>.' },
        limit: { type: 'number', description: 'Maximum commits to analyze (default 400).' },
      },
      required: ['outputPath'],
    },
  },
  {
    name: 'birch_set_goal',
    description: 'Set or update the project goal used by Birch to score commit alignment and detect drift.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Path to the git repository (defaults to current working directory).' },
        text: { type: 'string', description: 'Project goal or milestone description.' },
        shared: { type: 'boolean', description: 'If true, write to .birch/goal.md (committable); otherwise store privately in .git/birch/goal.md.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'birch_publish_insights',
    description: 'Publish AI-generated project direction insights (verdict, narrative summary, risks, suggested next moves, optional 2-sentence branchSummaries, and optional story chapters) shown in the Birch dashboard.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Path to the git repository (defaults to current working directory).' },
        verdict: { type: 'string', description: 'Short headline verdict (e.g. "On track with growing UI drift").' },
        summary: { type: 'string', description: 'Concise paragraph describing where the project is heading.' },
        risks: { type: 'array', items: { type: 'string' }, description: 'Key architectural or scope risks.' },
        suggestions: { type: 'array', items: { type: 'string' }, description: 'Recommended next steps.' },
        branchSummaries: { type: 'object', description: 'Optional map of branch name to a crisp 2-sentence summary of what is being developed on that branch.' },
        story: { type: 'object', description: 'Optional custom story object ({ title, subtitle, chapters }) overriding the auto-generated Story Mode.' },
      },
      required: ['verdict', 'summary'],
    },
  },
  {
    name: 'birch_stop_review',
    description: 'Stop the currently running live Birch review server.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function digest(model) {
  const flagged = model.commits
    .filter((c) => !c.isMerge && c.risk.flags.some((f) => f.severity === 'high'))
    .slice(0, 12)
    .map((c) => ({
      sha: c.short,
      author: c.isAgent ? `agent:${c.agentName || 'ai'}` : c.author,
      subject: c.subject,
      quality: c.quality.score,
      flags: c.risk.flags.filter((f) => f.severity === 'high').map((f) => `${f.kind}: ${f.message}`),
    }));

  return {
    repo: model.meta.repo,
    branch: model.meta.branch,
    head: model.meta.head?.slice(0, 7) || null,
    summary: model.summary,
    branches: (model.branches || []).map((b) => ({
      name: b.name,
      status: b.status,
      ahead: b.ahead,
      behind: b.behind,
      summary: b.summary,
      commits: b.stats.commits,
      flagged: b.stats.flagged,
      areas: b.areas,
    })),
    story: model.story ? {
      title: model.story.title,
      subtitle: model.story.subtitle,
      chapters: model.story.chapters.map((ch) => ({ number: ch.number, kind: ch.kind, title: ch.title, narrative: ch.narrative })),
    } : null,
    health: {
      score: model.health.score,
      mood: model.health.mood,
      trend: model.health.trend,
      sentiment: model.health.sentiment,
      indicators: model.health.indicators.map((i) => ({ label: i.label, score: i.score, status: i.status, value: i.value })),
    },
    goal: model.goal?.goal ? {
      text: model.goal.goal.text,
      scope: model.goal.goal.scope,
      alignment: model.goal.alignment,
      drift: model.goal.drift,
    } : null,
    topAreas: model.hotspots.areas.slice(0, 8),
    topFiles: model.hotspots.files.slice(0, 10).map((f) => ({ path: f.path, churn: f.churn, commits: f.commits, heat: f.heat, core: f.core })),
    themes: model.direction.themes.slice(0, 8).map((t) => ({ title: t.title, count: t.count, churn: t.churn, active: t.active })),
    flaggedCommits: flagged,
    recentCommits: model.commits.filter((c) => !c.isMerge).slice(0, 12).map((c) => ({
      sha: c.short,
      type: c.type,
      isAgent: c.isAgent,
      subject: c.subject,
      quality: c.quality.score,
      sentiment: c.sentiment.score,
      goal: c.goal?.label || null,
      added: c.stats.added,
      deleted: c.stats.deleted,
    })),
  };
}

async function handleToolCall(name, args = {}) {
  if (name === 'birch_open_review') {
    const target = repoInfo(args.repo);
    if (activeServer && activeServer.repo !== target.root) {
      await activeServer.close();
      activeServer = null;
    }
    if (!activeServer) {
      activeServer = await startServer({ repo: target.root, port: args.port || 0, limit: args.limit || 400 });
    } else {
      activeServer.refresh();
    }
    const model = analyzeRepo(target.root, { limit: args.limit || 400 });
    return {
      url: activeServer.localhostUrl,
      listenUrl: activeServer.url,
      repo: target.root,
      health: { score: model.health.score, mood: model.health.mood, sentiment: model.health.sentiment },
      summary: model.summary,
    };
  }

  if (name === 'birch_summary') {
    const model = analyzeRepo(args.repo, { limit: args.limit || 400, range: args.range || null });
    return digest(model);
  }

  if (name === 'birch_snapshot') {
    const model = analyzeRepo(args.repo, { limit: args.limit || 400 });
    const html = args.compact ? buildCompactWidgetHtml(model) : buildSnapshotHtml(model);
    const out = path.resolve(args.outputPath);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html, 'utf8');
    return { outputPath: out, bytes: Buffer.byteLength(html), compact: Boolean(args.compact), head: model.meta.head?.slice(0, 7) || null };
  }

  if (name === 'birch_set_goal') {
    const info = repoInfo(args.repo);
    const file = saveGoal(info, args.text, { shared: Boolean(args.shared) });
    if (activeServer && activeServer.repo === info.root) activeServer.refresh();
    return { ok: true, path: file, scope: args.shared ? 'shared' : 'private' };
  }

  if (name === 'birch_publish_insights') {
    const info = repoInfo(args.repo);
    const { file, doc } = saveInsights(info, {
      verdict: String(args.verdict || ''),
      summary: String(args.summary || ''),
      risks: Array.isArray(args.risks) ? args.risks.map(String) : [],
      suggestions: Array.isArray(args.suggestions) ? args.suggestions.map(String) : [],
      branchSummaries: args.branchSummaries && typeof args.branchSummaries === 'object' ? args.branchSummaries : undefined,
      story: args.story && typeof args.story === 'object' ? args.story : undefined,
    });
    if (activeServer && activeServer.repo === info.root) activeServer.refresh();
    return { ok: true, path: file, headSha: doc.headSha?.slice(0, 7) || null, generatedAt: doc.generatedAt };
  }

  if (name === 'birch_stop_review') {
    if (!activeServer) return { ok: true, message: 'No review server running.' };
    await activeServer.close();
    activeServer = null;
    return { ok: true, message: 'Review server stopped.' };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

export function runMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try { msg = JSON.parse(trimmed); } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }

    const { id, method, params } = msg;
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;

    try {
      if (method === 'initialize') {
        return send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'birch-review', version: VERSION },
          },
        });
      }
      if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
      if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      if (method === 'tools/call') {
        const res = await handleToolCall(params?.name, params?.arguments);
        return send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] },
        });
      }
      if (id !== undefined) {
        return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
      }
    } catch (err) {
      if (method === 'tools/call') {
        return send({
          jsonrpc: '2.0',
          id,
          result: { isError: true, content: [{ type: 'text', text: err.message }] },
        });
      }
      if (id !== undefined) {
        return send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
      }
    }
  });

  const cleanup = async () => {
    if (activeServer) {
      try { await activeServer.close(); } catch { /* ignore */ }
      activeServer = null;
    }
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}
