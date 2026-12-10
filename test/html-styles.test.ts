import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { evaluate } from "../src/run.ts";
import { repoRoot } from "./fixture.ts";

const root = path.join(repoRoot, "test/fixtures/html-contrast");

test("html fixture catches style blocks, attributes, and linked contrast", () => {
  const result = evaluate(root, ["--config", "design-review.config.yml"]);
  assert.deepEqual(
    result.files.map((file) => file.path).sort(),
    ["clean.html", "page.html", "site.css"],
  );

  const lines = result.findings
    .map((item) => `${item.file} ${item.severity} ${item.line} ${item.rule} ${item.message}`)
    .sort();

  assert.deepEqual(lines, [
    "page.html blocker 10 design-system/hardcoded-font-size 13px is hard-coded. It is not a font-size token in tokens.css.",
    "page.html blocker 18 design-system/hardcoded-color #111111 is hard-coded. Use var(--color-ink).",
    "page.html blocker 18 design-system/hardcoded-color #ffffff is hard-coded. Use var(--color-surface).",
    "page.html blocker 18 design-system/hardcoded-spacing 8px is hard-coded. Use var(--space-2).",
    "page.html blocker 7 design-system/hardcoded-color #8a8a8a is hard-coded. It is not in tokens.css.",
    "page.html blocker 8 design-system/hardcoded-color #ffffff is hard-coded. Use var(--color-surface).",
    "page.html blocker 9 design-system/hardcoded-spacing 13px is hard-coded. It is not a spacing token in tokens.css.",
    "page.html warn 7 accessibility/contrast #8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1.",
    "site.css blocker 11 design-system/hardcoded-color #111111 is hard-coded. Use var(--color-ink).",
    "site.css blocker 15 design-system/hardcoded-color #cccccc is hard-coded. It is not in tokens.css.",
    "site.css blocker 16 design-system/hardcoded-color #ffffff is hard-coded. Use var(--color-surface).",
    "site.css blocker 2 design-system/hardcoded-color #ffffff is hard-coded. Use var(--color-surface).",
    "site.css blocker 21 design-system/hardcoded-color #cccccc is hard-coded. It is not in tokens.css.",
    "site.css blocker 3 design-system/hardcoded-color #111111 is hard-coded. Use var(--color-ink).",
    "site.css blocker 7 design-system/hardcoded-color #8a8a8a is hard-coded. It is not in tokens.css.",
    "site.css warn 7 accessibility/contrast #8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1.",
  ]);

  const clean = result.findings.filter((item) => item.file === "clean.html");
  assert.deepEqual(clean, []);
  assert.equal(result.failed, true);
});
