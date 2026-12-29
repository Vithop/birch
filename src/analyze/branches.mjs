// Branch analysis: computes ahead/behind counts, merge status, branch-specific
// commits, stats, and a concise 2-sentence summary of what is being developed.
import { git } from '../git.mjs';

function plural(n, one, many = one + 's') {
  return `${n} ${n === 1 ? one : many}`;
}

function cleanBranchTopic(name) {
  return name
    .replace(/^(refs\/heads\/|origin\/)/, '')
    .replace(/^(feat|feature|fix|bugfix|hotfix|agent|chore|refactor|docs|test|release|wip)\//i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
}

function listPhrase(items, max = 3) {
  const unique = [...new Set(items.filter(Boolean))].slice(0, max);
  if (!unique.length) return '';
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique.slice(0, -1).join(', ')}, and ${unique[unique.length - 1]}`;
}

function describeWork(branchName, commits, areas, isDefault) {
  const topic = cleanBranchTopic(branchName);
  const nonMerge = commits.filter((c) => !c.isMerge);
  const meaningful = (c) => {
    const s = (c.conventional?.desc || c.subject || '').trim();
    return s.length >= 6 && !/^(wip|tmp|temp|fix|update|minor|misc|revert\b|ignore\b)/i.test(s);
  };
  const prioritized = [
    ...nonMerge.filter((c) => c.type === 'feat' && meaningful(c)),
    ...nonMerge.filter((c) => c.type === 'fix' && meaningful(c)),
    ...nonMerge.filter(meaningful),
  ];
  const subjects = prioritized.map((c) => (c.conventional?.desc || c.subject || '').trim());

  const areaText = listPhrase(areas.slice(0, 3));
  const counts = {};
  for (const c of nonMerge) counts[c.type] = (counts[c.type] || 0) + 1;
  const knownTypes = new Set(['feat', 'fix', 'refactor', 'docs', 'test', 'perf', 'build', 'ci', 'revert']);
  const topTypes = Object.entries(counts)
    .filter(([t]) => knownTypes.has(t))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([t]) => t);

  const typeLabel = {
    feat: 'new features',
    fix: 'bug fixes',
    refactor: 'refactoring',
    docs: 'documentation',
    test: 'test coverage',
    perf: 'performance work',
    build: 'build and dependency updates',
    ci: 'CI workflow updates',
    revert: 'reverts',
    chore: 'maintenance work',
  };

  const focusPhrase = topTypes.length
    ? listPhrase(topTypes.map((t) => typeLabel[t] || t))
    : 'incremental updates';

  const sample = subjects[0]
    ? subjects[0].replace(/\.$/, '').charAt(0).toLowerCase() + subjects[0].replace(/\.$/, '').slice(1)
    : null;

  if (isDefault) {
    if (areaText) {
      return `The primary ${branchName} branch tracks ${focusPhrase} across ${areaText}, most recently working to ${sample || 'advance the codebase'}.`;
    }
    return `The primary ${branchName} branch tracks ${focusPhrase}, most recently working to ${sample || 'advance the codebase'}.`;
  }

  const label = topic && topic.toLowerCase() !== branchName.toLowerCase()
    ? `${branchName} (${topic})`
    : branchName;

  if (areaText && sample) {
    return `${label} focuses on ${focusPhrase} in ${areaText}, including work to ${sample}.`;
  }
  if (areaText) {
    return `${label} develops ${focusPhrase} across ${areaText}.`;
  }
  if (sample) {
    return `${label} focuses on work to ${sample}.`;
  }
  return `${label} contains ${plural(nonMerge.length, 'commit')} of ${focusPhrase}.`;
}

function describeStatus({ isDefault, status, ahead, behind, defaultBranch, commits, flagged, newDeps, hasTests, toneLabel }) {
  const real = commits.filter((c) => !c.isMerge);
  const added = real.reduce((s, c) => s + c.stats.added, 0);
  const deleted = real.reduce((s, c) => s + c.stats.deleted, 0);
  let base;

  if (isDefault) {
    base = `It spans ${plural(real.length, 'commit')} (+${added.toLocaleString()}/−${deleted.toLocaleString()} lines)`;
  } else if (status === 'merged') {
    base = `It has been merged into ${defaultBranch || 'the default branch'} (${plural(real.length, 'commit')}, +${added.toLocaleString()}/−${deleted.toLocaleString()} lines)`;
  } else if (status === 'active') {
    const rel = behind > 0
      ? `is ${plural(ahead, 'commit')} ahead and ${behind} behind ${defaultBranch || 'main'}`
      : `is ${plural(ahead, 'commit')} ahead of ${defaultBranch || 'main'}`;
    base = `It ${rel} (+${added.toLocaleString()}/−${deleted.toLocaleString()} lines)`;
  } else {
    base = `It is even with ${defaultBranch || 'main'}`;
  }

  const notes = [];
  if (newDeps.length) notes.push(`adds ${plural(newDeps.length, 'new dependency', 'new dependencies')} (${listPhrase(newDeps.map((d) => d.name), 3)})`);
  if (flagged > 0) notes.push(`flags ${plural(flagged, 'high-risk commit')}`);
  if (!hasTests && real.some((c) => ['feat', 'fix'].includes(c.type))) notes.push('still lacks test updates');
  else if (hasTests && !isDefault) notes.push('includes tests');
  if (toneLabel === 'Strained' || toneLabel === 'Frustrated') notes.push(`has a ${toneLabel.toLowerCase()} commit tone`);

  if (notes.length === 1) return `${base}, and ${notes[0]}.`;
  if (notes.length > 1) return `${base}; it ${listPhrase(notes, 3)}.`;
  return `${base} with a ${toneLabel.toLowerCase()} overall tone.`;
}

function revListCount(root, range) {
  const out = git(root, ['rev-list', '--count', range], { allowFail: true });
  if (out == null) return 0;
  return Number(out.trim()) || 0;
}

function revListShas(root, spec, limit = 120) {
  const out = git(root, ['rev-list', `-n${limit}`, spec], { allowFail: true });
  if (!out) return [];
  return out.trim().split('\n').filter(Boolean);
}

function isAncestor(root, ancestor, descendant) {
  if (!ancestor || !descendant) return false;
  try {
    git(root, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

export function analyzeBranches({ root, refs, commits, defaultBranch, headBranch, insights }) {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const localBranches = refs.filter((r) => r.kind === 'branch');
  if (!localBranches.length) return [];

  const defName = defaultBranch && localBranches.some((b) => b.name === defaultBranch)
    ? defaultBranch
    : (headBranch && localBranches.some((b) => b.name === headBranch) ? headBranch : localBranches[0].name);
  const defRef = localBranches.find((b) => b.name === defName);
  const aiSummaries = insights?.branchSummaries || {};

  const results = localBranches.map((b) => {
    const isDefault = b.name === defName;
    let ahead = 0;
    let behind = 0;
    let status = 'default';
    let branchCommits = [];

    if (isDefault) {
      status = 'default';
      // Commits reachable from default branch (capped to analyzed commits).
      const shas = new Set(revListShas(root, `refs/heads/${b.name}`, Math.max(commits.length, 200)));
      branchCommits = commits.filter((c) => shas.has(c.sha));
    } else if (defRef) {
      ahead = revListCount(root, `${defRef.name}..${b.name}`);
      behind = revListCount(root, `${b.name}..${defRef.name}`);
      if (ahead > 0) {
        status = 'active';
        const shas = new Set(revListShas(root, `${defRef.name}..${b.name}`, 200));
        branchCommits = commits.filter((c) => shas.has(c.sha));
      } else if (isAncestor(root, b.sha, defRef.sha)) {
        status = behind > 0 ? 'merged' : 'even';
        // Find commits from this branch tip before its fork point by taking
        // recent commits reachable from the branch tip (excluding the whole history).
        const shas = revListShas(root, `refs/heads/${b.name}`, 20);
        const defFirstParent = new Set(
          (git(root, ['rev-list', '--first-parent', `refs/heads/${defName}`], { allowFail: true }) || '')
            .trim()
            .split('\n')
            .filter(Boolean)
        );
        const topic = shas.filter((s) => !defFirstParent.has(s)).map((s) => bySha.get(s)).filter(Boolean);
        branchCommits = topic.length ? topic : shas.slice(0, 6).map((s) => bySha.get(s)).filter(Boolean);
      } else {
        status = 'even';
        branchCommits = bySha.has(b.sha) ? [bySha.get(b.sha)] : [];
      }
    }

    const nonMerge = branchCommits.filter((c) => !c.isMerge);
    const areaChurn = {};
    for (const c of nonMerge) {
      for (const f of c.files) {
        areaChurn[f.area] = (areaChurn[f.area] || 0) + f.added + f.deleted + 1;
      }
    }
    const areas = Object.entries(areaChurn).sort((a, b) => b[1] - a[1]).map(([a]) => a);
    const added = nonMerge.reduce((s, c) => s + c.stats.added, 0);
    const deleted = nonMerge.reduce((s, c) => s + c.stats.deleted, 0);
    const flagged = nonMerge.filter((c) => c.risk.flags.some((f) => f.severity === 'high')).length;
    const newDeps = nonMerge.flatMap((c) => c.risk.deps.added);
    const hasTests = nonMerge.some((c) => c.files.some((f) => f.kind === 'test'));
    const avgQuality = nonMerge.length
      ? Math.round(nonMerge.reduce((s, c) => s + c.quality.score, 0) / nonMerge.length)
      : null;
    const avgSent = nonMerge.length
      ? nonMerge.reduce((s, c) => s + c.sentiment.score, 0) / nonMerge.length
      : 0;
    const toneLabel = avgSent > 0.35 ? 'Upbeat' : avgSent > 0.1 ? 'Positive' : avgSent > -0.1 ? 'Neutral' : avgSent > -0.35 ? 'Strained' : 'Frustrated';

    const tip = bySha.get(b.sha);
    const firstDate = nonMerge.length ? nonMerge[nonMerge.length - 1].date : (tip?.date || null);
    const lastDate = tip?.date || (nonMerge[0]?.date || null);

    const heuristicSummary = [
      describeWork(b.name, branchCommits, areas, isDefault),
      describeStatus({ isDefault, status, ahead, behind, defaultBranch: defName, commits: branchCommits, flagged, newDeps, hasTests, toneLabel }),
    ].join(' ');

    const aiText = typeof aiSummaries[b.name] === 'string' && aiSummaries[b.name].trim() ? aiSummaries[b.name].trim() : null;

    return {
      name: b.name,
      sha: b.sha,
      short: b.sha.slice(0, 7),
      isDefault,
      isCurrent: b.name === headBranch,
      status,
      ahead,
      behind,
      summary: aiText || heuristicSummary,
      summarySource: aiText ? 'ai' : 'auto',
      stats: {
        commits: nonMerge.length,
        totalCommits: branchCommits.length,
        added,
        deleted,
        flagged,
        newDeps: newDeps.length,
        hasTests,
        avgQuality,
      },
      newDependencies: newDeps.map((d) => ({ name: d.name, version: d.version, dev: d.dev })),
      sentiment: { score: +avgSent.toFixed(2), label: toneLabel },
      areas: areas.slice(0, 5),
      lastSubject: tip?.subject || '',
      firstDate,
      lastDate,
      commitShas: branchCommits.map((c) => c.sha),
    };
  });

  // Sort: default first, then active (most recent), then merged/even.
  const order = { default: 0, active: 1, merged: 2, even: 3 };
  return results.sort((a, b) => {
    const oa = order[a.status] ?? 9;
    const ob = order[b.status] ?? 9;
    if (oa !== ob) return oa - ob;
    return (b.lastDate || '').localeCompare(a.lastDate || '');
  });
}
