// Git data extraction. Shells out to the local `git` binary; no dependencies.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const RS = '\x1e'; // record separator (start of commit)
const US = '\x1f'; // unit separator (between fields)
const GS = '\x1d'; // group separator (end of header, numstat follows)

export function git(repo, args, { allowFail = false, input } = {}) {
  try {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
      input,
    });
  } catch (err) {
    if (allowFail) return null;
    const msg = (err.stderr || err.message || '').toString().trim();
    throw new Error(`git ${args.join(' ')} failed: ${msg}`);
  }
}

/** Resolve repo root, git dir and basic HEAD info. Throws if not a repo. */
export function repoInfo(repoPath) {
  const repo = path.resolve(repoPath || process.cwd());
  const root = git(repo, ['rev-parse', '--show-toplevel']).trim();
  let gitDir = git(root, ['rev-parse', '--git-common-dir']).trim();
  if (!path.isAbsolute(gitDir)) gitDir = path.resolve(root, gitDir);
  const head = (git(root, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }) || '').trim() || null;
  const branch = (git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true }) || '').trim() || null;
  let defaultBranch = null;
  const originHead = (git(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'], { allowFail: true }) || '').trim();
  if (originHead) defaultBranch = originHead.replace(/^origin\//, '');
  else {
    for (const b of ['main', 'master', 'trunk', 'develop']) {
      if (git(root, ['rev-parse', '--verify', '-q', `refs/heads/${b}`], { allowFail: true })) { defaultBranch = b; break; }
    }
  }
  return { root, gitDir, name: path.basename(root), head, branch, defaultBranch };
}

/** All branch/tag/remote refs, keyed by the commit they point at. */
export function readRefs(root) {
  const out = git(root, [
    'for-each-ref',
    `--format=%(refname)${US}%(refname:short)${US}%(objectname)${US}%(*objectname)`,
    'refs/heads', 'refs/remotes', 'refs/tags',
  ], { allowFail: true }) || '';
  const refs = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const [full, short, obj, peeled] = line.split(US);
    if (full.endsWith('/HEAD')) continue;
    const kind = full.startsWith('refs/heads/') ? 'branch' : full.startsWith('refs/tags/') ? 'tag' : 'remote';
    refs.push({ name: short, kind, sha: peeled || obj });
  }
  return refs;
}

/** Normalise numstat rename notation (`a/{x => y}/b`, `x => y`) to the new path. */
export function normalizeRenamePath(p) {
  if (!p.includes(' => ')) return p;
  const brace = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (brace) return (brace[1] + brace[3] + brace[4]).replace(/\/\//g, '/');
  return p.split(' => ')[1];
}

/**
 * Read commits reachable from all refs (or a specific range), newest first in
 * topological order, with per-file numstat.
 */
export function readCommits(root, { limit = 400, range = null, all = true } = {}) {
  const fmt = `${RS}%H${US}%P${US}%an${US}%ae${US}%cn${US}%ce${US}%aI${US}%cI${US}%s${US}%B${GS}`;
  const args = ['log', '--topo-order', `--format=${fmt}`, '--numstat', '-M', `-n${limit + 1}`];
  if (range) args.push(range);
  else if (all) args.push('--branches', '--tags', '--remotes', 'HEAD');
  const out = git(root, args, { allowFail: true });
  if (!out) return { commits: [], truncated: false };
  const commits = [];
  for (const chunk of out.split(RS)) {
    if (!chunk.trim()) continue;
    const gsIdx = chunk.indexOf(GS);
    const header = gsIdx >= 0 ? chunk.slice(0, gsIdx) : chunk;
    const tail = gsIdx >= 0 ? chunk.slice(gsIdx + 1) : '';
    const [sha, parents, an, ae, cn, ce, ad, cd, subject, rawBody] = header.split(US);
    const fullMsg = (rawBody || '').replace(/\s+$/, '');
    const body = fullMsg.split('\n').slice(1).join('\n').replace(/^\s*\n/, '');
    const files = [];
    for (const line of tail.split('\n')) {
      const m = line.match(/^(-|\d+)\t(-|\d+)\t(.+)$/);
      if (!m) continue;
      const binary = m[1] === '-';
      files.push({
        path: normalizeRenamePath(m[3]),
        added: binary ? 0 : Number(m[1]),
        deleted: binary ? 0 : Number(m[2]),
        binary,
      });
    }
    commits.push({
      sha,
      short: sha.slice(0, 7),
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      author: an, email: ae, committer: cn, committerEmail: ce,
      date: ad, committedAt: cd,
      subject: subject || '',
      body,
      message: fullMsg,
      files,
    });
  }
  const truncated = commits.length > limit;
  if (truncated) commits.length = limit;
  return { commits, truncated };
}

/** File contents at a revision, or null if absent. */
export function showFile(root, rev, file) {
  return git(root, ['show', `${rev}:${file}`], { allowFail: true });
}

/** Cheap fingerprint of repo state used for live-reload change detection. */
export function fingerprint(root, extraFiles = []) {
  const refs = git(root, ['for-each-ref', '--format=%(objectname)%(refname)'], { allowFail: true }) || '';
  const head = git(root, ['rev-parse', '-q', 'HEAD'], { allowFail: true }) || '';
  let extra = '';
  for (const f of extraFiles) {
    try { extra += fs.statSync(f).mtimeMs; } catch { extra += '-'; }
  }
  return `${head.trim()}|${refs.length}|${hash(refs)}|${extra}`;
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
