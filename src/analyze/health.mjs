// Project health: a composite score built from commit hygiene, stability,
// testing discipline, commit shape, rework, risk exposure and the "mood" of
// commit messages (lexicon-based sentiment).

const NEG = {
  fix: 0.4, fixes: 0.4, fixed: 0.4, bug: 0.6, bugs: 0.6, broken: 1, break: 0.6, breaks: 0.6, hack: 1, hacky: 1, workaround: 0.9,
  revert: 1, reverts: 1, reverted: 1, oops: 1, typo: 0.4, temp: 0.7, temporary: 0.7, wip: 0.8, hotfix: 0.9, regression: 1,
  crash: 1, crashes: 1, fail: 0.8, fails: 0.8, failing: 0.8, failure: 0.8, flaky: 1, again: 0.6, finally: 0.5, ugh: 1,
  todo: 0.4, kludge: 1, dirty: 0.8, quick: 0.4, band: 0.3, patch: 0.4, undo: 0.8, rollback: 1, issue: 0.3, error: 0.5,
  errors: 0.5, wrong: 0.8, mistake: 0.9, missing: 0.4, disable: 0.5, disabled: 0.5, skip: 0.5, skipped: 0.5,
  deprecated: 0.3, debt: 0.7, mess: 1, messy: 1, desperate: 1, attempt: 0.5, try: 0.4, trying: 0.5, maybe: 0.5,
};
const POS = {
  add: 0.4, adds: 0.4, implement: 0.6, implements: 0.6, improve: 0.8, improves: 0.8, improved: 0.8, optimize: 0.8,
  optimise: 0.8, refactor: 0.5, clean: 0.6, cleanup: 0.6, test: 0.5, tests: 0.5, document: 0.6, docs: 0.5, support: 0.5,
  simplify: 0.9, simplifies: 0.9, enhance: 0.8, introduce: 0.5, release: 0.6, polish: 0.7, harden: 0.9, stabilize: 0.9,
  faster: 0.8, speed: 0.6, coverage: 0.7, robust: 0.9, complete: 0.7, completes: 0.7, ship: 0.7, launch: 0.7, extract: 0.5,
  modularize: 0.8, consolidate: 0.7, validate: 0.6, secure: 0.7, feat: 0.4, perf: 0.6,
};

export const TRAILER = /^(?:[A-Z][\w-]*-by|Change-Id|Generated-by|Agent|Refs|Fixes):.*$/gm;

export function sentimentOf(text) {
  const words = text.replace(TRAILER, ' ').toLowerCase().match(/[a-z]+/g) || [];
  let pos = 0, neg = 0;
  const hits = [];
  for (const w of words) {
    if (POS[w]) { pos += POS[w]; hits.push('+' + w); }
    if (NEG[w]) { neg += NEG[w]; hits.push('-' + w); }
  }
  const total = pos + neg;
  const score = total ? (pos - neg) / (total + 1) : 0;
  return { score: Math.max(-1, Math.min(1, score)), hits: [...new Set(hits)].slice(0, 6) };
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));

