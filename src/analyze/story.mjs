// Story Mode: reconstructs a chronological, chapter-by-chapter narrative of how
// the project started, developed, branched out, merged, and reached today.

function listPhrase(items, max = 3) {
  const unique = [...new Set(items.filter(Boolean))].slice(0, max);
  if (!unique.length) return '';
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique.slice(0, -1).join(', ')}, and ${unique[unique.length - 1]}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function cleanSubject(c) {
  return (c.conventional?.desc || c.subject || '').replace(/\.$/, '').trim();
}

function topicOf(commits) {
  const areaCount = {};
  const scopeCount = {};
  for (const c of commits) {
    if (c.isMerge) continue;
    if (c.scope) scopeCount[c.scope] = (scopeCount[c.scope] || 0) + 1;
    if (c.primaryArea && c.primaryArea !== '(root)') areaCount[c.primaryArea] = (areaCount[c.primaryArea] || 0) + 1;
  }
  const topScope = Object.entries(scopeCount).sort((a, b) => b[1] - a[1])[0]?.[0];
  const topArea = Object.entries(areaCount).sort((a, b) => b[1] - a[1])[0]?.[0];
  return topScope || topArea || 'the codebase';
}

function chapterHighlights(commits, refsBySha) {
  const out = [];
  const seen = new Set();
  const push = (item) => {
    const key = `${item.kind}:${item.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  for (const c of commits) {
    for (const r of refsBySha.get(c.sha) || []) {
      if (r.kind === 'tag') push({ kind: 'tag', label: `Tagged ${r.name}`, sha: c.sha });
    }
    if (c.isMerge) {
      const m = c.subject.match(/Merge branch '([^']+)'/);
      push({ kind: 'merge', label: m ? `Merged ${m[1]}` : c.subject.slice(0, 40), sha: c.sha });
    }
    if (c.type === 'revert') push({ kind: 'revert', label: `Reverted: ${c.subject.replace(/^Revert\s*/i, '').slice(0, 32)}`, sha: c.sha });
    if (c.risk?.deps?.added?.length) {
      push({ kind: 'dep', label: `+${c.risk.deps.added.map((d) => d.name).join(', ')}`, sha: c.sha });
    }
    if (c.risk?.flags?.some((f) => f.kind === 'security')) {
      push({ kind: 'security', label: 'Security / auth touched', sha: c.sha });
    }
  }
  return out.slice(0, 5);
}

function chapterMetrics(commits) {
  const real = commits.filter((c) => !c.isMerge);
  const areas = {};
  for (const c of real) {
    for (const a of c.areas) areas[a] = (areas[a] || 0) + 1;
  }
  return {
    commits: real.length,
    added: real.reduce((s, c) => s + c.stats.added, 0),
    deleted: real.reduce((s, c) => s + c.stats.deleted, 0),
    areas: Object.entries(areas).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a]) => a),
  };
}

function buildChapterTitle(kind, commits, branchName) {
  const topic = topicOf(commits);
  const prettyTopic = topic.replace(/^src\//, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  if (kind === 'origin') return 'How It Started';
  if (kind === 'branch' && branchName) return `Branching Out: ${branchName}`;
  if (kind === 'merge') return `Bringing Work Together`;
  if (kind === 'present') return 'Where the Project Stands Today';
  return `Focus on ${prettyTopic}`;
}

export function buildStory({ repo, defaultBranch, commits, refs, branches, health, goal, insights }) {
  if (insights?.story?.chapters?.length) {
    return {
      source: 'ai',
      title: insights.story.title || `The Story of ${repo}`,
      subtitle: insights.story.subtitle || '',
      chapters: insights.story.chapters,
    };
  }

  const chron = commits.slice().reverse();
  if (!chron.length) {
    return {
      source: 'auto',
      title: `The Story of ${repo}`,
      subtitle: 'No commits yet.',
      chapters: [],
    };
  }

  const refsBySha = new Map();
  for (const r of refs) {
    if (!refsBySha.has(r.sha)) refsBySha.set(r.sha, []);
    refsBySha.get(r.sha).push(r);
  }

  // Map each commit SHA to the topic branch(es) it belongs to (excluding default).
  const branchBySha = new Map();
  for (const b of branches || []) {
    if (b.isDefault) continue;
    for (const sha of b.commitShas || []) {
      if (!branchBySha.has(sha)) branchBySha.set(sha, b.name);
    }
  }

  // Group chronologically into narrative chapters.
  const chapters = [];

  // 1. Origin chapter: first commit (+ immediate follow-up setup/chore commit if within 2 days).
  let idx = 0;
  const originCommits = [chron[0]];
  idx = 1;
  while (idx < chron.length && originCommits.length < 3) {
    const c = chron[idx];
    const gapDays = (Date.parse(c.date) - Date.parse(originCommits[0].date)) / 86400000;
    if (c.type === 'chore' && !c.isMerge && gapDays <= 2) {
      originCommits.push(c);
      idx++;
    } else break;
  }

  const originAreas = chapterMetrics(originCommits).areas;
  const firstSub = cleanSubject(originCommits[0]);
  const originGoal = goal?.goal?.text
    ? ` Early on, the stated goal was set: "${goal.goal.text.replace(/\s+/g, ' ').slice(0, 120)}${goal.goal.text.length > 120 ? '…' : ''}".`
    : '';
  chapters.push({
    id: 'chapter-1',
    number: 1,
    kind: 'origin',
    title: buildChapterTitle('origin', originCommits),
    dateRange: { start: fmtDate(originCommits[0].date), end: fmtDate(originCommits[originCommits.length - 1].date) },
    branch: defaultBranch || 'main',
    narrative: `The project began on ${fmtDate(originCommits[0].date)} with "${firstSub}"${originAreas.length ? `, laying down initial files in ${listPhrase(originAreas, 3)}` : ''}.${originCommits.length > 1 ? ` Within the opening stretch, ${originCommits.length} setup commits established the baseline.` : ''}${originGoal}`,
    commits: originCommits.map((c) => c.sha),
    highlights: chapterHighlights(originCommits, refsBySha),
    metrics: chapterMetrics(originCommits),
  });

  // 2. Middle chapters: segment whenever branch changes, a merge happens, or primary focus shifts.
  const middle = chron.slice(idx);
  let bucket = [];
  let bucketBranch = null;
  let bucketFocus = null;

  const flushBucket = (forceKind = null) => {
    if (!bucket.length) return;
    const isMergeOnly = bucket.every((c) => c.isMerge);
    const hasMerge = bucket.some((c) => c.isMerge);
    const kind = forceKind || (isMergeOnly ? 'merge' : (bucketBranch ? 'branch' : 'development'));
    const real = bucket.filter((c) => !c.isMerge);
    const m = chapterMetrics(bucket);
    const highlights = chapterHighlights(bucket, refsBySha);
    const leads = real.slice(0, 2).map(cleanSubject).filter(Boolean);
    const deps = real.flatMap((c) => c.risk?.deps?.added?.map((d) => d.name) || []);
    const fixes = real.filter((c) => c.type === 'fix').length;
    const reverts = real.filter((c) => c.type === 'revert').length;

    const sentences = [];
    if (bucketBranch && real.length) {
      sentences.push(`Work branched out onto ${bucketBranch} with ${real.length} commit${real.length === 1 ? '' : 's'} focused on ${listPhrase(m.areas, 3) || topicOf(real)}, including ${listPhrase(leads.map((l) => `"${l}"`), 2)}.`);
    } else if (hasMerge && real.length === 0) {
      const mergeNames = bucket.map((c) => {
        const match = c.subject.match(/Merge branch '([^']+)'/);
        return match ? match[1] : `"${c.subject}"`;
      });
      sentences.push(`Previously parallel work came back together via ${listPhrase(mergeNames, 3)}.`);
    } else if (real.length) {
      sentences.push(`Development shifted toward ${listPhrase(m.areas, 3) || topicOf(real)}, landing ${real.length} commit${real.length === 1 ? '' : 's'} such as ${listPhrase(leads.map((l) => `"${l}"`), 2)}.`);
    }

    const events = [];
    if (deps.length) events.push(`introduced ${listPhrase(deps, 3)}`);
    if (fixes > 0) events.push(`included ${fixes} bug fix${fixes === 1 ? '' : 'es'}`);
    if (reverts > 0) events.push(`had ${reverts} revert${reverts === 1 ? '' : 's'}`);
    const tags = highlights.filter((h) => h.kind === 'tag').map((h) => h.label.replace('Tagged ', ''));
    if (tags.length) events.push(`reached ${listPhrase(tags, 2)}`);
    if (hasMerge && real.length > 0) events.push('merged back into the main line');

    if (events.length) {
      sentences.push(`Along the way, this phase ${listPhrase(events, 3)}.`);
    } else if (real.length) {
      sentences.push(`Net change was +${m.added.toLocaleString()} / −${m.deleted.toLocaleString()} lines.`);
    }

    const num = chapters.length + 1;
    chapters.push({
      id: `chapter-${num}`,
      number: num,
      kind,
      title: buildChapterTitle(kind, bucket, bucketBranch),
      dateRange: { start: fmtDate(bucket[0].date), end: fmtDate(bucket[bucket.length - 1].date) },
      branch: bucketBranch || defaultBranch || 'main',
      narrative: sentences.join(' '),
      commits: bucket.map((c) => c.sha),
      highlights,
      metrics: m,
    });
    bucket = [];
    bucketBranch = null;
    bucketFocus = null;
  };

  for (const c of middle) {
    const br = c.isMerge ? null : (branchBySha.get(c.sha) || null);
    const focus = c.primaryArea || c.scope || c.type;
    const isTag = (refsBySha.get(c.sha) || []).some((r) => r.kind === 'tag');

    if (c.isMerge) {
      flushBucket();
      bucket.push(c);
      flushBucket('merge');
      continue;
    }

    if (bucket.length > 0) {
      const branchChanged = br !== bucketBranch;
      const focusChanged = !br && focus !== bucketFocus && bucket.length >= 2;
      const tooLong = bucket.length >= (br ? 12 : 6);
      if (branchChanged || focusChanged || tooLong) flushBucket();
    }

    if (!bucket.length) {
      bucketBranch = br;
      bucketFocus = focus;
    }
    bucket.push(c);
    if (isTag) flushBucket();
  }
  flushBucket();

  // 3. Present chapter: summarize where the repo stands now.
  const activeBranches = (branches || []).filter((b) => b.status === 'active');
  const mergedBranches = (branches || []).filter((b) => b.status === 'merged');
  const latest = chron[chron.length - 1];
  const driftPct = goal?.drift != null ? Math.round(goal.drift * 100) : null;

  const presentSentences = [];
  if (activeBranches.length) {
    presentSentences.push(`Today, active work continues on ${listPhrase(activeBranches.map((b) => b.name), 3)} while ${mergedBranches.length ? `${mergedBranches.length} earlier branch${mergedBranches.length === 1 ? ' has' : 'es have'} already merged into ${defaultBranch || 'main'}` : `${defaultBranch || 'main'} anchors the core line`}.`);
  } else {
    presentSentences.push(`Today, development sits on ${defaultBranch || 'main'} with no unmerged topic branches open.`);
  }
  const healthPart = health?.score != null ? `Overall health scores ${health.score}/100 (${health.mood.toLowerCase()}) with a ${(health.sentiment?.label || 'neutral').toLowerCase()} commit tone` : 'Health tracking is active';
  const driftPart = driftPct != null ? ` and ${driftPct}% goal drift` : '';
  presentSentences.push(`${healthPart}${driftPart} as of ${fmtDate(latest.date)}.`);

  chapters.push({
    id: `chapter-${chapters.length + 1}`,
    number: chapters.length + 1,
    kind: 'present',
    title: 'Where the Project Stands Today',
    dateRange: { start: fmtDate(latest.date), end: fmtDate(latest.date) },
    branch: activeBranches[0]?.name || defaultBranch || 'main',
    narrative: presentSentences.join(' '),
    commits: activeBranches.map((b) => b.sha).slice(0, 4),
    highlights: activeBranches.map((b) => ({ kind: 'branch', label: `Active: ${b.name} (+${b.ahead})`, sha: b.sha })).slice(0, 4),
    metrics: { commits: commits.filter((c) => !c.isMerge).length, added: 0, deleted: 0, areas: activeBranches.flatMap((b) => b.areas).slice(0, 4) },
  });

  const nonDefaultBranches = (branches || []).filter((b) => !b.isDefault).length;
  const tagCount = refs.filter((r) => r.kind === 'tag').length;
  return {
    source: 'auto',
    title: `The Story of ${repo}`,
    subtitle: `${fmtDate(chron[0].date)} → ${fmtDate(latest.date)} · ${commits.filter((c) => !c.isMerge).length} commits · ${nonDefaultBranches} topic branch${nonDefaultBranches === 1 ? '' : 'es'} · ${tagCount} milestone tag${tagCount === 1 ? '' : 's'}`,
    chapters,
  };
}
