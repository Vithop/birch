#!/usr/bin/env bash
# Builds a small demo repository with a realistic mix of human and agent
# commits, feature branches, merges, a tag, dependency changes, core-file edits,
# vague messages and a revert. Usage: make-sample-repo.sh <dir>
set -euo pipefail
DIR="${1:-/tmp/canopy-sample}"
rm -rf "$DIR"; mkdir -p "$DIR"; cd "$DIR"
git init -q -b main
git config user.name "Dana Human"; git config user.email "dana@example.com"

T=$(date -d '2026-12-01T09:00:00' +%s)
tick() { T=$((T + ${1:-7200})); export GIT_AUTHOR_DATE="@$T" GIT_COMMITTER_DATE="@$T"; }
human() { git -c user.name="Dana Human" -c user.email="dana@example.com" commit -q "$@"; }
agent() { git -c user.name="Antigravity Agent" -c user.email="agent@antigravity.google" commit -q "$@"; }
w() { mkdir -p "$(dirname "$1")"; cat > "$1"; }
lines() { for i in $(seq 1 "$2"); do echo "// $1 line $i"; done; }

tick; w README.md <<'EOF'
# Tasker
A small task tracker API.
EOF
w package.json <<'EOF'
{ "name": "tasker", "version": "0.1.0", "dependencies": { "express": "^4.19.0" } }
EOF
w src/server/index.js < <(lines server 30)
git add -A; human -m "chore: scaffold tasker API" -m "Express server skeleton and README."

mkdir -p .canopy
w .canopy/config.json <<'EOF'
{ "corePaths": ["src/core/**", "src/server/index.js"] }
EOF
w .canopy/goal.md <<'EOF'
Ship v1 of the task API: create, list, complete and delete tasks with
persistent storage, user authentication, and full test coverage.
EOF
tick; git add -A; human -m "chore: add canopy review config and project goal"

tick; w src/core/tasks.js < <(lines tasks 60); w test/tasks.test.js < <(lines tasktest 40)
git add -A; agent -m "feat(tasks): add task model with create and list" -m "Introduces the Task entity and an in-memory repository so routes can be built against a stable interface." -m "Co-authored-by: Antigravity <agent@antigravity.google>"

tick; w src/server/routes/tasks.js < <(lines routes 80)
git add -A; agent -m "feat(api): expose POST /tasks and GET /tasks routes" -m "Wires the task repository into Express handlers with input validation."

tick; git checkout -q -b agent/storage
w src/core/storage.js < <(lines storage 120)
python3 - <<'PY'
import json; p=json.load(open('package.json')); p['dependencies']['better-sqlite3']='^11.0.0'; json.dump(p,open('package.json','w'),indent=2)
PY
git add -A; agent -m "feat(storage): persist tasks in SQLite" -m "Swaps the in-memory repository for better-sqlite3 so tasks survive restarts."
tick 3600; w src/core/storage.js < <(lines storage2 130); w test/storage.test.js < <(lines storetest 50)
git add -A; agent -m "test(storage): cover sqlite repository CRUD"
tick 3600; w src/core/storage.js < <(lines storage3 128)
git add -A; agent -m "fix(storage): close db handle on shutdown"
tick 3600; w src/core/storage.js < <(lines storage4 131)
git add -A; agent -m "fix storage again"

tick; git checkout -q main
w docs/api.md < <(lines docs 40)
git add -A; human -m "docs: document task endpoints"
tick; git merge -q --no-ff agent/storage -m "Merge branch 'agent/storage'"
git tag v0.2.0

tick; git checkout -q -b agent/auth
w src/auth/session.js < <(lines session 90); w src/auth/middleware.js < <(lines mw 45)
python3 - <<'PY'
import json; p=json.load(open('package.json')); p['dependencies']['jsonwebtoken']='^9.0.2'; p['dependencies']['bcrypt']='^5.1.1'; p.setdefault('devDependencies',{})['nodemon']='^3.1.0'; json.dump(p,open('package.json','w'),indent=2)
PY
git add -A; agent -m "feat(auth): add JWT sessions and password hashing" -m "Adds login/session middleware guarding the task routes." -m "Co-authored-by: Antigravity <agent@antigravity.google>"
tick 2400; w src/server/index.js < <(lines server2 44)
git add -A; agent -m "Updated server"
tick 2400; w src/ui/theme.css < <(lines theme 300); w src/ui/dashboard.js < <(lines dash 420); w src/ui/widgets.js < <(lines widgets 260); w src/server/routes/stats.js < <(lines stats 70)
git add -A; agent -m "feat: add admin dashboard with charts, theming and stats endpoint"
tick 2400; w src/auth/session.js < <(lines session2 95)
git add -A; agent -m "fix(auth): handle expired tokens" -m "Expired JWTs previously threw a 500; they now return 401 so clients can refresh."
tick 2400; w src/ui/dashboard.js < <(lines dash2 430)
git add -A; agent -m "wip"
tick 1200; git -c user.name="Antigravity Agent" -c user.email="agent@antigravity.google" revert --no-edit HEAD >/dev/null
tick 2400; w src/ui/dashboard.js < <(lines dash3 436); w src/ui/widgets.js < <(lines widgets2 270)
git add -A; agent -m "hack: quick workaround for broken chart render"

tick; git checkout -q main
w src/core/tasks.js < <(lines tasks2 66); w test/tasks.test.js < <(lines tasktest2 48)
git add -A; human -m "feat(tasks): support completing and deleting tasks" -m "Adds PATCH /tasks/:id/complete and DELETE /tasks/:id with tests."
tick; git checkout -q agent/auth
echo "Generated with Antigravity" > /dev/null
echo "node_modules" > .gitignore; git add -A; agent -m "chore: ignore node_modules"
git checkout -q main
echo "Sample repo created at $DIR"
