// Per-commit classification: who made it, what kind of change, which areas.

const CONVENTIONAL = /^(?<type>[a-zA-Z]+)(?:\((?<scope>[^)]+)\))?(?<breaking>!)?:\s+(?<desc>.+)$/;
export const CONVENTIONAL_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'];

const CONTAINER_DIRS = new Set(['src', 'packages', 'apps', 'services', 'libs', 'lib', 'modules', 'crates', 'cmd', 'internal', 'pkg', 'components', 'app']);

export function parseConventional(subject) {
  const m = subject.match(CONVENTIONAL);
  if (!m) return null;
  return {
    type: m.groups.type.toLowerCase(),
    scope: m.groups.scope || null,
    breaking: Boolean(m.groups.breaking),
    desc: m.groups.desc,
  };
}

/** Infer a change type for non-conventional subjects from leading verbs. */
export function inferType(subject, files) {
  const s = subject.toLowerCase();
  if (/^revert\b/.test(s)) return 'revert';
  if (/^merge\b/.test(s)) return 'merge';
  if (/\b(fix|bug|hotfix|patch|resolve[sd]?|repair)\b/.test(s)) return 'fix';
  if (/^(add|implement|introduce|create|support|enable)\b/.test(s)) return 'feat';
  if (/\b(refactor|restructure|reorganize|rename|extract|simplify|clean ?up)\b/.test(s)) return 'refactor';
  if (/\b(doc|docs|readme|documentation|comment)\b/.test(s)) return 'docs';
  if (/\b(test|tests|spec|coverage)\b/.test(s)) return 'test';
  if (/\b(perf|performance|optimi[sz]e|speed ?up|faster)\b/.test(s)) return 'perf';
  if (/\b(bump|upgrade|deps?|dependenc(y|ies)|build|release|version)\b/.test(s)) return 'build';
  if (/\b(ci|workflow|pipeline)\b/.test(s)) return 'ci';
  if (files.length && files.every((f) => fileKind(f.path) === 'docs')) return 'docs';
  if (files.length && files.every((f) => fileKind(f.path) === 'test')) return 'test';
  return 'chore';
}

export function fileKind(p) {
  const lower = p.toLowerCase();
  if (/(^|\/)(__tests__|tests?|spec|e2e)(\/|$)|\.(test|spec)\.[a-z]+$|_test\.(go|py|rb)$|(^|\/)test_[^/]+\.py$/.test(lower)) return 'test';
  if (/\.(md|mdx|rst|txt|adoc)$/.test(lower) || /(^|\/)docs?\//.test(lower)) return 'docs';
  if (/(^|\/)\.github\/|(^|\/)\.gitlab-ci|(^|\/)\.circleci\/|jenkinsfile$/.test(lower)) return 'ci';
  if (/\.(json|ya?ml|toml|ini|cfg|conf|env|lock)$|(^|\/)\.[^/]+rc$|dockerfile|makefile$/.test(lower)) return 'config';
  if (/\.(png|jpe?g|gif|svg|ico|webp|woff2?|ttf|mp4|mp3|pdf)$/.test(lower)) return 'asset';
  return 'source';
}

export function areaOf(p, depth = 'auto') {
  const parts = p.split('/');
  if (parts.length === 1) return '(root)';
  if (depth === 'auto') {
    if (CONTAINER_DIRS.has(parts[0]) && parts.length > 2) return parts.slice(0, 2).join('/');
    return parts[0];
  }
  const d = Math.max(1, Math.min(Number(depth) || 1, parts.length - 1));
  return parts.slice(0, d).join('/');
}

/** Decide whether a commit was authored (or co-authored) by an AI agent. */
export function detectAgent(commit, patterns) {
  const re = new RegExp(patterns.join('|'), 'i');
  const coAuthors = [...commit.message.matchAll(/^co-authored-by:\s*(.+)$/gim)].map((m) => m[1].trim());
  const agentTrailer = commit.message.match(/^(?:generated-by|agent|x-agent|ai-agent):\s*(.+)$/im);
  const candidates = [
    [`${commit.author} <${commit.email}>`, 'author'],
    [`${commit.committer} <${commit.committerEmail}>`, 'committer'],
    ...coAuthors.map((c) => [c, 'co-author']),
  ];
  if (agentTrailer) return { isAgent: true, agentName: agentTrailer[1].trim(), via: 'trailer' };
  if (/generated with \[?(claude|antigravity|gemini|codex|cursor)/i.test(commit.message)) {
    const name = commit.message.match(/generated with \[?([a-z ]+)/i)[1].trim();
    return { isAgent: true, agentName: name, via: 'message' };
  }
  for (const [who, via] of candidates) {
    if (re.test(who)) return { isAgent: true, agentName: who.replace(/\s*<.*>$/, ''), via };
  }
  return { isAgent: false, agentName: null, via: null };
}
