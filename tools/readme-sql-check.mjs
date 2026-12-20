// Does the SQL in the README still match the SQL in the file?
//
//   node tools/readme-sql-check.mjs
//
// README Step 3 embeds the whole of supabase_setup.sql inline and tells the
// reader, in as many words, that "the two are identical". That sentence was
// true when it was written and is not self-enforcing: the setup file is what a
// developer edits, the README copy is what a user PASTES, and nothing connected
// them.
//
// They drifted the moment PDF documents landed. supabase_setup.sql got the
// bucket flipped to private, a `documents` bucket and owner-scoped read
// policies; the README kept `VALUES ('images', 'images', true)` and the old
// open-read policy, under a heading that had been updated to mention documents.
// So it LOOKED current and was not, and anyone setting up a project by
// following Step 3 — which is the documented path — got the old schema and no
// documents bucket at all.
//
// A comparison is the only thing that keeps a sentence like that honest.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");
const sql = readFileSync(path.join(ROOT, "supabase_setup.sql"), "utf8").replace(/\n+$/, "");

// The block is found by its own first line rather than by position, so adding a
// paragraph above it does not break this.
const OPEN = "```sql\n-- ============================================================================\n-- Recall — complete Supabase setup.";
const start = readme.indexOf(OPEN);
if (start === -1) {
  console.error("readme-sql-check: could not find the embedded setup SQL block in README.md.");
  console.error("  It starts with a ```sql fence followed by the file's own banner comment.");
  process.exit(1);
}
const bodyStart = start + "```sql\n".length;
const end = readme.indexOf("\n```", bodyStart);
if (end === -1) {
  console.error("readme-sql-check: the embedded SQL block in README.md is never closed.");
  process.exit(1);
}
const embedded = readme.slice(bodyStart, end);

// The second block: "Already set up? Add the reading log tables" — section 4f
// alone, for a project that is already set up. It is what an existing user
// pastes, so it has to be the file's section 4f word for word, and the section
// has to stay the kind of SQL that block promises: nothing that drops, deletes
// or alters a table holding data.
const UPGRADE_OPEN = "```sql\n-- ============================================================================\n-- 4f. The reading log";
const extraFailures = [];
let extraChecks = 0;
const upgradeStart = readme.indexOf(UPGRADE_OPEN);
extraChecks += 1;
if (upgradeStart === -1) {
  extraFailures.push("README.md has no \"Already set up? Add the reading log tables\" ```sql block (section 4f alone).");
} else {
  const upgradeBodyStart = upgradeStart + "```sql\n".length;
  const upgradeEnd = readme.indexOf("\n```", upgradeBodyStart);
  const upgrade = readme.slice(upgradeBodyStart, upgradeEnd);
  extraChecks += 2;
  if (!sql.includes(upgrade)) extraFailures.push("README's reading-log upgrade block is not section 4f of supabase_setup.sql word for word. Copy it again from the file.");
  if (!upgrade.trimEnd().endsWith("-- End of 4f.")) extraFailures.push("README's reading-log upgrade block stops before \"-- End of 4f.\".");
  // Every statement, comments stripped.
  const code = upgrade.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
  const forbidden = [
    [/\bDROP\s+TABLE\b/i, "DROP TABLE"],
    [/\bDROP\s+(VIEW|FUNCTION|TRIGGER|INDEX|SCHEMA|COLUMN)\b/i, "DROP of a view, function, trigger, index, schema or column"],
    [/\bTRUNCATE\b/i, "TRUNCATE"],
    [/\bDELETE\s+FROM\b/i, "DELETE FROM"],
    [/\bUPDATE\s+\w+\s+SET\b/i, "UPDATE … SET"],
    [/\bALTER\s+COLUMN\b/i, "ALTER COLUMN"]
  ];
  for (const [pattern, name] of forbidden) {
    extraChecks += 1;
    if (pattern.test(code)) extraFailures.push(`Section 4f must stay non-destructive, and it contains ${name}.`);
  }
  // ALTER TABLE only on its own three tables (enabling RLS, adding a constraint).
  const own = new Set(["reading_sessions", "reading_chapter_aliases", "reading_log_resets"]);
  for (const match of code.matchAll(/\bALTER\s+TABLE\s+(\w+)/gi)) {
    extraChecks += 1;
    if (!own.has(match[1])) extraFailures.push(`Section 4f alters ${match[1]}, which is not one of its own tables.`);
  }
  for (const match of code.matchAll(/\bDROP\s+POLICY\s+IF\s+EXISTS\s+"[^"]+"\s+ON\s+(\w+)/gi)) {
    extraChecks += 1;
    if (!own.has(match[1])) extraFailures.push(`Section 4f drops a policy on ${match[1]}, which is not one of its own tables.`);
  }
}
if (extraFailures.length) {
  for (const failure of extraFailures) console.error(`readme-sql-check: ${failure}`);
  console.log(`CHECK: ${extraChecks} checks · ${extraFailures.length} failed`);
  process.exit(1);
}

if (embedded === sql) {
  console.log(`README's embedded SQL matches supabase_setup.sql (${sql.split("\n").length} lines)`);
  console.log(`README's reading-log upgrade block is section 4f word for word, and non-destructive (${extraChecks} checks)`);
  // One assertion per line compared — the count is the point, not the 1: a run
  // that found the block and compared 572 lines reads differently from one that
  // never located the block at all.
  console.log(`CHECK: ${sql.split("\n").length + extraChecks} checks · 0 failed`);
  process.exit(0);
}

// Say WHICH lines differ, not just that they do — the block is 500 lines and
// "they differ" is not a starting point for anyone.
const a = embedded.split("\n");
const b = sql.split("\n");
const diffs = [];
for (let i = 0; i < Math.max(a.length, b.length) && diffs.length < 8; i++) {
  if (a[i] !== b[i]) diffs.push({ line: i + 1, readme: a[i] ?? "(missing)", file: b[i] ?? "(missing)" });
}
console.error(`readme-sql-check: README.md's embedded SQL has drifted from supabase_setup.sql`);
console.error(`  README block: ${a.length} lines · supabase_setup.sql: ${b.length} lines`);
diffs.forEach((d) => {
  console.error(`  line ${d.line}:`);
  console.error(`    README: ${d.readme.slice(0, 100)}`);
  console.error(`    file:   ${d.file.slice(0, 100)}`);
});
console.error("  Fix by replacing the README's ```sql block with supabase_setup.sql verbatim.");
console.log(`CHECK: ${Math.max(a.length, b.length)} checks · ${diffs.length} failed`);
process.exit(1);
