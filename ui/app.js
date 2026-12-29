(() => {
  'use strict';

  const state = {
    model: null,
    live: false,
    tab: 'branches',
    filter: 'all',
    branchFilter: 'all',
    selectedBranch: null,
    storyStep: -1,
    search: '',
    ref: '',
    extraFilter: null, // { kind: 'theme'|'area', label, shas?: Set, area?: string }
    selectedSha: null,
    hotspotArea: '',
    hotspotSort: 'heat',
    hotspotDir: 'desc',
    theme: loadTheme(),
  };

  const LANE_COLORS = [
    'var(--lane-0)', 'var(--lane-1)', 'var(--lane-2)', 'var(--lane-3)',
    'var(--lane-4)', 'var(--lane-5)', 'var(--lane-6)', 'var(--lane-7)',
  ];

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x) => `${Math.round((x || 0) * 100)}%`;
  const fmtNum = (n) => Number(n || 0).toLocaleString();
  const relDate = (iso) => {
    const ms = Date.now() - Date.parse(iso);
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const d = Math.floor(hr / 24);
    if (d < 30) return `${d}d ago`;
    return iso.slice(0, 10);
  };
  const scoreTone = (s) => (s >= 75 ? 'good' : s >= 50 ? 'warn' : 'bad');
  const laneColor = (i) => LANE_COLORS[Math.abs(i) % LANE_COLORS.length];

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function loadTheme() {
    try { return localStorage.getItem('birch-theme') || 'auto'; } catch { return 'auto'; }
  }
  function applyTheme(t) {
    state.theme = t;
    const root = document.documentElement;
    if (t === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', t);
    try { localStorage.setItem('birch-theme', t); } catch { /* ignore */ }
    const btn = $('#theme-btn');
    if (btn) btn.textContent = `Theme: ${t[0].toUpperCase() + t.slice(1)}`;
  }

  // ---------- tabs ----------
  function setupTabs() {
    const tabs = $$('[role="tab"]');
    const panels = $$('[role="tabpanel"]');

    function selectTab(name, focus = false) {
      state.tab = name;
      for (const tab of tabs) {
        const active = tab.dataset.tab === name;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        if (active && focus) {
          tab.focus();
          tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
      for (const panel of panels) {
        const active = panel.id === `panel-${name}`;
        if (active) {
          panel.removeAttribute('hidden');
          panel.tabIndex = 0;
        } else {
          panel.hidden = 'until-found';
          panel.removeAttribute('tabindex');
        }
      }
      if (name === 'tree' && state.model) requestAnimationFrame(drawGraphSvg);
    }

    tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => selectTab(tab.dataset.tab));
      tab.addEventListener('keydown', (e) => {
        let next = -1;
        if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next >= 0) {
          e.preventDefault();
          selectTab(tabs[next].dataset.tab, true);
        }
      });
    });

    panels.forEach((panel) => {
      panel.addEventListener('beforematch', () => {
        selectTab(panel.id.replace('panel-', ''));
      });
    });

    state.selectTab = selectTab;
    selectTab(state.tab);
  }

  // ---------- data loading ----------
  async function init() {
    applyTheme(state.theme);
    setupTabs();
    bindControls();

    const embedded = $('#birch-data');
    if (embedded) {
      state.live = false;
      $('#live-badge').className = 'live-badge snapshot';
      $('#live-text').textContent = 'Snapshot';
      render(JSON.parse(embedded.textContent));
      return;
    }

    state.live = true;
    $('#refresh-btn').classList.remove('hidden');
    await fetchModel();
    connectEvents();
  }

  async function fetchModel() {
    try {
      const res = await fetch('/api/model', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      render(await res.json());
    } catch (err) {
      $('#live-badge').className = 'live-badge';
      $('#live-text').textContent = 'Offline';
      toast(`Failed to load model: ${err.message}`);
    }
  }

  function connectEvents() {
    const es = new EventSource('/api/events');
    const markLive = () => {
      $('#live-badge').className = 'live-badge connected';
      $('#live-text').textContent = 'Live';
    };
    es.onopen = markLive;
    es.addEventListener('hello', markLive);
    es.addEventListener('update', async () => {
      await fetchModel();
      toast('Repository updated');
    });
    es.onerror = () => {
      $('#live-badge').className = 'live-badge';
      $('#live-text').textContent = 'Reconnecting…';
    };
  }

  function bindControls() {
    $('#theme-btn').addEventListener('click', () => {
      const order = ['auto', 'light', 'dark'];
      applyTheme(order[(order.indexOf(state.theme) + 1) % order.length]);
    });
    $('#refresh-btn').addEventListener('click', fetchModel);

    $('#search-input').addEventListener('input', (e) => {
      state.search = e.target.value.trim().toLowerCase();
      renderCommitList();
    });
    $('#branch-select').addEventListener('change', (e) => {
      state.ref = e.target.value;
      renderCommitList();
    });
    $$('.pill-group .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filter = btn.dataset.filter;
        $$('.pill-group .pill').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        renderCommitList();
      });
    });
    $('#clear-extra-filter').addEventListener('click', () => {
      state.extraFilter = null;
      renderCommitList();
    });

    window.addEventListener('resize', () => {
      if (state.tab === 'tree' && state.model) requestAnimationFrame(drawGraphSvg);
    });

    const dlg = $('#new-story-dialog');
    const form = $('#new-story-form');
    if (dlg && form) {
      const closeDlg = () => dlg.close();
      $('#new-story-close')?.addEventListener('click', closeDlg);
      $('#new-story-cancel')?.addEventListener('click', closeDlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDlg(); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = $('#new-story-error');
        const submitBtn = $('#new-story-submit');
        errBox.classList.add('hidden');
        submitBtn.disabled = true;
        try {
          const name = $('#new-story-branch').value.trim();
          const from = $('#new-story-base').value;
          const description = $('#new-story-desc').value.trim();
          const checkout = $('#new-story-checkout').checked;
          const res = await fetch('/api/branch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, from, description, checkout }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
          dlg.close();
          toast(`Created branch ${data.name}`);
          await fetchModel();
          state.selectedBranch = data.name;
          renderBranches(state.model);
          state.selectTab('branches');
        } catch (err) {
          errBox.textContent = err.message;
          errBox.classList.remove('hidden');
        } finally {
          submitBtn.disabled = false;
        }
      });
    }
  }

  function openNewStoryDialog(m) {
    const dlg = $('#new-story-dialog');
    if (!dlg) return;
    $('#new-story-branch').value = '';
    $('#new-story-desc').value = '';
    $('#new-story-error').classList.add('hidden');
    $('#new-story-checkout').checked = true;
    const baseSel = $('#new-story-base');
    const branches = m.branches || [];
    baseSel.innerHTML = branches.map((b) =>
      `<option value="${esc(b.name)}" ${b.isDefault ? 'selected' : ''}>${esc(b.name)}${b.isDefault ? ' (default)' : ''}</option>`
    ).join('') || `<option value="HEAD">HEAD</option>`;
    dlg.showModal();
    $('#new-story-branch').focus();
  }

  // ---------- main render ----------
  function render(model) {
    state.model = model;
    document.title = `Birch — ${model.meta.repo}`;

    const pill = $('#repo-pill');
    pill.innerHTML = `${esc(model.meta.repo)} ${model.meta.branch ? `<span class="branch-tag">${esc(model.meta.branch)}</span>` : ''}`;
    pill.title = model.meta.root;

    $('#count-branches').textContent = String((model.branches || []).length);
    $('#count-tree').textContent = String(model.summary.commits);
    $('#count-hotspots').textContent = String(model.hotspots.totalFiles);
    const hBadge = $('#count-health');
    hBadge.textContent = model.health.score == null ? '—' : String(model.health.score);
    hBadge.className = `tab-count ${model.health.score != null && model.health.score < 55 ? 'alert' : ''}`;

    const branchSel = $('#branch-select');
    const prevRef = state.ref;
    branchSel.innerHTML = '<option value="">All refs</option>' +
      model.refs.filter((r) => r.kind !== 'remote').map((r) =>
        `<option value="${esc(r.sha)}">${r.kind === 'tag' ? '🏷 ' : ''}${esc(r.name)}</option>`
      ).join('');
    if (prevRef && [...branchSel.options].some((o) => o.value === prevRef)) branchSel.value = prevRef;
    else state.ref = '';

    if (!state.selectedSha || !model.commits.some((c) => c.sha === state.selectedSha)) {
      const first = model.commits.find((c) => !c.isMerge) || model.commits[0];
      state.selectedSha = first ? first.sha : null;
    }

    renderKpis(model);
    renderBranches(model);
    renderStory(model);
    renderCommitList();
    renderDetail();
    renderDirection(model);
    renderHotspots(model);
    renderHealth(model);
  }

  function renderKpis(m) {
    const s = m.summary;
    const h = m.health;
    const drift = m.goal && m.goal.drift != null ? Math.round(m.goal.drift * 100) : null;
    const trendTxt = h.trend > 0 ? `<span style="color:var(--good);font-size:12px;">▲ +${h.trend}</span>`
      : h.trend < 0 ? `<span style="color:var(--bad);font-size:12px;">▼ ${h.trend}</span>` : '';
    const activeBr = (m.branches || []).filter((b) => b.status === 'active').length;
    const totalBr = (m.branches || []).length;

    $('#kpi-strip').innerHTML = `
      <div class="kpi">
        <div class="kpi-label">Branches</div>
        <div class="kpi-value">${totalBr}</div>
        <div class="kpi-sub">${activeBr} active · ${totalBr - activeBr} default/merged</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Commits <span>${m.meta.truncated ? '(capped)' : ''}</span></div>
        <div class="kpi-value">${s.commits}</div>
        <div class="kpi-sub">${s.merges} merge${s.merges === 1 ? '' : 's'} · ${m.refs.filter((r) => r.kind === 'tag').length} tag${m.refs.filter((r) => r.kind === 'tag').length === 1 ? '' : 's'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Flagged high-risk</div>
        <div class="kpi-value" style="color:${s.flaggedCommits ? 'var(--bad)' : 'var(--good)'}">${s.flaggedCommits}</div>
        <div class="kpi-sub">${s.newDependencies.length} new dep${s.newDependencies.length === 1 ? '' : 's'} introduced</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Project health</div>
        <div class="kpi-value" style="color:var(--${h.score == null ? 'text-muted' : scoreTone(h.score)})">${h.score ?? '—'} ${trendTxt}</div>
        <div class="kpi-sub">${esc(h.mood)} · ${esc(h.sentiment?.label || '—')} tone</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${drift != null ? 'Goal drift' : 'Avg msg quality'}</div>
        <div class="kpi-value" style="color:var(--${drift != null ? (drift > 40 ? 'bad' : drift > 20 ? 'warn' : 'good') : scoreTone(s.avgQuality || 0)})">${drift != null ? `${drift}%` : `${s.avgQuality ?? '—'}`}</div>
        <div class="kpi-sub">${drift != null ? `unrelated (${esc(m.goal.basis || 'recent')})` : 'out of 100 · message hygiene'}</div>
      </div>
    `;
  }

  // ---------- branches ----------
  function renderBranches(m) {
    const root = $('#branches-content');
    const all = m.branches || [];

    if (state.selectedBranch) {
      const target = all.find((b) => b.name === state.selectedBranch);
      if (target) return renderBranchDetail(m, target, root);
      state.selectedBranch = null;
    }

    const activeCount = all.filter((b) => b.status === 'active').length;
    const mergedCount = all.filter((b) => b.status === 'merged').length;
    const defCount = all.filter((b) => b.isDefault).length;

    const filtered = all.filter((b) => {
      if (state.branchFilter === 'active') return b.status === 'active';
      if (state.branchFilter === 'merged') return b.status === 'merged';
      if (state.branchFilter === 'default') return b.isDefault;
      return true;
    });

    const statusBadge = (b) => {
      if (b.status === 'default') return '<span class="chip ref-branch">default</span>';
      if (b.status === 'active') return '<span class="chip warn">active</span>';
      if (b.status === 'merged') return '<span class="chip good">merged</span>';
      return '<span class="chip neutral">even</span>';
    };

    const aheadBehind = (b) => {
      if (b.isDefault) return `<span class="chip neutral">base branch</span>`;
      if (b.status === 'merged') return `<span class="chip good">merged into ${esc(m.meta.defaultBranch || 'main')}</span>`;
      return `<span class="chip neutral mono">+${b.ahead} / −${b.behind} vs ${esc(m.meta.defaultBranch || 'main')}</span>`;
    };

    root.innerHTML = `
      <div class="card" style="padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:14px;">Branch overview</strong>
          <div class="muted" style="font-size:12px;">Click any branch to open its commits and details. Each branch includes a 2-sentence summary of what is being developed.</div>
        </div>
        <div class="pill-group" role="group" aria-label="Filter branches">
          <button type="button" class="pill" data-branch-filter="all" aria-pressed="${state.branchFilter === 'all'}">All (${all.length})</button>
          <button type="button" class="pill" data-branch-filter="active" aria-pressed="${state.branchFilter === 'active'}">Active (${activeCount})</button>
          <button type="button" class="pill" data-branch-filter="default" aria-pressed="${state.branchFilter === 'default'}">Default (${defCount})</button>
          <button type="button" class="pill" data-branch-filter="merged" aria-pressed="${state.branchFilter === 'merged'}">Merged (${mergedCount})</button>
        </div>
      </div>

      ${filtered.length ? `
        <div class="branch-list">
          ${filtered.map((b) => `
            <article class="branch-card status-${esc(b.status)}" data-open-branch="${esc(b.name)}" role="button" tabindex="0" aria-label="Open branch ${esc(b.name)}">
              <div class="branch-header">
                <div class="branch-name-row">
                  <span class="branch-name">${esc(b.name)}</span>
                  ${b.isCurrent ? '<span class="chip ref-head">HEAD</span>' : ''}
                  ${statusBadge(b)}
                  ${b.summarySource === 'ai' ? '<span class="chip agent" title="AI-generated summary">AI</span>' : ''}
                </div>
                ${aheadBehind(b)}
              </div>

              <p class="branch-summary">${esc(b.summary)}</p>

              <div class="branch-stats tabular">
                <span><strong>${b.stats.commits}</strong> commit${b.stats.commits === 1 ? '' : 's'}</span>
                <span class="mono"><span class="churn-add">+${fmtNum(b.stats.added)}</span> <span class="churn-del">−${fmtNum(b.stats.deleted)}</span></span>
                ${b.stats.avgQuality != null ? `<span class="chip ${scoreTone(b.stats.avgQuality)}">Q ${b.stats.avgQuality}</span>` : ''}
                <span class="chip ${b.sentiment.score > 0.1 ? 'good' : b.sentiment.score < -0.1 ? 'bad' : 'neutral'}">${esc(b.sentiment.label)}</span>
                ${b.stats.flagged ? `<span class="chip bad">⚑ ${b.stats.flagged} flagged</span>` : ''}
                ${b.stats.newDeps ? `<span class="chip warn">+${b.stats.newDeps} dep${b.stats.newDeps === 1 ? '' : 's'}</span>` : ''}
                ${b.stats.hasTests ? '<span class="chip good">tests</span>' : ''}
              </div>

              ${b.areas.length ? `<div style="display:flex;flex-wrap:wrap;gap:5px;">${b.areas.map((a) => `<span class="chip neutral mono">${esc(a)}</span>`).join('')}</div>` : ''}

              <div class="branch-footer">
                <span class="faint" style="font-size:11.5px;">Latest <span class="mono">${b.short}</span> · ${b.lastDate ? relDate(b.lastDate) : '—'}</span>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="btn" data-branch-tree="${esc(b.name)}" data-branch-sha="${esc(b.sha)}">View on Tree</button>
                  <button type="button" class="btn primary" data-branch-open="${esc(b.name)}">Details →</button>
                </div>
              </div>
            </article>
          `).join('')}
        </div>
      ` : '<div class="card empty-state">No branches match this filter.</div>'}
    `;

    const openBranch = (name) => {
      state.selectedBranch = name;
      renderBranches(m);
    };

    $$('[data-branch-filter]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.branchFilter = btn.dataset.branchFilter;
        renderBranches(m);
      });
    });
    $$('[data-open-branch]', root).forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        openBranch(card.dataset.openBranch);
      });
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openBranch(card.dataset.openBranch);
        }
      });
    });
    $$('[data-branch-open]', root).forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openBranch(btn.dataset.branchOpen);
      });
    });
    $$('[data-branch-tree]', root).forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.ref = btn.dataset.branchSha;
        const sel = $('#branch-select');
        if (sel) sel.value = state.ref;
        state.selectedSha = btn.dataset.branchSha;
        renderCommitList();
        renderDetail();
        state.selectTab('tree');
      });
    });
  }

  function renderBranchDetail(m, b, root) {
    const bySha = new Map(m.commits.map((c) => [c.sha, c]));
    const branchCommits = (b.commitShas || []).map((sha) => bySha.get(sha)).filter(Boolean);
    const nonMerge = branchCommits.filter((c) => !c.isMerge);

    // Aggregate touched areas with line churn for this branch.
    const areaStats = new Map();
    const fileSet = new Set();
    const highFlags = [];
    for (const c of nonMerge) {
      for (const f of c.files) {
        fileSet.add(f.path);
        const cur = areaStats.get(f.area) || { area: f.area, churn: 0, files: new Set(), commits: new Set() };
        cur.churn += f.added + f.deleted;
        cur.files.add(f.path);
        cur.commits.add(c.sha);
        areaStats.set(f.area, cur);
      }
      for (const fl of c.risk.flags) {
        if (fl.severity === 'high') highFlags.push({ sha: c.short, fullSha: c.sha, kind: fl.kind, message: fl.message });
      }
    }
    const sortedAreas = [...areaStats.values()].sort((a, z) => z.churn - a.churn);
    const maxChurn = Math.max(1, ...sortedAreas.map((a) => a.churn));

    const statusBadge = b.status === 'default'
      ? '<span class="chip ref-branch">default</span>'
      : b.status === 'active'
        ? '<span class="chip warn">active</span>'
        : b.status === 'merged'
          ? '<span class="chip good">merged</span>'
          : '<span class="chip neutral">even</span>';

    const aheadBehind = b.isDefault
      ? '<span class="chip neutral">base branch</span>'
      : b.status === 'merged'
        ? `<span class="chip good">merged into ${esc(m.meta.defaultBranch || 'main')}</span>`
        : `<span class="chip neutral mono">+${b.ahead} / −${b.behind} vs ${esc(m.meta.defaultBranch || 'main')}</span>`;

    root.innerHTML = `
      <div class="card">
        <div class="branch-detail-header">
          <div style="display:flex;flex-direction:column;gap:8px;min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn" id="branch-back-btn">← All branches</button>
              <span class="branch-name" style="font-size:17px;">${esc(b.name)}</span>
              ${b.isCurrent ? '<span class="chip ref-head">HEAD</span>' : ''}
              ${statusBadge}
              ${aheadBehind}
              ${b.summarySource === 'ai' ? '<span class="chip agent">AI</span>' : ''}
            </div>
            <p class="branch-summary" style="max-width:900px;">${esc(b.summary)}</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn" id="branch-detail-tree">View on Tree</button>
            <button type="button" class="btn" id="branch-detail-tip">Inspect tip (${esc(b.short)})</button>
          </div>
        </div>

        <div class="kpi-strip" style="margin:14px 0 0;">
          <div class="kpi">
            <div class="kpi-label">Commits</div>
            <div class="kpi-value">${b.stats.commits}</div>
            <div class="kpi-sub">${fileSet.size} unique file${fileSet.size === 1 ? '' : 's'} touched</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Line delta</div>
            <div class="kpi-value mono" style="font-size:18px;"><span class="churn-add">+${fmtNum(b.stats.added)}</span> <span class="churn-del">−${fmtNum(b.stats.deleted)}</span></div>
            <div class="kpi-sub">${b.firstDate ? esc(b.firstDate.slice(0, 10)) : '—'} → ${b.lastDate ? esc(b.lastDate.slice(0, 10)) : '—'}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Message quality</div>
            <div class="kpi-value" style="color:var(--${b.stats.avgQuality == null ? 'text-muted' : scoreTone(b.stats.avgQuality)})">${b.stats.avgQuality ?? '—'}</div>
            <div class="kpi-sub">Tone: ${esc(b.sentiment.label)} (${b.sentiment.score >= 0 ? '+' : ''}${b.sentiment.score})</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Tests &amp; risk</div>
            <div class="kpi-value" style="color:${b.stats.flagged ? 'var(--bad)' : 'var(--good)'}">${b.stats.flagged}</div>
            <div class="kpi-sub">${b.stats.hasTests ? 'Includes tests' : 'No test edits'} · ${b.stats.newDeps} new dep${b.stats.newDeps === 1 ? '' : 's'}</div>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-title"><span>Areas touched on ${esc(b.name)}</span><span class="faint">${sortedAreas.length}</span></div>
          ${sortedAreas.length ? `
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${sortedAreas.slice(0, 8).map((a) => `
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;gap:8px;">
                    <span class="mono" style="font-weight:600;">${esc(a.area)}</span>
                    <span class="faint tabular">${fmtNum(a.churn)} lines · ${a.files.size}f · ${a.commits.size}c</span>
                  </div>
                  <div class="meter"><span style="width:${Math.max(4, Math.round((a.churn / maxChurn) * 100))}%;background:var(--accent)"></span></div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="muted" style="font-size:12.5px;">No file changes recorded.</div>'}
        </div>

        <div class="card">
          <div class="card-title"><span>Dependencies &amp; high-risk flags</span></div>
          ${(b.newDependencies?.length || highFlags.length) ? `
            ${b.newDependencies?.length ? `
              <div style="font-size:12px;font-weight:600;margin-bottom:4px;">Dependencies added (${b.newDependencies.length})</div>
              <ul class="issue-list" style="margin-bottom:10px;">
                ${b.newDependencies.map((d) => `<li class="issue-item medium"><span class="mono"><strong>${esc(d.name)}</strong>@${esc(d.version)}</span> ${d.dev ? '<span class="chip neutral">dev</span>' : '<span class="chip warn">runtime</span>'}</li>`).join('')}
              </ul>
            ` : ''}
            ${highFlags.length ? `
              <div style="font-size:12px;font-weight:600;margin-bottom:4px;">High-risk flags (${highFlags.length})</div>
              <ul class="issue-list">
                ${highFlags.slice(0, 8).map((fl) => `
                  <li class="issue-item high" style="cursor:pointer;" data-bd-sha="${esc(fl.fullSha)}">
                    <span class="mono" style="font-size:11.5px;">${esc(fl.sha)}</span>
                    <span class="chip bad">${esc(fl.kind)}</span>
                    <span>${esc(fl.message)}</span>
                  </li>
                `).join('')}
                ${highFlags.length > 8 ? `<li class="faint" style="font-size:11.5px;padding:2px 6px;">+${highFlags.length - 8} more flags across branch commits.</li>` : ''}
              </ul>
            ` : ''}
          ` : '<div class="muted" style="font-size:12.5px;">No new dependencies or high-risk flags on this branch.</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>Commits on ${esc(b.name)}</span>
          <span class="faint" style="font-size:12px;font-weight:400;">Click any commit to inspect it on the Tree</span>
        </div>
        ${branchCommits.length ? `
          <div class="branch-commit-list">
            ${branchCommits.map((c) => {
              const highCount = c.risk.flags.filter((f) => f.severity === 'high').length;
              const typeTone = c.type === 'fix' || c.type === 'revert' ? 'warn' : c.type === 'feat' ? 'good' : 'neutral';
              return `
                <button type="button" class="branch-commit-row" data-bd-sha="${esc(c.sha)}">
                  <div class="branch-commit-main">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      ${!c.isMerge ? `<span class="chip ${typeTone}">${esc(c.type)}</span>` : '<span class="chip neutral">merge</span>'}
                      <strong style="font-size:13px;">${esc(c.subject || '(no subject)')}</strong>
                      ${highCount ? `<span class="chip bad">⚑ ${highCount}</span>` : ''}
                      ${c.risk.deps.added.length ? `<span class="chip warn">+${c.risk.deps.added.length} dep</span>` : ''}
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--text-muted);">
                      <span class="mono">${c.short}</span>
                      <span class="chip ${c.isAgent ? 'agent' : 'human'}">${c.isAgent ? 'Agent' : 'Human'}</span>
                      <span>${esc(c.author)}</span>
                      ${c.areas.length ? `<span class="mono faint">${esc(c.areas.slice(0, 3).join(', '))}</span>` : ''}
                      <span class="faint">${relDate(c.date)}</span>
                    </div>
                  </div>
                  <div class="branch-commit-right">
                    ${!c.isMerge ? `
                      <span class="mono tabular" style="font-size:11.5px;"><span class="churn-add">+${c.stats.added}</span> <span class="churn-del">−${c.stats.deleted}</span></span>
                      <span class="chip ${scoreTone(c.quality.score)}">${c.quality.score}</span>
                    ` : ''}
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        ` : '<div class="empty-state">No commits found for this branch.</div>'}
      </div>
    `;

    $('#branch-back-btn', root).addEventListener('click', () => {
      state.selectedBranch = null;
      renderBranches(m);
    });
    $('#branch-detail-tree', root).addEventListener('click', () => {
      state.ref = b.sha;
      const sel = $('#branch-select');
      if (sel) sel.value = state.ref;
      state.selectedSha = b.sha;
      state.extraFilter = null;
      renderCommitList();
      renderDetail();
      state.selectTab('tree');
    });
    $('#branch-detail-tip', root).addEventListener('click', () => {
      state.ref = '';
      const sel = $('#branch-select');
      if (sel) sel.value = '';
      state.selectedSha = b.sha;
      state.extraFilter = null;
      renderCommitList();
      renderDetail();
      state.selectTab('tree');
    });
    $$('[data-bd-sha]', root).forEach((el) => {
      el.addEventListener('click', () => {
        state.ref = '';
        const sel = $('#branch-select');
        if (sel) sel.value = '';
        state.extraFilter = null;
        state.selectedSha = el.dataset.bdSha;
        renderCommitList();
        renderDetail();
        state.selectTab('tree');
      });
    });
  }

  // ---------- story mode ----------
  function renderStory(m) {
    const root = $('#story-content');
    const story = m.story || { title: `The Story of ${m.meta.repo}`, subtitle: '', chapters: [] };
    const chapters = story.chapters || [];

    const kindLabel = {
      origin: 'Origin',
      branch: 'Branch',
      merge: 'Merge',
      milestone: 'Milestone',
      present: 'Today',
      development: 'Chapter',
    };
    const hlClass = (kind) => {
      if (kind === 'tag') return 'ref-tag';
      if (kind === 'merge') return 'good';
      if (kind === 'dep') return 'warn';
      if (kind === 'revert' || kind === 'security') return 'bad';
      if (kind === 'branch') return 'ref-branch';
      return 'neutral';
    };

    root.innerHTML = `
      <div class="story-hero">
        <div style="min-width:0;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
            <span class="chip ${story.source === 'ai' ? 'agent' : 'ref-branch'}">${story.source === 'ai' ? 'AI Narrative' : 'Story Mode'}</span>
            <span class="faint" style="font-size:12px;">${chapters.length} chapters</span>
          </div>
          <h2 class="story-title">${esc(story.title)}</h2>
          <p class="story-subtitle">${esc(story.subtitle)}</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          ${state.live ? `<button type="button" id="story-new-btn" class="btn primary">+ New story</button>` : `<button type="button" class="btn" disabled title="Available in live mode (birch serve)">+ New story</button>`}
          ${chapters.length > 1 ? `
            <button type="button" id="story-prev-btn" class="btn">← Prev</button>
            <button type="button" id="story-next-btn" class="btn">Step through →</button>
            ${state.storyStep >= 0 ? `<button type="button" id="story-reset-btn" class="btn">Reset</button>` : ''}
          ` : ''}
        </div>
      </div>

      ${chapters.length ? `
        <div class="story-timeline" id="story-timeline">
          ${chapters.map((ch, idx) => `
            <article class="story-chapter kind-${esc(ch.kind)} ${state.storyStep === idx ? 'active-step' : ''}" data-chapter-idx="${idx}">
              <div class="story-node" aria-hidden="true">${ch.number}</div>
              <div class="story-chapter-top">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <h3 class="story-chapter-title">${esc(ch.title)}</h3>
                  <span class="chip ${ch.kind === 'merge' ? 'good' : ch.kind === 'present' ? 'agent' : 'neutral'}">${esc(kindLabel[ch.kind] || 'Chapter')}</span>
                  ${ch.branch ? `<span class="chip ref-branch">${esc(ch.branch)}</span>` : ''}
                </div>
                <span class="faint mono" style="font-size:11.5px;">${esc(ch.dateRange?.start || '')}${ch.dateRange?.end && ch.dateRange.end !== ch.dateRange.start ? ` → ${esc(ch.dateRange.end)}` : ''}</span>
              </div>
              <p class="story-prose">${esc(ch.narrative)}</p>
              ${ch.highlights?.length ? `
                <div class="story-highlights">
                  ${ch.highlights.map((h) => `<span class="chip ${hlClass(h.kind)}" ${h.sha ? `style="cursor:pointer;" data-story-sha="${esc(h.sha)}"` : ''}>${esc(h.label)}</span>`).join('')}
                </div>
              ` : ''}
              <div class="story-meta">
                <span>
                  ${ch.metrics?.commits || 0 ? `${ch.metrics.commits} commit${ch.metrics.commits === 1 ? '' : 's'}` : `${ch.commits?.length || 0} merge${(ch.commits?.length || 0) === 1 ? '' : 's'}`}
                  ${ch.metrics?.added || ch.metrics?.deleted ? ` · <span class="mono"><span class="churn-add">+${fmtNum(ch.metrics.added)}</span> <span class="churn-del">−${fmtNum(ch.metrics.deleted)}</span></span>` : ''}
                  ${ch.metrics?.areas?.length ? ` · <span class="mono faint">${esc(ch.metrics.areas.join(', '))}</span>` : ''}
                </span>
                ${ch.commits?.length ? `<button type="button" class="btn" data-story-chapter-filter="${idx}">View ${ch.commits.length} commit${ch.commits.length === 1 ? '' : 's'} on tree</button>` : ''}
              </div>
            </article>
          `).join('')}
        </div>
      ` : '<div class="card empty-state">Not enough history yet to generate a story.</div>'}
    `;

    const focusStep = (idx) => {
      state.storyStep = idx;
      renderStory(m);
      const el = $(`[data-chapter-idx="${idx}"]`, $('#story-content'));
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    const newBtn = $('#story-new-btn', root);
    if (newBtn) newBtn.addEventListener('click', () => openNewStoryDialog(m));

    const prevBtn = $('#story-prev-btn', root);
    const nextBtn = $('#story-next-btn', root);
    const resetBtn = $('#story-reset-btn', root);
    if (prevBtn) prevBtn.addEventListener('click', () => focusStep(state.storyStep <= 0 ? chapters.length - 1 : state.storyStep - 1));
    if (nextBtn) nextBtn.addEventListener('click', () => focusStep((state.storyStep + 1) % chapters.length));
    if (resetBtn) resetBtn.addEventListener('click', () => { state.storyStep = -1; renderStory(m); });

    $$('[data-story-sha]', root).forEach((el) => {
      el.addEventListener('click', () => {
        state.extraFilter = null;
        state.selectedSha = el.dataset.storySha;
        renderCommitList();
        renderDetail();
        state.selectTab('tree');
      });
    });
    $$('[data-story-chapter-filter]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = chapters[Number(btn.dataset.storyChapterFilter)];
        if (!ch) return;
        state.extraFilter = { kind: 'chapter', label: `Ch ${ch.number}: ${ch.title}`, shas: new Set(ch.commits) };
        if (ch.commits.length) state.selectedSha = ch.commits[0];
        renderCommitList();
        renderDetail();
        state.selectTab('tree');
      });
    });
  }

  // ---------- tree & commits ----------
  function ancestorSet(commits, tipSha) {
    const bySha = new Map(commits.map((c) => [c.sha, c]));
    const seen = new Set();
    const stack = [tipSha];
    while (stack.length) {
      const sha = stack.pop();
      if (seen.has(sha)) continue;
      seen.add(sha);
      const c = bySha.get(sha);
      if (c) for (const p of c.parents) stack.push(p);
    }
    return seen;
  }

  function matchesFilters(c, reachable) {
    if (reachable && !reachable.has(c.sha)) return false;
    if (state.filter === 'agent' && !c.isAgent) return false;
    if (state.filter === 'human' && c.isAgent) return false;
    if (state.filter === 'flagged' && !c.risk.flags.some((f) => f.severity === 'high' || f.severity === 'medium')) return false;
    if (state.filter === 'unrelated' && c.goal?.label !== 'unrelated') return false;
    if (state.extraFilter) {
      if ((state.extraFilter.kind === 'theme' || state.extraFilter.kind === 'chapter') && !state.extraFilter.shas.has(c.sha)) return false;
      if (state.extraFilter.kind === 'area' && !c.areas.includes(state.extraFilter.area)) return false;
    }
    if (state.search) {
      const q = state.search;
      const hay = `${c.short} ${c.subject} ${c.body} ${c.author} ${c.scope || ''} ${c.areas.join(' ')} ${c.files.map((f) => f.path).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function renderCommitList() {
    const m = state.model;
    const list = $('#commit-list');
    const colGap = 16;
    const graphW = Math.max(40, m.graph.width * colGap + 20);
    $('#commit-graph-container').style.setProperty('--graph-w', `${graphW}px`);

    const extraBar = $('#active-filter-bar');
    if (state.extraFilter) {
      extraBar.classList.remove('hidden');
      $('#active-filter-text').textContent = `Filtered by ${state.extraFilter.kind}: ${state.extraFilter.label}`;
    } else {
      extraBar.classList.add('hidden');
    }

    const banner = $('#branch-context-banner');
    if (banner) {
      const selectedBranch = state.ref ? (m.branches || []).find((b) => b.sha === state.ref) : null;
      if (selectedBranch) {
        banner.classList.remove('hidden');
        banner.innerHTML = `
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong class="mono">${esc(selectedBranch.name)}</strong>
            <span class="chip ${selectedBranch.status === 'active' ? 'warn' : selectedBranch.status === 'merged' ? 'good' : 'ref-branch'}">${esc(selectedBranch.status)}</span>
            ${selectedBranch.summarySource === 'ai' ? '<span class="chip agent">AI</span>' : ''}
          </div>
          <div class="muted">${esc(selectedBranch.summary)}</div>
        `;
      } else {
        banner.classList.add('hidden');
        banner.innerHTML = '';
      }
    }

    const reachable = state.ref ? ancestorSet(m.commits, state.ref) : null;
    const hasFilter = state.filter !== 'all' || Boolean(state.search) || Boolean(reachable) || Boolean(state.extraFilter);

    list.innerHTML = m.commits.map((c) => {
      const match = matchesFilters(c, reachable);
      const selected = c.sha === state.selectedSha;
      const total = c.stats.added + c.stats.deleted || 1;
      const addW = Math.round((c.stats.added / total) * 100);
      const delW = Math.round((c.stats.deleted / total) * 100);
      const highFlags = c.risk.flags.filter((f) => f.severity === 'high');
      const refChips = [
        c.isHead ? '<span class="chip ref-head">HEAD</span>' : '',
        ...c.refs.slice(0, 3).map((r) => `<span class="chip ref-${r.kind}">${esc(r.name)}</span>`),
      ].join('');
      const typeTone = c.type === 'fix' || c.type === 'revert' ? 'warn' : c.type === 'feat' ? 'good' : 'neutral';
      const goalDot = c.goal ? `<span class="dot-goal ${c.goal.label}" title="Goal: ${esc(c.goal.label)}${c.goal.hits?.length ? ' (' + esc(c.goal.hits.join(', ')) + ')' : ''}"></span>` : '';
      const qScore = c.quality.score;

      return `
        <div class="commit-row ${c.isMerge ? 'merge-row' : ''} ${selected ? 'selected' : ''} ${hasFilter && !match ? 'dimmed' : ''}" data-sha="${c.sha}" role="button" tabindex="0">
          <div class="row-graph-spacer"></div>
          <div class="commit-main">
            <div class="commit-top">
              ${refChips}
              ${!c.isMerge ? `<span class="chip ${typeTone}">${esc(c.type)}</span>` : ''}
              <span class="commit-subject" title="${esc(c.subject)}">${esc(c.subject || '(no subject)')}</span>
              ${highFlags.length ? `<span class="chip bad" title="${esc(highFlags.map((f) => f.message).join('\n'))}">⚑ ${highFlags.length}</span>` : ''}
              ${c.risk.deps.added.length ? `<span class="chip warn" title="New dependencies">+${c.risk.deps.added.length} dep</span>` : ''}
            </div>
            <div class="commit-meta">
              <span class="mono">${c.short}</span>
              ${goalDot}
              <span class="chip ${c.isAgent ? 'agent' : 'human'}">${c.isAgent ? 'Agent' : 'Human'}</span>
              <span>${esc(c.isAgent && c.agentName ? c.agentName : c.author)}</span>
              ${c.primaryArea ? `<span class="mono faint">${esc(c.primaryArea)}${c.areas.length > 1 ? ` +${c.areas.length - 1}` : ''}</span>` : ''}
              <span class="faint" title="${esc(c.date)}">${relDate(c.date)}</span>
            </div>
          </div>
          <div class="commit-right">
            ${!c.isMerge ? `
              <span class="churn-bar tabular">
                <span class="churn-add">+${c.stats.added}</span>
                <span class="churn-del">−${c.stats.deleted}</span>
              </span>
              <span class="mini-bar" aria-hidden="true">
                <span class="b-add" style="width:${addW}%"></span>
                <span class="b-del" style="width:${delW}%"></span>
              </span>
              <span class="chip ${scoreTone(qScore)}" title="Message quality score">${qScore}</span>
            ` : '<span class="chip neutral">merge</span>'}
          </div>
        </div>
      `;
    }).join('');

    $$('.commit-row', list).forEach((row) => {
      const pick = () => {
        state.selectedSha = row.dataset.sha;
        $$('.commit-row.selected', list).forEach((el) => el.classList.remove('selected'));
        row.classList.add('selected');
        renderDetail();
      };
      row.addEventListener('click', pick);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });

    requestAnimationFrame(drawGraphSvg);
  }

  function drawGraphSvg() {
    const m = state.model;
    if (!m) return;
    const svg = $('#graph-svg');
    const container = $('#commit-graph-container');
    const rows = $$('.commit-row', container);
    if (!rows.length) { svg.innerHTML = ''; return; }

    const colGap = 16;
    const padX = 14;
    const graphW = Math.max(40, m.graph.width * colGap + 20);
    const totalH = container.scrollHeight;

    svg.setAttribute('width', String(graphW));
    svg.setAttribute('height', String(totalH));
    svg.setAttribute('viewBox', `0 0 ${graphW} ${totalH}`);

    const cy = rows.map((el) => el.offsetTop + el.offsetHeight / 2);
    const cx = (col) => padX + col * colGap;

    const parts = [];
    for (const e of m.graph.edges) {
      const x1 = cx(e.fromCol), y1 = cy[e.fromRow];
      const lx = cx(e.lane);
      const y2 = e.offscreen ? totalH : cy[e.toRow];
      const x2 = e.offscreen ? lx : cx(e.toCol);
      const stroke = laneColor(e.lane);
      let d;
      if (e.fromCol === e.lane && e.lane === e.toCol) {
        d = `M ${x1} ${y1} L ${x2} ${y2}`;
      } else {
        const yMid1 = Math.min(y1 + 18, (y1 + y2) / 2);
        const yMid2 = Math.max(y2 - 18, (y1 + y2) / 2);
        d = `M ${x1} ${y1} C ${x1} ${yMid1}, ${lx} ${y1 + 4}, ${lx} ${yMid1} L ${lx} ${yMid2} C ${lx} ${y2 - 4}, ${x2} ${yMid2}, ${x2} ${y2}`;
      }
      parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2" stroke-opacity="0.85" ${e.offscreen ? 'stroke-dasharray="3 3"' : ''}/>`);
    }

    m.commits.forEach((c, row) => {
      const x = cx(c.graph.col);
      const y = cy[row];
      const color = laneColor(c.graph.col);
      const isSelected = c.sha === state.selectedSha;
      const hasHigh = c.risk.flags.some((f) => f.severity === 'high');
      if (c.isMerge) {
        parts.push(`<rect x="${x - 4}" y="${y - 4}" width="8" height="8" rx="1.5" fill="var(--surface)" stroke="${color}" stroke-width="2" transform="rotate(45 ${x} ${y})"/>`);
      } else if (c.isAgent) {
        parts.push(`<circle cx="${x}" cy="${y}" r="${isSelected ? 6 : 5}" fill="${color}" stroke="var(--surface)" stroke-width="2"/>`);
      } else {
        parts.push(`<circle cx="${x}" cy="${y}" r="${isSelected ? 6 : 4.8}" fill="var(--surface)" stroke="${color}" stroke-width="2.4"/>`);
      }
      if (hasHigh) {
        parts.push(`<circle cx="${x}" cy="${y}" r="8" fill="none" stroke="var(--bad)" stroke-width="1.4" stroke-dasharray="2 2"/>`);
      }
    });

    svg.innerHTML = parts.join('');
  }

  function renderDetail() {
    const pane = $('#commit-detail');
    const m = state.model;
    const c = m.commits.find((x) => x.sha === state.selectedSha);
    if (!c) {
      pane.innerHTML = '<div class="empty-state">Select a commit to inspect details.</div>';
      return;
    }
    const issues = c.quality.issues;
    const flags = c.risk.flags;
    const sent = c.sentiment;
    const sentTone = sent.score > 0.15 ? 'good' : sent.score < -0.15 ? 'bad' : 'neutral';

    const byArea = new Map();
    for (const f of c.files) {
      if (!byArea.has(f.area)) byArea.set(f.area, []);
      byArea.get(f.area).push(f);
    }

    const depHtml = (c.risk.deps.added.length || c.risk.deps.removed.length || c.risk.deps.changed.length) ? `
      <div class="detail-section">
        <div class="card-title">Dependency changes</div>
        <ul class="issue-list">
          ${c.risk.deps.added.map((d) => `<li class="issue-item high"><span class="chip bad">added</span><span class="mono">${esc(d.name)}@${esc(d.version)}</span>${d.dev ? '<span class="faint">(dev)</span>' : ''}</li>`).join('')}
          ${c.risk.deps.changed.map((d) => `<li class="issue-item"><span class="chip neutral">updated</span><span class="mono">${esc(d.name)} ${esc(d.from)} → ${esc(d.to)}</span></li>`).join('')}
          ${c.risk.deps.removed.map((d) => `<li class="issue-item"><span class="chip good">removed</span><span class="mono">${esc(d.name)}</span></li>`).join('')}
        </ul>
      </div>` : '';

    pane.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <span class="mono muted" style="font-size:12px;">${c.short} · ${esc(c.date.slice(0, 16).replace('T', ' '))}</span>
        <span class="chip ${c.isAgent ? 'agent' : 'human'}">${c.isAgent ? `Agent (${esc(c.via)})` : 'Human'}</span>
      </div>
      <div class="detail-subject">${esc(c.subject || '(no subject)')}</div>
      <div style="font-size:12px;color:var(--text-muted);">${esc(c.author)} &lt;${esc(c.email)}&gt;</div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">
        <span class="chip neutral">${esc(c.type)}${c.scope ? `(${esc(c.scope)})` : ''}</span>
        ${c.breaking ? '<span class="chip bad">BREAKING</span>' : ''}
        <span class="chip ${scoreTone(c.quality.score)}">Quality ${c.quality.score}/100</span>
        <span class="chip ${sentTone}">Tone ${sent.score >= 0 ? '+' : ''}${sent.score.toFixed(2)}</span>
        ${c.goal ? `<span class="chip ${c.goal.label === 'aligned' ? 'good' : c.goal.label === 'unrelated' ? 'bad' : 'neutral'}">Goal: ${esc(c.goal.label)}</span>` : ''}
      </div>
      ${c.body ? `<pre class="detail-body">${esc(c.body)}</pre>` : ''}
      ${sent.hits?.length ? `<div style="margin-top:7px;font-size:11.5px;" class="muted">Tone words: ${sent.hits.map((h) => `<span class="mono" style="color:${h[0] === '+' ? 'var(--good)' : 'var(--bad)'}">${esc(h)}</span>`).join(' ')}</div>` : ''}
      ${c.goal?.hits?.length ? `<div style="margin-top:4px;font-size:11.5px;" class="muted">Goal matches: ${c.goal.hits.map((h) => `<span class="chip good">${esc(h)}</span>`).join(' ')}</div>` : ''}

      <div class="detail-section">
        <div class="card-title">Risk flags <span class="faint">${flags.length}</span></div>
        ${flags.length ? `<ul class="issue-list">${flags.map((f) => `<li class="issue-item ${f.severity}"><span class="chip ${f.severity === 'high' ? 'bad' : f.severity === 'medium' ? 'warn' : 'neutral'}">${esc(f.kind)}</span><span>${esc(f.message)}</span></li>`).join('')}</ul>` : '<div class="muted" style="font-size:12px;">No risk flags on this commit.</div>'}
      </div>

      ${depHtml}

      <div class="detail-section">
        <div class="card-title">Message &amp; shape checks <span class="faint">${issues.length}</span></div>
        ${issues.length ? `<ul class="issue-list">${issues.map((i) => `<li class="issue-item ${i.severity}"><span class="chip ${i.severity === 'error' ? 'bad' : i.severity === 'warn' ? 'warn' : 'neutral'}">${esc(i.severity)}</span><span>${esc(i.message)}</span></li>`).join('')}</ul>` : '<div class="muted" style="font-size:12px;">Clean commit message and shape.</div>'}
      </div>

      <div class="detail-section">
        <div class="card-title">Files touched <span class="mono faint" style="font-weight:400;">${c.stats.files} · +${c.stats.added} −${c.stats.deleted}</span></div>
        ${[...byArea.entries()].map(([area, files]) => `
          <div style="margin-top:7px;">
            <div style="font-size:11px;font-weight:600;color:var(--text-muted);margin-bottom:2px;" class="mono">${esc(area)} (${files.length})</div>
            <ul class="file-list">
              ${files.slice(0, 30).map((f) => `
                <li class="file-row">
                  <span class="file-path" title="${esc(f.path)}">${esc(f.path)}</span>
                  <span class="mono tabular faint" style="flex-shrink:0;"><span class="churn-add">+${f.added}</span> <span class="churn-del">−${f.deleted}</span></span>
                </li>
              `).join('')}
              ${files.length > 30 ? `<li class="faint" style="font-size:11px;padding:3px 6px;">+${files.length - 30} more files</li>` : ''}
            </ul>
          </div>
        `).join('')}
      </div>
    `;
  }

  // ---------- direction & goal ----------
  function renderDirection(m) {
    const root = $('#direction-content');
    const goal = m.goal?.goal || null;
    const alignPct = m.goal?.alignment != null ? Math.round(m.goal.alignment * 100) : null;
    const driftPct = m.goal?.drift != null ? Math.round(m.goal.drift * 100) : null;
    const ins = m.insights;

    const insightsHtml = ins ? `
      <div class="card">
        <div class="card-title">
          <span>AI Project Direction Summary</span>
          <span class="chip ${ins.stale ? 'warn' : 'good'}">${ins.stale ? 'Stale — HEAD moved' : 'Current'}</span>
        </div>
        <div class="insight-banner">
          <div style="font-weight:600;margin-bottom:4px;">${esc(ins.verdict || ins.direction || 'Review snapshot')}</div>
          <div style="color:var(--text-muted);font-size:13px;">${esc(ins.summary || '')}</div>
        </div>
        ${ins.risks?.length ? `<div style="margin-top:10px;"><strong style="font-size:12px;">Key risks</strong><ul class="issue-list">${ins.risks.map((r) => `<li class="issue-item medium">${esc(r)}</li>`).join('')}</ul></div>` : ''}
        ${ins.suggestions?.length ? `<div style="margin-top:10px;"><strong style="font-size:12px;">Suggested next moves</strong><ul class="issue-list">${ins.suggestions.map((r) => `<li class="issue-item">${esc(r)}</li>`).join('')}</ul></div>` : ''}
        <div class="faint" style="font-size:11px;margin-top:8px;">Generated ${relDate(ins.generatedAt)} at ${esc(ins.headSha?.slice(0, 7) || '')}</div>
      </div>
    ` : '';

    const goalHtml = `
      <div class="card">
        <div class="card-title">
          <span>Project Goal</span>
          ${goal ? `<span class="chip neutral">${esc(goal.scope)} goal</span>` : '<span class="chip warn">No goal set</span>'}
        </div>
        ${goal ? `
          <div style="font-size:13.5px;margin-bottom:10px;white-space:pre-wrap;">${esc(goal.text)}</div>
          ${alignPct != null ? `
            <div class="grid-2" style="margin-bottom:10px;">
              <div>
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>Aligned / partial</span><strong>${alignPct}%</strong></div>
                <div class="meter good"><span style="width:${alignPct}%"></span></div>
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>Unrelated / drift</span><strong>${driftPct}%</strong></div>
                <div class="meter ${driftPct > 40 ? 'bad' : driftPct > 20 ? 'watch' : 'good'}"><span style="width:${driftPct}%"></span></div>
              </div>
            </div>
          ` : ''}
          ${m.goal.keywords?.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px;">${m.goal.keywords.slice(0, 18).map((k) => `<span class="chip neutral">${esc(k)}</span>`).join('')}</div>` : ''}
        ` : `<p class="muted" style="margin:0 0 10px;">Set a project goal so Birch can score whether recent agent commits stay on track or drift into unrelated work.</p>`}
        ${state.live ? `
          <details ${goal ? '' : 'open'}>
            <summary style="cursor:pointer;font-size:12px;color:var(--accent);font-weight:550;">${goal ? 'Edit goal' : 'Write project goal'}</summary>
            <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">
              <textarea id="goal-input" class="goal-textarea" placeholder="Describe the goal or milestone the agent should be working toward…">${esc(goal?.text || '')}</textarea>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <button type="button" id="save-goal-btn" class="btn primary">Save goal</button>
                <label style="font-size:12px;color:var(--text-muted);display:flex;align-items:center;gap:5px;">
                  <input type="checkbox" id="goal-shared-chk" ${goal?.scope === 'shared' ? 'checked' : ''}> Save in .birch/goal.md (shared)
                </label>
              </div>
            </div>
          </details>
        ` : ''}
      </div>
    `;

    const themesHtml = `
      <div class="card">
        <div class="card-title"><span>Workstream themes</span><span class="faint" style="font-size:12px;font-weight:400;">Click a theme to filter commits</span></div>
        <div class="grid-3">
          ${m.direction.themes.map((t) => `
            <div class="theme-card" data-theme-id="${esc(t.id)}" role="button" tabindex="0">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <strong style="font-size:13px;">${esc(t.title)}</strong>
                ${t.active ? '<span class="chip good">active</span>' : '<span class="chip neutral">quiet</span>'}
              </div>
              <div style="font-size:12px;color:var(--text-muted);">${t.count} commits · ${fmtNum(t.churn)} lines · ${esc(t.dominantType)}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    const milestonesHtml = `
      <div class="card">
        <div class="card-title">Milestones &amp; merges</div>
        ${m.direction.milestones.length ? `
          <ul class="milestone-list">
            ${m.direction.milestones.map((ms) => `
              <li class="milestone-item">
                <span class="chip ${ms.kind === 'tag' ? 'ref-tag' : 'neutral'}">${ms.kind === 'tag' ? '🏷 tag' : '⑂ merge'}</span>
                <button type="button" class="btn" data-jump-sha="${ms.sha}" style="padding:2px 7px;font-family:var(--font-mono);">${ms.sha.slice(0, 7)}</button>
                <span style="font-weight:500;">${esc(ms.label)}</span>
                <span class="faint" style="margin-left:auto;font-size:11.5px;">${relDate(ms.date)}</span>
              </li>
            `).join('')}
          </ul>
        ` : '<div class="muted" style="font-size:12.5px;">No tags or merge commits found yet.</div>'}
      </div>
    `;

    root.innerHTML = insightsHtml + goalHtml + themesHtml + milestonesHtml;

    const saveBtn = $('#save-goal-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const text = $('#goal-input').value.trim();
        const shared = $('#goal-shared-chk').checked;
        const res = await fetch('/api/goal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, shared }),
        });
        if (res.ok) {
          toast('Goal saved');
          await fetchModel();
        } else {
          toast('Failed to save goal');
        }
      });
    }

    $$('.theme-card', root).forEach((card) => {
      const go = () => {
        const t = m.direction.themes.find((x) => x.id === card.dataset.themeId);
        if (!t) return;
        state.extraFilter = { kind: 'theme', label: t.title, shas: new Set(t.commits) };
        renderCommitList();
        state.selectTab('tree');
      };
      card.addEventListener('click', go);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });

    $$('[data-jump-sha]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedSha = btn.dataset.jumpSha;
        renderCommitList();
        renderDetail();
        state.selectTab('tree');
      });
    });
  }

  // ---------- hotspots ----------
  function renderHotspots(m) {
    const root = $('#hotspots-content');
    const hs = m.hotspots;
    const totalChurn = hs.areas.reduce((s, a) => s + a.churn, 0);
    const maxArea = Math.max(1, ...hs.areas.map((a) => a.churn));

    const areaTiles = hs.areas.slice(0, 18).map((a) => {
      const intensity = Math.round((a.churn / maxArea) * 100);
      return `
        <button type="button" class="area-tile ${state.hotspotArea === a.area ? 'active' : ''}" data-area="${esc(a.area)}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;">
            <span class="area-name" title="${esc(a.area)}">${esc(a.area)}</span>
            <span class="faint mono" style="font-size:11px;">${a.files}f</span>
          </div>
          <div style="font-size:12px;color:var(--text-muted);">${fmtNum(a.churn)} lines · ${a.commits} commits</div>
          <div class="meter"><span style="width:${intensity}%;background:var(--accent)"></span></div>
        </button>
      `;
    }).join('');

    const timelineSvg = renderTimelineChart(hs.timeline);

    const rows = hs.files
      .filter((f) => !state.hotspotArea || f.area === state.hotspotArea)
      .slice()
      .sort((a, b) => {
        const k = state.hotspotSort;
        const av = a[k];
        const bv = b[k];
        return state.hotspotDir === 'desc' ? (bv > av ? 1 : bv < av ? -1 : 0) : (av > bv ? 1 : av < bv ? -1 : 0);
      });
    const maxHeat = Math.max(1, ...hs.files.map((f) => f.heat));
    const sortArrow = (k) => (state.hotspotSort === k ? (state.hotspotDir === 'desc' ? ' ▼' : ' ▲') : '');

    root.innerHTML = `
      <div class="kpi-strip" style="margin-bottom:0;">
        <div class="kpi"><div class="kpi-label">Files tracked</div><div class="kpi-value">${hs.totalFiles}</div><div class="kpi-sub">${hs.areas.length} active areas</div></div>
        <div class="kpi"><div class="kpi-label">Total churn</div><div class="kpi-value">${fmtNum(totalChurn)}</div><div class="kpi-sub">excluding lockfiles &amp; build output</div></div>
        <div class="kpi"><div class="kpi-label">Concentration</div><div class="kpi-value" style="color:${hs.concentration > 0.65 ? 'var(--warn)' : 'var(--good)'}">${pct(hs.concentration)}</div><div class="kpi-sub">of churn in top 10% of files</div></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-title">
            <span>Area hotspot map</span>
            ${state.hotspotArea ? `<button type="button" id="clear-area-btn" class="btn">Show all</button>` : '<span class="faint" style="font-size:11.5px;font-weight:400;">Click to filter table</span>'}
          </div>
          <div class="area-grid">${areaTiles || '<div class="muted">No area data.</div>'}</div>
        </div>
        <div class="card">
          <div class="card-title"><span>Effort over time</span><span class="faint" style="font-size:11.5px;font-weight:400;">by ${esc(hs.timeline.unit)}</span></div>
          <div class="chart-box">${timelineSvg}</div>
        </div>
      </div>

      <div class="card" style="padding:0;overflow:hidden;">
        <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:13.5px;">Most-edited files ${state.hotspotArea ? `<span class="chip ref-branch">${esc(state.hotspotArea)}</span>` : ''}</strong>
          <span class="faint" style="font-size:12px;">${rows.length} shown · Heat weights recent commits higher</span>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Area</th>
                <th data-sort="heat">Heat${sortArrow('heat')}</th>
                <th data-sort="churn">Churn${sortArrow('churn')}</th>
                <th data-sort="commits">Commits${sortArrow('commits')}</th>
                <th>Last edited</th>
              </tr>
            </thead>
            <tbody>
              ${rows.slice(0, 60).map((f) => {
                const hp = Math.round((f.heat / maxHeat) * 100);
                const heatColor = hp > 70 ? 'var(--bad)' : hp > 40 ? 'var(--warn)' : 'var(--accent)';
                return `
                  <tr>
                    <td><span class="mono" style="font-size:12px;">${esc(f.path)}</span> ${f.core ? '<span class="chip bad">core</span>' : ''}</td>
                    <td><span class="mono faint" style="font-size:11.5px;">${esc(f.area)}</span></td>
                    <td><div class="heat-cell"><div class="heat-bar"><span style="width:${hp}%;background:${heatColor}"></span></div><span class="mono tabular faint" style="font-size:11.5px;">${fmtNum(f.heat)}</span></div></td>
                    <td class="mono tabular" style="font-size:12px;"><span class="churn-add">+${f.added}</span> <span class="churn-del">−${f.deleted}</span></td>
                    <td class="tabular">${f.commits}</td>
                    <td class="faint" style="font-size:11.5px;white-space:nowrap;">${relDate(f.lastDate)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $$('.area-tile', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.hotspotArea = state.hotspotArea === btn.dataset.area ? '' : btn.dataset.area;
        renderHotspots(m);
      });
    });
    const clearArea = $('#clear-area-btn', root);
    if (clearArea) clearArea.addEventListener('click', () => { state.hotspotArea = ''; renderHotspots(m); });

    $$('th[data-sort]', root).forEach((th) => {
      th.addEventListener('click', () => {
        const k = th.dataset.sort;
        if (state.hotspotSort === k) state.hotspotDir = state.hotspotDir === 'desc' ? 'asc' : 'desc';
        else { state.hotspotSort = k; state.hotspotDir = 'desc'; }
        renderHotspots(m);
      });
    });
  }

  function renderTimelineChart(tl) {
    if (!tl.buckets.length) return '<div class="empty-state">No timeline data.</div>';
    const W = 560, H = 200, padL = 42, padR = 12, padT = 14, padB = 28;
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const maxVal = Math.max(1, ...tl.buckets.map((b) => b.total));
    const areas = tl.areas.filter((a) => tl.buckets.some((b) => (b.byArea[a] || 0) > 0));
    const barW = Math.max(6, Math.min(36, (innerW / tl.buckets.length) - 4));
    const step = innerW / tl.buckets.length;

    const bars = tl.buckets.map((b, i) => {
      let y = padT + innerH;
      const x = padL + i * step + (step - barW) / 2;
      const segs = areas.map((a, ai) => {
        const v = b.byArea[a] || 0;
        if (!v) return '';
        const h = (v / maxVal) * innerH;
        y -= h;
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" fill="${laneColor(ai)}"><title>${esc(b.key)} · ${esc(a)}: ${fmtNum(v)} lines</title></rect>`;
      }).join('');
      const showLbl = tl.buckets.length <= 10 || i % Math.ceil(tl.buckets.length / 8) === 0;
      const lbl = showLbl ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" font-size="10" text-anchor="middle" fill="var(--text-faint)">${esc(b.key.slice(5))}</text>` : '';
      return segs + lbl;
    }).join('');

    const legend = areas.map((a, ai) => `<span class="legend-item"><span class="legend-swatch" style="background:${laneColor(ai)}"></span>${esc(a)}</span>`).join('');
    return `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;max-height:220px;" role="img" aria-label="Churn by area over time">
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + innerH}" stroke="var(--border)"/>
        <line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="var(--border)"/>
        <text x="${padL - 6}" y="${padT + 9}" font-size="10" text-anchor="end" fill="var(--text-faint)">${fmtNum(maxVal)}</text>
        <text x="${padL - 6}" y="${padT + innerH}" font-size="10" text-anchor="end" fill="var(--text-faint)">0</text>
        ${bars}
      </svg>
      <div class="legend">${legend}</div>
    `;
  }

  // ---------- health & sentiment ----------
  function renderHealth(m) {
    const root = $('#health-content');
    const h = m.health;
    const score = h.score ?? 0;
    const tone = scoreTone(score);
    const circ = 2 * Math.PI * 46;
    const dash = circ * (score / 100);
    const sentColor = h.sentiment?.score > 0.1 ? 'good' : h.sentiment?.score < -0.1 ? 'bad' : 'neutral';

    const strained = m.commits
      .filter((c) => !c.isMerge && c.sentiment.score < -0.15)
      .sort((a, b) => a.sentiment.score - b.sentiment.score)
      .slice(0, 8);

    const depCommits = m.summary.newDependencies;
    const coreFlagged = m.commits.filter((c) => c.risk.flags.some((f) => f.severity === 'high'));

    root.innerHTML = `
      <div class="card">
        <div class="health-hero">
          <div class="gauge">
            <svg viewBox="0 0 116 116" width="116" height="116" role="img" aria-label="Health score ${score} out of 100">
              <circle cx="58" cy="58" r="46" fill="none" stroke="var(--surface-2)" stroke-width="11"/>
              <circle cx="58" cy="58" r="46" fill="none" stroke="var(--${tone})" stroke-width="11" stroke-linecap="round"
                stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 58 58)"/>
            </svg>
            <div class="gauge-center">
              <span class="gauge-num" style="color:var(--${tone})">${h.score ?? '—'}</span>
              <span class="gauge-label">/ 100</span>
            </div>
          </div>
          <div style="flex:1;min-width:220px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h2 style="margin:0;font-size:20px;">${esc(h.mood)}</h2>
              <span class="chip ${sentColor}">Tone: ${esc(h.sentiment?.label || '—')} (${h.sentiment?.score ?? 0})</span>
              ${h.previousScore != null ? `<span class="chip ${h.trend >= 0 ? 'good' : 'bad'}">${h.trend >= 0 ? '+' : ''}${h.trend} vs prior window</span>` : ''}
            </div>
            <p class="muted" style="margin:6px 0 0;font-size:13px;">Scored across the last <strong>${h.window || 0}</strong> non-merge commits. Combines commit hygiene, fix/revert rate, test discipline, commit focus, rework, risk flags, and message tone.</p>
          </div>
        </div>
      </div>

      <div class="grid-3">
        ${h.indicators.map((ind) => `
          <div class="indicator-card">
            <div class="indicator-top">
              <span class="indicator-name">${esc(ind.label)}</span>
              <span class="chip ${ind.status === 'good' ? 'good' : ind.status === 'watch' ? 'warn' : 'bad'}">${ind.score}</span>
            </div>
            <div class="meter ${ind.status}"><span style="width:${ind.score}%"></span></div>
            <div style="font-size:12px;font-weight:550;">${esc(ind.value)}</div>
            <div style="font-size:11.5px;color:var(--text-muted);">${esc(ind.detail)}</div>
          </div>
        `).join('')}
      </div>

      <div class="card">
        <div class="card-title"><span>Sentiment &amp; message quality trend</span><span class="faint" style="font-size:11.5px;font-weight:400;">5-commit rolling average</span></div>
        <div class="chart-box">${renderSentimentChart(h.series)}</div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-title">Strained / negative commits <span class="faint">${strained.length}</span></div>
          ${strained.length ? `
            <ul class="issue-list">
              ${strained.map((c) => `
                <li class="issue-item high" style="flex-direction:column;gap:3px;cursor:pointer;" data-jump-sha="${c.sha}">
                  <div style="display:flex;align-items:center;gap:6px;width:100%;flex-wrap:wrap;">
                    <span class="mono" style="font-size:11.5px;">${c.short}</span>
                    <span class="chip bad">${c.sentiment.score.toFixed(2)}</span>
                    <strong style="font-size:12px;">${esc(c.subject)}</strong>
                  </div>
                  <div class="muted" style="font-size:11px;">Signals: ${c.sentiment.hits.map((x) => `<span class="mono">${esc(x)}</span>`).join(' ')}</div>
                </li>
              `).join('')}
            </ul>
          ` : '<div class="muted" style="font-size:12.5px;">No strongly negative commit messages detected.</div>'}
        </div>

        <div class="card">
          <div class="card-title">New dependencies &amp; high-risk edits</div>
          ${depCommits.length ? `
            <div style="font-size:12px;font-weight:600;margin-bottom:4px;">Dependencies added</div>
            <ul class="issue-list" style="margin-bottom:10px;">
              ${depCommits.map((d) => `
                <li class="issue-item medium" style="cursor:pointer;" data-jump-sha="${d.sha}">
                  <span class="mono" style="font-size:11.5px;">${d.sha.slice(0, 7)}</span>
                  <span class="mono"><strong>${esc(d.name)}</strong>@${esc(d.version)}</span>
                  ${d.dev ? '<span class="chip neutral">dev</span>' : '<span class="chip warn">runtime</span>'}
                </li>
              `).join('')}
            </ul>
          ` : '<div class="muted" style="font-size:12.5px;margin-bottom:10px;">No new dependencies added.</div>'}
          <div style="font-size:12px;font-weight:600;margin-bottom:4px;">High-risk commits (${coreFlagged.length})</div>
          <ul class="issue-list">
            ${coreFlagged.slice(0, 8).map((c) => `
              <li class="issue-item" style="cursor:pointer;" data-jump-sha="${c.sha}">
                <span class="mono" style="font-size:11.5px;">${c.short}</span>
                <span>${esc(c.subject)}</span>
                <span class="chip bad" style="margin-left:auto;">${esc(c.risk.flags.find((f) => f.severity === 'high').kind)}</span>
              </li>
            `).join('') || '<li class="muted" style="font-size:12px;">None.</li>'}
            ${coreFlagged.length > 8 ? `<li class="faint" style="font-size:11.5px;padding:2px 6px;">+${coreFlagged.length - 8} more high-risk commits — use the Flagged filter in Tree &amp; Commits to view all.</li>` : ''}
          </ul>
        </div>
      </div>
    `;

    $$('[data-jump-sha]', root).forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedSha = el.dataset.jumpSha;
        renderCommitList();
        renderDetail();
        state.selectTab('tree');
      });
    });
  }

  function renderSentimentChart(series) {
    if (!series.length) return '<div class="empty-state">No commits to plot.</div>';
    const W = 1120, H = 210, padL = 52, padR = 16, padT = 24, padB = 26;
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const x = (i) => (series.length === 1 ? padL + innerW / 2 : padL + (i / (series.length - 1)) * innerW);
    const ySent = (v) => padT + ((1 - v) / 2) * innerH;
    const yQual = (v) => padT + (1 - v / 100) * innerH;
    const sentPath = series.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${ySent(p.rollingSentiment).toFixed(1)}`).join(' ');
    const qualPath = series.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${yQual(p.rollingQuality).toFixed(1)}`).join(' ');
    const zeroY = ySent(0).toFixed(1);

    return `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;max-height:220px;" role="img" aria-label="Rolling sentiment and quality chart">
        <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="var(--border-strong)" stroke-dasharray="4 4"/>
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + innerH}" stroke="var(--border)"/>
        <text x="${padL - 6}" y="${padT + 8}" font-size="10" text-anchor="end" fill="var(--text-faint)">+1 / 100</text>
        <text x="${padL - 6}" y="${Number(zeroY) + 3}" font-size="10" text-anchor="end" fill="var(--text-faint)">0 / 50</text>
        <text x="${padL - 6}" y="${padT + innerH}" font-size="10" text-anchor="end" fill="var(--text-faint)">−1 / 0</text>
        <path d="${qualPath}" fill="none" stroke="var(--human)" stroke-width="2" stroke-opacity="0.7" stroke-dasharray="5 3"/>
        <path d="${sentPath}" fill="none" stroke="var(--accent)" stroke-width="2.5"/>
        ${series.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${ySent(p.sentiment).toFixed(1)}" r="2.6" fill="${p.sentiment < -0.15 ? 'var(--bad)' : p.sentiment > 0.15 ? 'var(--good)' : 'var(--text-faint)'}"><title>${esc(p.date.slice(0, 10))} · ${p.sha.slice(0, 7)} · tone ${p.sentiment} · quality ${p.quality}</title></circle>`).join('')}
        <text x="${padL}" y="${H - 7}" font-size="10" fill="var(--text-faint)">${esc(series[0].date.slice(0, 10))}</text>
        <text x="${W - padR}" y="${H - 7}" font-size="10" text-anchor="end" fill="var(--text-faint)">${esc(series[series.length - 1].date.slice(0, 10))}</text>
      </svg>
      <div class="legend">
        <span class="legend-item"><span class="legend-swatch" style="background:var(--accent)"></span>Rolling message tone (−1 to +1)</span>
        <span class="legend-item"><span class="legend-swatch" style="background:var(--human)"></span>Rolling message quality (0 to 100, dashed)</span>
        <span class="legend-item"><span class="legend-swatch" style="background:var(--bad);border-radius:50%"></span>Individual strained commit</span>
      </div>
    `;
  }

  document.addEventListener('DOMContentLoaded', init);
})();
