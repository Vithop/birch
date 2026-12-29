// Risk flags: core/sensitive paths touched and dependencies introduced/removed.
import path from 'node:path';
import { showFile } from '../git.mjs';
import { matcher } from '../config.mjs';

// Built-in sensitive path categories, always on (in addition to config.corePaths).
const SENSITIVE = [
  { kind: 'security', label: 'Auth / security', globs: ['**/auth/**', '**/security/**', '**/*auth*.{js,ts,py,go,rb,java,kt}', '**/*.rules', '**/firestore.rules', '**/storage.rules', '**/.env*', '**/secrets/**', '**/permissions*'] },
  { kind: 'schema', label: 'Schema / migrations', globs: ['**/migrations/**', '**/migrate/**', '**/schema.*', '**/*.sql', '**/*.prisma', '**/schema/**'] },
  { kind: 'ci', label: 'CI / release', globs: ['.github/workflows/**', '.gitlab-ci.yml', '.circleci/**', '**/Jenkinsfile', '**/release*.{yml,yaml,json}'] },
  { kind: 'infra', label: 'Infra / deploy', globs: ['**/Dockerfile*', '**/docker-compose*.{yml,yaml}', '**/*.tf', '**/k8s/**', '**/helm/**', '**/firebase.json', '**/apphosting.yaml', '**/app.yaml', '**/vercel.json', '**/netlify.toml'] },
  { kind: 'build', label: 'Build config', globs: ['**/tsconfig*.json', '**/vite.config.*', '**/webpack.config.*', '**/next.config.*', '**/babel.config.*', '**/Makefile', '**/CMakeLists.txt', '**/build.gradle*', '**/.eslintrc*', '**/eslint.config.*'] },
];
const SENSITIVE_MATCHERS = SENSITIVE.map((s) => ({ ...s, test: matcher(s.globs) }));

const MANIFESTS = {
  'package.json': parsePackageJson,
  'requirements.txt': parseRequirements,
  'requirements-dev.txt': parseRequirements,
  'pyproject.toml': parseTomlDeps,
  'Cargo.toml': parseTomlDeps,
  'go.mod': parseGoMod,
  'Gemfile': parseGemfile,
  'pubspec.yaml': parsePubspec,
  'composer.json': parseComposer,
};
const OTHER_MANIFESTS = /(^|\/)(pom\.xml|build\.gradle(\.kts)?|[^/]+\.csproj|Pipfile|setup\.py|setup\.cfg|deno\.json|bun\.lockb?)$/;
const LOCKFILES = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|pubspec\.lock)$/;

export function manifestParser(file) {
  const base = path.basename(file);
  if (MANIFESTS[base]) return MANIFESTS[base];
  if (/^requirements.*\.txt$/.test(base)) return parseRequirements;
  return null;
}

export function assessRisk(commit, { root, corePaths, isMerge }) {
  const flags = [];
  const isCore = matcher(corePaths);
  const coreFiles = [];
  const sensitive = new Map();
  for (const f of commit.files) {
    if (isCore(f.path)) coreFiles.push(f.path);
    for (const s of SENSITIVE_MATCHERS) {
      if (s.test(f.path)) {
        if (!sensitive.has(s.kind)) sensitive.set(s.kind, { label: s.label, files: [] });
        sensitive.get(s.kind).files.push(f.path);
      }
    }
  }
  if (coreFiles.length) {
    flags.push({ kind: 'core', severity: 'high', message: `Modifies core ${plural(coreFiles.length, 'file')}: ${list(coreFiles)}`, files: coreFiles });
  }
  for (const [kind, s] of sensitive) {
    flags.push({ kind, severity: kind === 'security' || kind === 'schema' ? 'high' : 'medium', message: `${s.label}: ${list(s.files)}`, files: s.files });
  }

  const deps = { added: [], removed: [], changed: [] };
  // Root commits introduce everything; flagging each dependency is noise.
  if (!isMerge && commit.parents.length) {
    for (const f of commit.files) {
      const parse = manifestParser(f.path);
      if (parse) {
        const after = depsAt(root, commit.sha, f.path, parse);
        const before = commit.parents[0] ? depsAt(root, commit.parents[0], f.path, parse) : {};
        diffDeps(before, after, f.path, deps);
      } else if (OTHER_MANIFESTS.test(f.path)) {
        flags.push({ kind: 'dependency', severity: 'medium', message: `Dependency manifest changed: ${f.path}`, files: [f.path] });
      }
    }
    const lockOnly = commit.files.some((f) => LOCKFILES.test(f.path)) && !commit.files.some((f) => manifestParser(f.path));
    if (lockOnly) flags.push({ kind: 'lockfile', severity: 'low', message: 'Lockfile changed without a manifest change.', files: commit.files.filter((f) => LOCKFILES.test(f.path)).map((f) => f.path) });
  }
  if (deps.added.length) {
    flags.push({ kind: 'dependency', severity: 'high', message: `Adds ${plural(deps.added.length, 'dependency', 'dependencies')}: ${deps.added.map((d) => d.name + (d.dev ? ' (dev)' : '')).join(', ')}` });
  }
  if (deps.removed.length) {
    flags.push({ kind: 'dependency', severity: 'low', message: `Removes ${plural(deps.removed.length, 'dependency', 'dependencies')}: ${deps.removed.map((d) => d.name).join(', ')}` });
  }
  if (deps.changed.length) {
    flags.push({ kind: 'dependency', severity: 'low', message: `Changes ${plural(deps.changed.length, 'dependency version', 'dependency versions')}: ${deps.changed.slice(0, 6).map((d) => `${d.name} ${d.from}→${d.to}`).join(', ')}` });
  }

  const deletedFiles = commit.files.filter((f) => f.deleted > 0 && f.added === 0).length;
  if (commit.stats.deleted > 400 && commit.stats.deleted > commit.stats.added * 3) {
    flags.push({ kind: 'deletion', severity: 'medium', message: `Large deletion: −${commit.stats.deleted} lines across ${deletedFiles || commit.stats.files} files.` });
  }
  const touchesSource = commit.files.some((f) => f.kind === 'source');
  const touchesTests = commit.files.some((f) => f.kind === 'test');
  if (['feat', 'fix'].includes(commit.type) && touchesSource && !touchesTests && commit.stats.added > 40) {
    flags.push({ kind: 'untested', severity: 'medium', message: `${commit.type === 'feat' ? 'Feature' : 'Fix'} without test changes.` });
  }
  return { flags, deps };
}

