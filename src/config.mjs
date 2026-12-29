// Per-repo configuration and Canopy state (goal, AI insights).
//
// Shared, committable files live in `<repo>/.canopy/` (config.json, goal.md).
// Private, never-committed state lives in `<git-dir>/canopy/` so the agent can
// never accidentally `git add` it.
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONFIG = {
  // Regexes (case-insensitive) matched against author/committer name+email and
  // Co-authored-by trailers to decide whether a commit was made by an agent.
  agentPatterns: [
    'antigravity', 'jetski', 'gemini', 'claude', 'anthropic', 'copilot', 'codex',
    'openai', 'cursor', 'devin', 'aider', 'sweep', 'codegen', '\\[bot\\]', '\\bagent\\b',
  ],
  // Globs for files considered "core" to the project. Touching them is flagged.
  corePaths: [],
  // Globs ignored for hotspots/churn (generated files, lockfiles, vendored code).
  ignorePaths: [
    '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock', '**/Cargo.lock', '**/go.sum',
    '**/poetry.lock', '**/uv.lock', '**/Gemfile.lock', '**/composer.lock',
    '**/dist/**', '**/build/**', '**/vendor/**', '**/node_modules/**', '**/*.min.js', '**/*.snap',
  ],
  // Directory depth used to group files into "areas". "auto" uses 2 levels
  // under common container dirs (src/, packages/, apps/...) and 1 otherwise.
  areaDepth: 'auto',
  limits: { maxLinesPerCommit: 600, maxFilesPerCommit: 25, maxAreasPerCommit: 4 },
  // "prefer" (info-level nudges), "require" (warnings) or "off".
  conventionalCommits: 'prefer',
  // Number of most recent commits used for health scoring and trends.
  healthWindow: 40,
};

export function canopyPaths(info) {
  const shared = path.join(info.root, '.canopy');
  const priv = path.join(info.gitDir, 'canopy');
  return {
    sharedDir: shared,
    privateDir: priv,
    config: path.join(shared, 'config.json'),
    sharedGoal: path.join(shared, 'goal.md'),
    privateGoal: path.join(priv, 'goal.md'),
    insights: path.join(priv, 'insights.json'),
  };
}

export function loadConfig(info) {
  const p = canopyPaths(info);
  let user = {};
  try { user = JSON.parse(fs.readFileSync(p.config, 'utf8')); } catch { /* none */ }
  return {
    ...DEFAULT_CONFIG,
    ...user,
    agentPatterns: [...DEFAULT_CONFIG.agentPatterns, ...(user.agentPatterns || [])],
    ignorePaths: user.ignorePaths ? user.ignorePaths : DEFAULT_CONFIG.ignorePaths,
    limits: { ...DEFAULT_CONFIG.limits, ...(user.limits || {}) },
  };
}

export function loadGoal(info) {
  const p = canopyPaths(info);
  for (const [file, scope] of [[p.privateGoal, 'private'], [p.sharedGoal, 'shared']]) {
    try {
      const text = fs.readFileSync(file, 'utf8').trim();
      if (text) return { text, scope, path: file, updatedAt: fs.statSync(file).mtime.toISOString() };
    } catch { /* none */ }
  }
  return null;
}

export function saveGoal(info, text, { shared = false } = {}) {
  const p = canopyPaths(info);
  const file = shared ? p.sharedGoal : p.privateGoal;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.trim() + '\n');
  return file;
}

export function loadInsights(info) {
  try { return JSON.parse(fs.readFileSync(canopyPaths(info).insights, 'utf8')); } catch { return null; }
}

export function saveInsights(info, insights) {
  const file = canopyPaths(info).insights;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const doc = { ...insights, headSha: info.head, generatedAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return { file, doc };
}

/** Minimal glob → RegExp supporting **, *, ? and {a,b}. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      re += '(?:' + glob.slice(i + 1, end).split(',').map(escapeRe).join('|') + ')';
      i = end;
    } else re += escapeRe(c);
  }
  return new RegExp('^' + re + '$');
}

function escapeRe(s) { return s.replace(/[.+^${}()|[\]\\]/g, '\\$&'); }

export function matcher(globs) {
  const res = (globs || []).map(globToRegExp);
  return (file) => res.some((r) => r.test(file));
}
