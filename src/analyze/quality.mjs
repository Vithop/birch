// Commit message & shape quality checks. Each issue has a severity and weight;
// the score is 100 minus the weighted issues (floored at 0).
import { CONVENTIONAL_TYPES } from './classify.mjs';
import { TRAILER } from './health.mjs';

const VAGUE = /^(wip|fix(es|ed)?|update[sd]?|changes?|misc|stuff|tmp|temp|test(ing)?|cleanup|minor|tweaks?|refactor|more|asdf|done|final|ok|save|progress|work|edits?|small fix(es)?|various( fixes| changes)?|some changes|fix(ed)? (it|bug|stuff|things|issues?)|update code|\.+|-+)$/i;
const VERB_NOUN = /^(update[sd]?|change[sd]?|fix(es|ed)?|modif(y|ied|ies)|tweak(s|ed)?|edit(s|ed)?|improve[sd]?|refactor(s|ed)?|clean(ed)?)\s+(the\s+)?[\w.-]+$/i;
const NON_IMPERATIVE = /^(added|adding|fixed|fixing|updated|updating|changed|changing|removed|removing|implemented|implementing|created|creating|refactored|refactoring)\b/i;

const W = { error: 30, warn: 15, info: 5 };

export function checkQuality(commit, { conventional, limits, isMerge }) {
  const issues = [];
  const add = (severity, code, message) => issues.push({ severity, code, message });
  const subject = commit.subject.trim();
  const conv = commit.conventional;
  const desc = (conv ? conv.desc : subject).trim();

  if (isMerge) return { score: 100, issues };

  if (!subject) add('error', 'empty', 'Empty commit message.');
  if (VAGUE.test(desc) || VERB_NOUN.test(desc) || desc.split(/\s+/).length < 2) {
    add('warn', 'vague', `Subject "${subject}" doesn't say what changed or why.`);
  }
  if (subject.length > 72) add('info', 'long-subject', `Subject is ${subject.length} chars (aim for ≤ 72).`);
  if (/\.$/.test(subject)) add('info', 'trailing-period', 'Subject ends with a period.');
  if (NON_IMPERATIVE.test(desc)) add('info', 'mood', 'Use the imperative mood ("Add", not "Added").');

  if (conventional !== 'off') {
    const sev = conventional === 'require' ? 'warn' : 'info';
    if (!conv) add(sev, 'not-conventional', 'Not a Conventional Commit (type(scope): description).');
    else if (!CONVENTIONAL_TYPES.includes(conv.type)) add(sev, 'unknown-type', `Unknown commit type "${conv.type}".`);
  }

  const lines = commit.stats.added + commit.stats.deleted;
  const bodyWords = commit.body.replace(TRAILER, '').trim().split(/\s+/).filter(Boolean).length;
  if (lines > limits.maxLinesPerCommit) {
    add('warn', 'oversized', `Large commit: ${lines} lines changed (limit ${limits.maxLinesPerCommit}). Consider splitting.`);
  }
  if (commit.stats.files > limits.maxFilesPerCommit) {
    add('warn', 'many-files', `Touches ${commit.stats.files} files (limit ${limits.maxFilesPerCommit}).`);
  }
  if (commit.areas.length > limits.maxAreasPerCommit) {
    add('warn', 'mixed-concerns', `Spans ${commit.areas.length} areas (${commit.areas.slice(0, 5).join(', ')}…) — likely mixes concerns.`);
  }
  if (lines > 150 && bodyWords < 5) {
    add('warn', 'no-body', `${lines}-line change with no body explaining why.`);
  }
  if (commit.stats.files === 0 && !isMerge) add('info', 'empty-diff', 'Commit has no file changes.');

  const score = Math.max(0, 100 - issues.reduce((s, i) => s + W[i.severity], 0));
  return { score, issues };
}
