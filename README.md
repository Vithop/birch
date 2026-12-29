# Birch

**Review the git tree from above.**

Birch is a zero-dependency git tree review plugin built first for **Antigravity** (and portable to any MCP-capable agent harness). Instead of reviewing agent-authored commits line by line, Birch zooms out to the **forest**:

- **Branches with 2-sentence summaries** — lists every branch (default, active, merged) with ahead/behind counts, stats, risk/dep alerts, and a concise 2-sentence summary of what is being developed (auto-generated or AI-published)
- **Story Mode** — turns git history into a chronological, chapter-by-chapter narrative of how the project started, branched out, merged, hit milestones, and reached today
- **Interactive git tree & commit graph** — lane-laid-out SVG branch/merge graph with agent vs. human markers, branch/tag/HEAD chips, search, and cross-tab filtering
- **Commit message & shape quality** — catches vague subjects (`wip`, `Updated server`), oversized or mixed-concern commits, missing bodies on large changes, and Conventional Commit nudges
- **Project direction & goal drift** — groups commits into themes/milestones, scores commit alignment against a project goal, and renders agent-published narrative insights
- **Hotspot map & effort timeline** — recency-weighted file churn, area heatmap tiles, and stacked effort-over-time bars
- **Health & sentiment analyzer** — composite 0–100 health score across 7 indicators (commit hygiene, stability, test discipline, commit focus, rework/thrash, risk exposure, message tone), rolling sentiment trend chart, and strained-commit callouts
- **Risk & dependency flags** — highlights edits to configured `corePaths`, sensitive paths (auth/security, schema/migrations, CI, infra, build config), untested fixes/features, and exact added/updated/removed dependencies parsed from manifests (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Gemfile`, `pubspec.yaml`, `composer.json`)

Everything runs on Node.js 18+ and `git` — **no `npm install` required**.

## Install in Antigravity

Clone Birch into your global or workspace plugins directory:

```bash
# Global (all projects)
git clone https://github.com/Vithop/birch.git ~/.gemini/config/plugins/birch

# Or per-project
git clone https://github.com/Vithop/birch.git .agents/plugins/birch
```

Antigravity automatically discovers `plugin.json`, launches the MCP server from `mcp_config.json`, loads the `birch-review` skill, and applies `rules/AGENTS.md`.

### Using with other MCP harnesses

Point any MCP client at the stdio server:

```json
{
  "mcpServers": {
    "birch": {
      "command": "node",
      "args": ["/path/to/birch/bin/birch.mjs", "mcp"]
    }
  }
}
```

## CLI Usage

```bash
# Start the live dashboard (binds to 127.0.0.1 only, auto-refreshes via SSE)
node bin/birch.mjs serve --repo /path/to/repo --port 4317

# Export a self-contained HTML dashboard snapshot
node bin/birch.mjs snapshot --repo /path/to/repo --out birch-review.html

# Export a compact inline widget HTML
node bin/birch.mjs snapshot --repo /path/to/repo --compact --out birch-widget.html

# Print a summary digest
node bin/birch.mjs summary --repo /path/to/repo

# Set a project goal (stored privately under .git/birch/goal.md, or add --shared for .birch/goal.md)
node bin/birch.mjs goal "Ship v1 API with auth, SQLite storage, and tests" --repo /path/to/repo

# Generate a demo repo and launch Birch on it
npm run demo
```

## MCP Tools

| Tool | Purpose |
| :--- | :--- |
| `birch_open_review` | Start (or reuse) the live local dashboard and return its URL + summary |
| `birch_summary` | Structured digest (health, sentiment, hotspots, themes, drift, flagged commits, new deps) |
| `birch_snapshot` | Write a self-contained HTML snapshot (full dashboard or compact inline widget) |
| `birch_set_goal` | Save a private (`.git/birch/goal.md`) or shared (`.birch/goal.md`) project goal |
| `birch_publish_insights` | Publish AI direction insights (verdict, summary, risks, suggestions) into the Direction tab |
| `birch_stop_review` | Stop the running live review server |

## Per-repo Configuration (optional)

Create `.birch/config.json` in your repository:

```json
{
  "corePaths": ["src/core/**", "src/server/index.js"],
  "agentPatterns": ["my-custom-bot"],
  "conventionalCommits": "prefer",
  "limits": {
    "maxLinesPerCommit": 600,
    "maxFilesPerCommit": 25,
    "maxAreasPerCommit": 4
  },
  "healthWindow": 40
}
```

Private review state (`goal.md`, `insights.json`) is stored under `.git/birch/` so agents cannot accidentally commit it.

## License

MIT
