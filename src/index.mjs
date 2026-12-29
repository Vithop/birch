// Public API: analyzeRepo() builds the full review model consumed by the UI,
// the MCP server and the CLI.
import { repoInfo, readRefs, readCommits } from './git.mjs';
import { loadConfig, loadGoal, loadInsights, birchPaths } from './config.mjs';
import { parseConventional, inferType, fileKind, areaOf, detectAgent } from './analyze/classify.mjs';
import { checkQuality } from './analyze/quality.mjs';
import { assessRisk } from './analyze/risk.mjs';
import { computeHotspots } from './analyze/hotspots.mjs';
import { computeHealth, sentimentOf } from './analyze/health.mjs';
import { computeThemes, computeGoalAlignment } from './analyze/direction.mjs';
import { analyzeBranches } from './analyze/branches.mjs';
import { buildStory } from './analyze/story.mjs';
import { layoutGraph } from './graph.mjs';

export { repoInfo } from './git.mjs';
export { saveGoal, saveInsights, loadGoal, loadInsights, birchPaths, loadConfig } from './config.mjs';

export const VERSION = '0.1.0';

export function analyzeRepo(repoPath, { limit = 400, range = null } = {}) {
  const info = repoInfo(repoPath);
  const config = loadConfig(info);
  const refs = readRefs(info.root);
  const { commits: raw, truncated } = readCommits(info.root, { limit, range });

  const refsBySha = new Map();
  for (const r of refs) {
    if (!refsBySha.has(r.sha)) refsBySha.set(r.sha, []);
    refsBySha.get(r.sha).push({ name: r.name, kind: r.kind });
  }

  const commits = raw.map((c) => {
    const isMerge = c.parents.length > 1;
    const files = c.files.map((f) => ({ ...f, kind: fileKind(f.path), area: areaOf(f.path, config.areaDepth) }));
    const areaChurn = {};
    for (const f of files) areaChurn[f.area] = (areaChurn[f.area] || 0) + f.added + f.deleted + 1;
    const areas = Object.entries(areaChurn).sort((a, b) => b[1] - a[1]).map(([a]) => a);
    const conventional = parseConventional(c.subject);
    const agent = detectAgent(c, config.agentPatterns);
    const commit = {
      ...c,
      files,
      isMerge,
      ...agent,
      conventional,
      type: isMerge ? 'merge' : conventional ? conventional.type : inferType(c.subject, files),
      scope: conventional?.scope || null,
      breaking: Boolean(conventional?.breaking) || /BREAKING CHANGE/.test(c.body),
      areas,
      primaryArea: areas[0] || null,
      refs: refsBySha.get(c.sha) || [],
      isHead: c.sha === info.head,
      stats: { files: files.length, added: files.reduce((s, f) => s + f.added, 0), deleted: files.reduce((s, f) => s + f.deleted, 0) },
    };
    commit.quality = checkQuality(commit, { conventional: config.conventionalCommits, limits: config.limits, isMerge });
    commit.risk = assessRisk(commit, { root: info.root, corePaths: config.corePaths, isMerge });
    commit.sentiment = sentimentOf(c.message);
    return commit;
  });

  const graph = layoutGraph(commits);
  const goal = loadGoal(info);
  const insights = loadInsights(info);
  const health = computeHealth(commits, config);
  const hotspots = computeHotspots(commits, config);
  const direction = computeThemes(commits, refs);
  const goalAlignment = computeGoalAlignment(commits, goal, config);
  if (goalAlignment) for (const c of commits) c.goal = goalAlignment.perCommit[c.sha] || null;
  const branches = analyzeBranches({
    root: info.root,
    refs,
    commits,
    defaultBranch: info.defaultBranch,
    headBranch: info.branch,
    insights,
  });
  const story = buildStory({
    repo: info.name,
    defaultBranch: info.defaultBranch,
    commits,
    refs,
    branches,
    health,
    goal: goalAlignment || (goal ? { goal } : null),
    insights,
  });

  const nonMerge = commits.filter((c) => !c.isMerge);
  const flagged = nonMerge.filter((c) => c.risk.flags.some((f) => f.severity === 'high'));

  return {
    version: VERSION,
    meta: {
      repo: info.name,
      root: info.root,
      head: info.head,
      branch: info.branch,
      defaultBranch: info.defaultBranch,
      generatedAt: new Date().toISOString(),
      commitCount: commits.length,
      truncated,
      range,
      limit,
    },
    summary: {
      commits: nonMerge.length,
      merges: commits.length - nonMerge.length,
      agentCommits: nonMerge.filter((c) => c.isAgent).length,
      humanCommits: nonMerge.filter((c) => !c.isAgent).length,
      branchCount: branches.length,
      activeBranches: branches.filter((b) => b.status === 'active').length,
      flaggedCommits: flagged.length,
      newDependencies: nonMerge.flatMap((c) => c.risk.deps.added.map((d) => ({ ...d, sha: c.sha }))),
      avgQuality: nonMerge.length ? Math.round(nonMerge.reduce((s, c) => s + c.quality.score, 0) / nonMerge.length) : null,
    },
    refs,
    branches,
    story,
    commits,
    graph,
    health,
    hotspots,
    direction,
    goal: goalAlignment || (goal ? { goal } : null),
    insights: insights ? { ...insights, stale: insights.headSha !== info.head } : null,
    config: { corePaths: config.corePaths, limits: config.limits, conventionalCommits: config.conventionalCommits, healthWindow: config.healthWindow },
    paths: birchPaths(info),
  };
}