function windowStats(commits) {
  const real = commits.filter((c) => !c.isMerge);
  const n = real.length;
  if (!n) return null;
  const avg = (f) => real.reduce((s, c) => s + f(c), 0) / n;

  const quality = avg((c) => c.quality.score);
  const fixes = real.filter((c) => c.type === 'fix').length;
  const reverts = real.filter((c) => c.type === 'revert').length;
  const instability = (fixes + 2 * reverts) / n;
  const srcCommits = real.filter((c) => c.files.some((f) => f.kind === 'source'));
  const testRatio = srcCommits.length ? srcCommits.filter((c) => c.files.some((f) => f.kind === 'test')).length / srcCommits.length : 1;
  const oversized = real.filter((c) => c.quality.issues.some((i) => ['oversized', 'many-files', 'mixed-concerns'].includes(i.code))).length / n;

  // Rework: share of churn landing on files touched 3+ times inside the window.
  const touches = new Map();
  for (const c of real) for (const f of c.files) touches.set(f.path, (touches.get(f.path) || 0) + 1);
  let churn = 0, rework = 0;
  for (const c of real) for (const f of c.files) {
    const ch = f.added + f.deleted; churn += ch;
    if (touches.get(f.path) >= 3 && f.kind !== 'test' && f.kind !== 'docs') rework += ch;
  }
  const reworkRate = churn ? rework / churn : 0;
  // Risk is about what the agent is doing; fall back to everyone if no agent commits.
  const riskBase = real.some((c) => c.isAgent) ? real.filter((c) => c.isAgent) : real;
  const highFlags = riskBase.reduce((s, c) => s + c.risk.flags.filter((f) => f.severity === 'high' && f.kind !== 'dependency').length, 0);
  const newDeps = riskBase.reduce((s, c) => s + c.risk.deps.added.length, 0);
  const sentiment = avg((c) => c.sentiment.score);
  const agentShare = real.filter((c) => c.isAgent).length / n;

  const indicators = [
    { id: 'quality', label: 'Commit messages', weight: 0.2, score: quality, value: `${Math.round(quality)}/100 avg`, detail: 'Average message & shape quality (vague subjects, missing bodies, conventional format).' },
    { id: 'stability', label: 'Stability', weight: 0.2, score: 100 * (1 - clamp01((instability - 0.15) / 0.35)), value: `${fixes} fixes, ${reverts} reverts`, detail: 'Share of commits that fix or revert earlier work. A rising fix ratio means the agent is going in circles.' },
    { id: 'testing', label: 'Test discipline', weight: 0.15, score: 100 * clamp01(testRatio / 0.5), value: `${Math.round(testRatio * 100)}% of code commits touch tests`, detail: 'Code-changing commits that also add or update tests.' },
    { id: 'shape', label: 'Commit focus', weight: 0.15, score: 100 * (1 - clamp01(oversized * 2)), value: `${Math.round(oversized * 100)}% oversized/mixed`, detail: 'Commits that are too large or span too many areas to review as a unit.' },
    { id: 'rework', label: 'Rework / thrash', weight: 0.1, score: 100 * (1 - clamp01((reworkRate - 0.3) / 0.5)), value: `${Math.round(reworkRate * 100)}% of churn on re-edited files`, detail: 'Churn on files edited 3+ times in the window — a sign of thrashing on the same code.' },
    { id: 'risk', label: 'Risk exposure', weight: 0.1, score: Math.max(0, 100 - 6 * highFlags - 5 * newDeps), value: `${highFlags} high-risk flags, ${newDeps} new deps`, detail: 'Core/security/schema modifications and newly introduced dependencies.' },
    { id: 'sentiment', label: 'Message sentiment', weight: 0.1, score: 50 + 50 * sentiment, value: sentimentLabel(sentiment), detail: 'Tone of commit messages: "hack", "revert", "again", "broken" vs "improve", "simplify", "test".' },
  ].map((i) => ({ ...i, score: Math.round(i.score), status: i.score >= 75 ? 'good' : i.score >= 50 ? 'watch' : 'bad' }));

  const score = Math.round(indicators.reduce((s, i) => s + i.score * i.weight, 0) / indicators.reduce((s, i) => s + i.weight, 0));
  return { n, score, indicators, sentiment, agentShare, newDeps, highFlags };
}

export function sentimentLabel(s) {
  if (s > 0.35) return 'Upbeat';
  if (s > 0.1) return 'Positive';
  if (s > -0.1) return 'Neutral';
  if (s > -0.35) return 'Strained';
  return 'Frustrated';
}

export function moodOf(score) {
  if (score >= 80) return 'Thriving';
  if (score >= 65) return 'Healthy';
  if (score >= 50) return 'Needs attention';
  return 'Struggling';
}

export function computeHealth(commits, { healthWindow }) {
  const cur = windowStats(commits.slice(0, healthWindow));
  const prev = windowStats(commits.slice(healthWindow, healthWindow * 2));
  const chron = commits.filter((c) => !c.isMerge).slice().reverse();
  const series = chron.map((c, i) => {
    const win = chron.slice(Math.max(0, i - 4), i + 1);
    return {
      sha: c.sha, date: c.date,
      sentiment: +c.sentiment.score.toFixed(2),
      quality: c.quality.score,
      rollingSentiment: +(win.reduce((s, x) => s + x.sentiment.score, 0) / win.length).toFixed(2),
      rollingQuality: Math.round(win.reduce((s, x) => s + x.quality.score, 0) / win.length),
    };
  });
  if (!cur) return { score: null, mood: 'No data', indicators: [], series, trend: 0 };
  const trend = prev ? cur.score - prev.score : 0;
  return {
    score: cur.score,
    mood: moodOf(cur.score),
    sentiment: { score: +cur.sentiment.toFixed(2), label: sentimentLabel(cur.sentiment) },
    trend,
    previousScore: prev ? prev.score : null,
    window: cur.n,
    agentShare: cur.agentShare,
    indicators: cur.indicators,
    series,
  };
}
