# Birch Review Guidelines

When the user asks to review agent commits, check project direction, inspect git history health, or run a Birch review:

- Think at the **cloud-review level** — focus on branch structure, commit messages, themes, goal alignment/drift, file hotspots, dependency changes, core-file edits, and overall project health sentiment rather than line-by-line code diffs.
- Use Birch's MCP tools (`birch_summary`, `birch_open_review`, `birch_snapshot`, `birch_set_goal`, `birch_publish_insights`) instead of scraping raw `git log` manually.
- Whenever you write a narrative direction summary, call `birch_publish_insights` so the user sees it inside the Direction & Goal tab of the dashboard.
- Keep commit messages informative and Conventional-Commit formatted (`type(scope): imperative summary`), with a short body explaining *why* on changes over ~150 lines.
- Never commit private Birch state (Birch stores private goals and insights under `.git/birch/` automatically).
