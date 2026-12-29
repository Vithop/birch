// Direction: heuristic themes, milestones and goal alignment. These are the
// fallback when the agent hasn't published AI insights; AI insights (if any)
// are layered on top in the UI.

const STOP = new Set(('a an the and or but of to in on for with without from by at as is are be been being it its this that these those we our you your ' +
  'should must will would can could may might into onto over under about via per make makes made use uses using add adds new more less than then ' +
  'so such also just only very each every any all some get set update updates feature features project app code support ensure allow allows ' +
  'want need needs like etc goal goals build building work').split(/\s+/));

export function tokens(text) {
  return (text.toLowerCase().match(/[a-z][a-z0-9]+/g) || [])
    .map((w) => w.replace(/(ing|ed|es|s)$/, ''))
    .filter((w) => w.length > 2 && !STOP.has(w));
}

function humanize(key, kind) {
  if (key === '(root)') return 'Root files';
  if (kind === 'area') return key;
  return key.replace(/[-_]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

export function computeThemes(commits, refs) {
  const chron = commits.filter((c) => !c.isMerge).slice().reverse();
  const groups = new Map();
  for (const c of chron) {
    const key = c.conventional?.scope ? `scope:${c.conventional.scope.toLowerCase()}` : c.primaryArea ? `area:${c.primaryArea}` : `type:${c.type}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const recentShas = new Set(commits.filter((c) => !c.isMerge).slice(0, 10).map((c) => c.sha));
  const themes = [];
  const misc = [];
  for (const [key, list] of groups) {
    if (list.length < 2) { misc.push(...list); continue; }
    const types = {};
    for (const c of list) types[c.type] = (types[c.type] || 0) + 1;
    const dominant = Object.entries(types).sort((a, b) => b[1] - a[1])[0][0];
    const areaCounts = {};
    for (const c of list) for (const a of c.areas) areaCounts[a] = (areaCounts[a] || 0) + 1;
    themes.push({
      id: key,
      title: humanize(key.split(':')[1], key.split(':')[0]),
      kind: key.split(':')[0],
      dominantType: dominant,
      types,
      commits: list.map((c) => c.sha),
      count: list.length,
      agentShare: list.filter((c) => c.isAgent).length / list.length,
      churn: list.reduce((s, c) => s + c.stats.added + c.stats.deleted, 0),
      areas: Object.entries(areaCounts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a]) => a),
      start: list[0].date,
      end: list[list.length - 1].date,
      active: list.some((c) => recentShas.has(c.sha)),
    });
  }
  if (misc.length) {
    themes.push({
      id: 'misc', title: 'Scattered changes', kind: 'misc', dominantType: 'chore', types: {}, commits: misc.map((c) => c.sha), count: misc.length,
      agentShare: misc.filter((c) => c.isAgent).length / misc.length, churn: misc.reduce((s, c) => s + c.stats.added + c.stats.deleted, 0),
      areas: [], start: misc[0].date, end: misc[misc.length - 1].date, active: misc.some((c) => recentShas.has(c.sha)),
    });
  }
  themes.sort((a, b) => b.end.localeCompare(a.end));

  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const milestones = [];
  for (const r of refs) {
    if (r.kind === 'tag' && bySha.has(r.sha)) milestones.push({ kind: 'tag', label: r.name, sha: r.sha, date: bySha.get(r.sha).date });
  }
  for (const c of commits) {
    if (c.isMerge) milestones.push({ kind: 'merge', label: c.subject.replace(/^Merge (branch|pull request) /, '').slice(0, 60), sha: c.sha, date: c.date });
  }
  milestones.sort((a, b) => b.date.localeCompare(a.date));
  return { themes, milestones: milestones.slice(0, 30) };
}

export function computeGoalAlignment(commits, goal, { healthWindow }) {
  if (!goal) return null;
  const goalTokens = [...new Set(tokens(goal.text))];
  if (!goalTokens.length) return { goal, keywords: [], perCommit: {}, drift: null };
  const gset = new Set(goalTokens);
  const perCommit = {};
  for (const c of commits) {
    if (c.isMerge) continue;
    const t = new Set(tokens(`${c.subject} ${c.body} ${c.files.map((f) => f.path.replace(/[/._-]/g, ' ')).join(' ')}`));
    const hits = [...t].filter((w) => gset.has(w) || (w.length >= 4 && goalTokens.some((g) => g.length >= 4 && (g.startsWith(w) || w.startsWith(g)))));
    const label = hits.length >= 2 ? 'aligned' : hits.length === 1 ? 'partial' : ['docs', 'test', 'ci', 'build', 'style'].includes(c.type) ? 'supporting' : 'unrelated';
    perCommit[c.sha] = { label, hits: hits.slice(0, 6) };
  }
  const recent = commits.filter((c) => !c.isMerge).slice(0, healthWindow);
  const recentAgent = recent.filter((c) => c.isAgent);
  const base = recentAgent.length ? recentAgent : recent;
  const unrelated = base.filter((c) => perCommit[c.sha]?.label === 'unrelated').length;
  const aligned = base.filter((c) => ['aligned', 'partial'].includes(perCommit[c.sha]?.label)).length;
  return {
    goal,
    keywords: goalTokens.slice(0, 30),
    perCommit,
    alignment: base.length ? aligned / base.length : null,
    drift: base.length ? unrelated / base.length : null,
    basis: recentAgent.length ? 'recent agent commits' : 'recent commits',
  };
}
