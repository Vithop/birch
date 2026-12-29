# Canopy Review Guidelines

When the user asks to review agent commits, check project direction, inspect git history health, or run a Canopy review:

- Think at the **canopy / cloud-review level** — focus on branch structure, commit messages, themes, goal alignment/drift, file hotspots, dependency changes, core-file edits, and overall project health sentiment rather than line-by-line code diffs.
- Use Canopy's MCP tools (`canopy_summary`, `canopy_open_review`, `canopy_snapshot`, `canopy_set_goal`, `canopy_publish_insights`) instead of scraping raw `git log` manually.
- Whenever you write a narrative direction summary, call `canopy_publish_insights` so the user sees it inside the Direction & Goal tab of the dashboard.
- Keep commit messages informative and Conventional-Commit formatted (`type(scope): imperative summary`), with a short body explaining *why* on changes over ~150 lines.
- Never commit private Canopy state (Canopy stores private goals and insights under `.git/canopy/` automatically).
