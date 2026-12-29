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
    .replace('<script src="/app.js"></script>', `<script id="birch-data" type="application/json">${safeJson(model)}</script>\n  <script>\n${js}\n</script>`);
}

/**
 * Compact inline chat widget (<= 450px tall) styled with Antigravity semantic
 * CSS variables for light/dark harmony inside `<agent-embed>`.
 */
export function buildCompactWidgetHtml(model) {
  const s = model.summary;
  const h = model.health;
  const branches = (model.branches || []).slice(0, 3);
  const drift = model.goal?.drift != null ? Math.round(model.goal.drift * 100) : null;
  const toneVar = (score) => (score >= 75 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--error)');

  const branchesHtml = branches.map((b) => {
    const badgeColor = b.status === 'active' ? 'var(--warning)' : b.status === 'merged' ? 'var(--success)' : 'var(--primary)';
    const rel = b.isDefault ? 'base' : b.status === 'merged' ? 'merged' : `+${b.ahead}/−${b.behind}`;
    return `
      <div class="py-2 border-b border-[var(--card-border)] last:border-b-0 space-y-1 min-w-0">
        <div class="flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <span class="font-mono font-semibold text-[var(--foreground)] truncate">${esc(b.name)}</span>
            <span class="px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0" style="background:color-mix(in srgb,${badgeColor} 16%,transparent);color:${badgeColor}">${esc(b.status)}</span>
          </div>
          <span class="font-mono text-[var(--muted-foreground)] shrink-0 tabular-nums">${esc(rel)} · ${b.stats.commits}c</span>
        </div>
        <p class="text-xs leading-relaxed text-[var(--muted-foreground)] m-0">${esc(b.summary)}</p>
      </div>`;
  }).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
</head>
<body class="bg-transparent text-[var(--foreground)] antialiased p-0 m-0">
  <div class="py-2 space-y-2 min-w-0">
    <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--card-border)] text-xs">
      <div class="flex items-center gap-2 min-w-0">
        <span class="font-semibold text-[var(--foreground)]">Birch</span>
        <span class="font-mono text-[var(--muted-foreground)] truncate">${esc(model.meta.repo)}${model.meta.branch ? ` · ${esc(model.meta.branch)}` : ''}</span>
      </div>
      <div class="flex items-center gap-3 tabular-nums">
        <span><strong class="text-[var(--foreground)]">${branches.length}</strong> <span class="text-[var(--muted-foreground)]">branches</span></span>
        <span><strong class="text-[var(--foreground)]">${s.commits}</strong> <span class="text-[var(--muted-foreground)]">commits</span></span>
        <span style="color:${h.score == null ? 'var(--muted-foreground)' : toneVar(h.score)}">Health <strong>${h.score ?? '—'}</strong></span>
        ${drift != null ? `<span style="color:${drift > 40 ? 'var(--error)' : drift > 20 ? 'var(--warning)' : 'var(--success)'}">Drift <strong>${drift}%</strong></span>` : ''}
      </div>
    </div>

    <div class="min-w-0">
      <div class="text-xs font-semibold text-[var(--muted-foreground)] mb-1">Branches &amp; summaries</div>
      <div>${branchesHtml || '<div class="text-xs text-[var(--muted-foreground)]">No branches found.</div>'}</div>
    </div>

    ${model.story?.chapters?.length ? `
      <div class="pt-1 border-t border-[var(--card-border)] text-xs text-[var(--muted-foreground)]">
        Story Mode: <strong class="text-[var(--foreground)]">${model.story.chapters.length} chapters</strong> · ${esc(model.story.subtitle)}
      </div>
    ` : ''}
  </div>
</body>
</html>`;
}