function depsAt(root, rev, file, parse) {
  const text = showFile(root, rev, file);
  if (text == null) return {};
  try { return parse(text); } catch { return {}; }
}

function diffDeps(before, after, manifest, out) {
  for (const [name, d] of Object.entries(after)) {
    if (!(name in before)) out.added.push({ name, version: d.version, dev: d.dev, manifest });
    else if (before[name].version !== d.version) out.changed.push({ name, from: before[name].version, to: d.version, manifest });
  }
  for (const [name, d] of Object.entries(before)) {
    if (!(name in after)) out.removed.push({ name, version: d.version, dev: d.dev, manifest });
  }
}

function parsePackageJson(text) {
  const j = JSON.parse(text);
  const out = {};
  for (const [key, dev] of [['dependencies', false], ['peerDependencies', false], ['optionalDependencies', false], ['devDependencies', true]]) {
    for (const [n, v] of Object.entries(j[key] || {})) out[n] = { version: String(v), dev };
  }
  return out;
}
function parseComposer(text) {
  const j = JSON.parse(text);
  const out = {};
  for (const [n, v] of Object.entries(j.require || {})) out[n] = { version: v, dev: false };
  for (const [n, v] of Object.entries(j['require-dev'] || {})) out[n] = { version: v, dev: true };
  return out;
}
function parseRequirements(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line || line.startsWith('-')) continue;
    const m = line.match(/^([A-Za-z0-9_.\-[\]]+)\s*(.*)$/);
    if (m) out[m[1].toLowerCase().replace(/\[.*\]/, '')] = { version: m[2] || '*', dev: false };
  }
  return out;
}
function parseTomlDeps(text) {
  const out = {};
  let section = '';
  let inArray = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const sec = line.match(/^\[+([^\]]+)\]+$/);
    if (sec) { section = sec[1]; inArray = false; continue; }
    const dev = /dev|test/.test(section);
    if (/dependencies\s*=\s*\[/.test(line)) inArray = true;
    if (inArray) {
      for (const m of line.matchAll(/"([A-Za-z0-9_.\-]+)\s*([^"]*)"/g)) out[m[1].toLowerCase()] = { version: m[2] || '*', dev };
      if (line.includes(']')) inArray = false;
      continue;
    }
    if (/dependencies/.test(section)) {
      const kv = line.match(/^([A-Za-z0-9_.\-]+)\s*=\s*(.+)$/);
      if (kv && kv[1] !== 'python') {
        const ver = (kv[2].match(/version\s*=\s*"([^"]+)"/) || kv[2].match(/^"([^"]+)"/) || [null, '*'])[1];
        out[kv[1].toLowerCase()] = { version: ver, dev };
      }
    }
  }
  return out;
}
function parseGoMod(text) {
  const out = {};
  let block = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*/, '').trim();
    if (/^require\s*\($/.test(line)) { block = true; continue; }
    if (block && line === ')') { block = false; continue; }
    const m = block ? line.match(/^(\S+)\s+(\S+)/) : line.match(/^require\s+(\S+)\s+(\S+)/);
    if (m) out[m[1]] = { version: m[2], dev: false };
  }
  return out;
}
function parseGemfile(text) {
  const out = {};
  for (const m of text.matchAll(/^\s*gem\s+['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/gm)) out[m[1]] = { version: m[2] || '*', dev: false };
  return out;
}
function parsePubspec(text) {
  const out = {};
  let section = null;
  for (const raw of text.split('\n')) {
    if (/^\S/.test(raw)) { section = /^(dev_)?dependencies:/.test(raw) ? raw.trim() : null; continue; }
    const m = raw.match(/^ {2}([A-Za-z0-9_]+):\s*(.*)$/);
    if (section && m) out[m[1]] = { version: m[2] || '*', dev: section.startsWith('dev_') };
  }
  return out;
}

function plural(n, one, many = one + 's') { return `${n} ${n === 1 ? one : many}`; }
function list(files, max = 3) { return files.slice(0, max).join(', ') + (files.length > max ? ` +${files.length - max} more` : ''); }
