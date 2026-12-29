---
name: birch-review
description: Run a cloud-style git tree review using Birch. Visualizes the commit graph, agent vs. human commits, message quality, project direction & goal drift, file hotspots, dependency/core-file risk flags, and project health sentiment. Use when reviewing recent agent commits, checking whether a repo is drifting from its goal, inspecting hotspots, or launching the live Birch review dashboard.
---

# Birch Review Workflow

Use Birch to review **the forest, not the individual lines**: git tree shape, commit messages, workstream themes, goal alignment, hotspots, risk/dependency flags, and project health.

## Steps

1. **Gather the review digest**
   - Call the MCP tool `birch_summary` for the target repository (or run `node <plugin_root>/bin/birch.mjs summary --repo <path> --json` if MCP isn't attached).
   - Inspect:
     - `health` score, mood, trend, sentiment label, and indicator breakdown
     - `goal` alignment & drift (if a goal is set; if missing and the user stated a goal, offer to save it with `birch_set_goal`)
     - `themes` and `topAreas` / `topFiles` (hotspots)
     - `flaggedCommits` and `summary.newDependencies`
     - `recentCommits` (message quality, sentiment, agent vs human share)

2. **Publish directional insights (recommended)**
   - Synthesize a crisp assessment of where the project is heading and call `birch_publish_insights` with:
     - `verdict`: short headline (e.g. "On track for v1 API, but UI churn is drifting")
     - `summary`: 2–4 sentences describing momentum, themes, and project health
     - `branchSummaries`: map of branch name → crisp **2-sentence summary** of what is being developed on that branch and how it stands
     - `risks`: concrete risks (core edits, new deps, rework hotspots, untested fixes, vague commits)
     - `suggestions`: actionable next steps (split oversized commits, add tests, prune deps, realign scope)
     - `story` *(optional)*: custom chronological chapters overriding the auto-generated Story Mode

3. **Surface the visual review**
   - **Standalone dashboard artifact** (best for full exploration across all 4 tabs): call `birch_snapshot` with `compact: false` writing to `<artifact_dir>/birch-review.html` and present the link.
   - **Compact inline chat widget** (quick status snapshot): call `birch_snapshot` with `compact: true` writing to `<artifact_dir>/birch-widget.html` and embed it with `<agent-embed src="file://<artifact_dir>/birch-widget.html"></agent-embed>`.
   - **Live local web UI** (when the user has a local browser reaching localhost): call `birch_open_review` to start the live HTTP+SSE dashboard and share its `http://localhost:<port>` URL.

4. **Report concisely in chat**
   - Summarize the health score, tone, goal drift, top hotspots, new dependencies, and any high-risk commits worth discussing. Keep it strictly high-level unless the user asks to drill into a specific commit's diff.
