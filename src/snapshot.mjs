// Generates self-contained HTML snapshots (full dashboard or compact inline widget).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');

function safeJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Full standalone dashboard HTML with all CSS, JS, and data inlined. */
export function buildSnapshotHtml(model) {
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(UI_DIR, 'app.js'), 'utf8');
  return html
    .replace('<link rel="stylesheet" href="/styles.css">', `<style>\n${css}\n</style>`)
    .replace('<script src="/app.js"></script>', `<script id="canopy-data" type="application/json">${safeJson(model)}</script>\n  <script>\n${js}\n</script>`);
}

/**
 * Compact inline chat widget (<= 450px tall) styled with Antigravity semantic
 * CSS variables for light/dark harmony inside `<agent-embed>`.
 */
export function buildCompactWidgetHtml(model) {
  const s = model.summary;
  const h = model.health;
  const recent = model.commits.filter((c) => !c.isMerge).slice(0, 6);
  const topAreas = model.hotspots.areas.slice(0, 4);
  const maxChurn = Math.max(1, ...topAreas.map((a) => a.churn));
  const agentPct = s.commits ? Math.round((s.agentCommits / s.commits) * 100) : 0;
  const drift = model.goal?.drift != null ? Math.round(model.goal.drift * 100) : null;
  const toneVar = (score) => (score >= 75 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--error)');

  const rowsHtml = recent.map((c) => {
    const flags = c.risk.flags.filter((f) => f.severity === 'high').length;
    const badgeColor = c.isAgent ? 'var(--chart-2)' : 'var(--chart-1)';
    return `
      <div class="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--card-border)] last:border-b-0 text-xs min-w-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-2 h-2 rounded-full shrink-0" style="background:${badgeColor}" title="${c.isAgent ? 'Agent' : 'Human'}"></span>
          <span class="font-mono text-[var(--muted-foreground)] shrink-0">${esc(c.short)}</span>
          <span class="truncate text-[var(--foreground)] font-medium">${esc(c.subject)}</span>
          ${flags ? `<span class="px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0" style="background:color-mix(in srgb,var(--error) 16%,transparent);color:var(--error)">⚑ ${flags}</span>` : ''}
        </div>
        <div class="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[var(--muted-foreground)]">
          <span style="color:var(--success)">+${c.stats.added}</span>
          <span style="color:var(--error)">−${c.stats.deleted}</span>
          <span class="w-7 text-right font-semibold" style="color:${toneVar(c.quality.score)}">${c.quality.score}</span>
        </div>
      </div>`;
  }).join('');

  const areasHtml = topAreas.map((a) => {
    const w = Math.max(4, Math.round((a.churn / maxChurn) * 100));
    const ap = a.churn ? Math.round((a.agentChurn / a.churn) * 100) : 0;
    return `
      <div class="space-y-1">
        <div class="flex justify-between text-xs gap-2">
          <span class="font-mono truncate text-[var(--foreground)]">${esc(a.area)}</span>
          <span class="text-[var(--muted-foreground)] tabular-nums shrink-0">${a.churn.toLocaleString()} · ${ap}% agent</span>
        </div>
        <div class="h-1.5 rounded-full overflow-hidden bg-[var(--secondary)]">
          <div class="h-full rounded-full" style="width:${w}%;background:${ap > 60 ? 'var(--chart-2)' : 'var(--primary)'}"></div>
        </div>
      </div>`;
  }).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
</head>
<body class="bg-transparent text-[var(--foreground)] antialiased p-0 m-0">
  <div class="py-2 space-y-3 min-w-0">
    <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--card-border)] text-xs">
      <div class="flex items-center gap-2 min-w-0">
        <span class="font-semibold text-[var(--foreground)]">Canopy</span>
        <span class="font-mono text-[var(--muted-foreground)] truncate">${esc(model.meta.repo)}${model.meta.branch ? ` · ${esc(model.meta.branch)}` : ''}</span>
      </div>
      <div class="flex items-center gap-3 tabular-nums">
        <span><strong class="text-[var(--foreground)]">${s.commits}</strong> <span class="text-[var(--muted-foreground)]">commits (${agentPct}% agent)</span></span>
        <span style="color:${s.flaggedCommits ? 'var(--error)' : 'var(--success)'}"><strong>${s.flaggedCommits}</strong> flagged</span>
        <span style="color:${h.score == null ? 'var(--muted-foreground)' : toneVar(h.score)}">Health <strong>${h.score ?? '—'}</strong></span>
        ${drift != null ? `<span style="color:${drift > 40 ? 'var(--error)' : drift > 20 ? 'var(--warning)' : 'var(--success)'}">Drift <strong>${drift}%</strong></span>` : ''}
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div class="sm:col-span-2 min-w-0">
        <div class="text-xs font-semibold text-[var(--muted-foreground)] mb-1">Recent commits</div>
        <div>${rowsHtml || '<div class="text-xs text-[var(--muted-foreground)]">No commits found.</div>'}</div>
      </div>
      <div class="space-y-2 min-w-0">
        <div class="text-xs font-semibold text-[var(--muted-foreground)]">Top hotspots</div>
        ${areasHtml || '<div class="text-xs text-[var(--muted-foreground)]">No hotspot data.</div>'}
        <div class="pt-1 border-t border-[var(--card-border)] text-xs text-[var(--muted-foreground)]">
          Tone: <strong class="text-[var(--foreground)]">${esc(h.sentiment?.label || '—')}</strong> · ${s.newDependencies.length} new dep${s.newDependencies.length === 1 ? '' : 's'}
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
