// Hotspots: where effort (churn) is concentrated, per file and per area, and
// how the focus shifts over time.
import { matcher } from '../config.mjs';

export function computeHotspots(commits, { ignorePaths, corePaths, healthWindow }) {
  const ignored = matcher(ignorePaths);
  const isCore = matcher(corePaths);
  const files = new Map();
  const areas = new Map();
  const n = commits.length;

  commits.forEach((c, idx) => {
    if (c.isMerge) return;
    // Recency weight: newest commit = 1, halves every 50 commits.
    const w = Math.pow(0.5, idx / 50);
    const recent = idx < healthWindow;
    for (const f of c.files) {
      if (ignored(f.path)) continue;
      const churn = f.added + f.deleted;
      let s = files.get(f.path);
      if (!s) {
        s = { path: f.path, kind: f.kind, area: f.area, commits: 0, added: 0, deleted: 0, churn: 0, agentChurn: 0, heat: 0, recentCommits: 0, authors: new Set(), lastSha: c.sha, lastDate: c.date, firstDate: c.date, core: isCore(f.path) };
        files.set(f.path, s);
      }
      s.commits++; s.added += f.added; s.deleted += f.deleted; s.churn += churn; s.heat += churn * w;
      if (c.isAgent) s.agentChurn += churn;
      if (recent) s.recentCommits++;
      s.authors.add(c.isAgent ? `🤖 ${c.agentName || 'agent'}` : c.author);
      s.firstDate = c.date;

      let a = areas.get(f.area);
      if (!a) { a = { area: f.area, commits: new Set(), churn: 0, agentChurn: 0, files: new Set(), lastDate: c.date }; areas.set(f.area, a); }
      a.commits.add(c.sha); a.churn += churn; a.files.add(f.path);
      if (c.isAgent) a.agentChurn += churn;
    }
  });

  const fileList = [...files.values()]
    .map((s) => ({ ...s, authors: [...s.authors], heat: Math.round(s.heat) }))
    .sort((a, b) => b.churn - a.churn);
  const areaList = [...areas.values()]
    .map((a) => ({ area: a.area, commits: a.commits.size, churn: a.churn, agentChurn: a.agentChurn, files: a.files.size, lastDate: a.lastDate }))
    .sort((a, b) => b.churn - a.churn);

  const totalChurn = fileList.reduce((s, f) => s + f.churn, 0) || 1;
  const topN = Math.max(1, Math.ceil(fileList.length * 0.1));
  const concentration = fileList.slice(0, topN).reduce((s, f) => s + f.churn, 0) / totalChurn;

  return {
    files: fileList.slice(0, 400),
    totalFiles: fileList.length,
    areas: areaList,
    concentration,
    timeline: areaTimeline(commits, ignored, areaList.slice(0, 8).map((a) => a.area)),
  };
}

/** Churn per area in time buckets (day/week/month chosen by span). */
function areaTimeline(commits, ignored, topAreas) {
  const real = commits.filter((c) => !c.isMerge);
  if (!real.length) return { unit: 'day', buckets: [], areas: topAreas };
  const times = real.map((c) => Date.parse(c.date));
  const span = (Math.max(...times) - Math.min(...times)) / 86400000;
  const unit = span > 240 ? 'month' : span > 28 ? 'week' : 'day';
  const keyOf = (iso) => {
    const d = new Date(iso);
    if (unit === 'month') return iso.slice(0, 7);
    if (unit === 'week') {
      const day = (d.getUTCDay() + 6) % 7;
      const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
      return monday.toISOString().slice(0, 10);
    }
    return iso.slice(0, 10);
  };
  const buckets = new Map();
  for (const c of real) {
    const k = keyOf(c.date);
    if (!buckets.has(k)) buckets.set(k, { key: k, total: 0, agent: 0, commits: 0, byArea: {} });
    const b = buckets.get(k);
    b.commits++;
    for (const f of c.files) {
      if (ignored(f.path)) continue;
      const churn = f.added + f.deleted;
      const area = topAreas.includes(f.area) ? f.area : '(other)';
      b.byArea[area] = (b.byArea[area] || 0) + churn;
      b.total += churn;
      if (c.isAgent) b.agent += churn;
    }
  }
  return { unit, buckets: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)), areas: [...topAreas, '(other)'] };
}
