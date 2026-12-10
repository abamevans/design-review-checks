import assert from "node:assert/strict";
import test from "node:test";

import { runDesignSystem } from "../checks/design-system/check.ts";
import { baseConfig, messages, source, tokens } from "./fixture.ts";

const palette = tokens({
  color: new Map([
    ["#ffffff", "--color-surface"],
    ["#111111", "--color-ink"],
  ]),
  spacing: new Map([["8px", "--space-2"]]),
  font: new Map([["16px", "--font-size-body"]]),
  colorsByName: new Map([["--color-surface", "#ffffff"]]),
});

test("tokens, raw values, and unknown components", () => {
  const findings = runDesignSystem(
    [
      source(
        "Card.tsx",
        `export function Card() {
  return (
    <div style={{ background: "#ffffff", color: "#8a8a8a", padding: "13px", fontSize: "13px" }}>
      <Button>Sign in</Button>
      <FancyBanner />
      <section style={{ padding: "var(--space-2)", border: "1px solid #111111" }} />
    </div>
  );
}
`,
      ),
    ],
    baseConfig(),
    palette,
  );

  const color = messages(findings, "design-system/hardcoded-color");
  assert.ok(color.some((message) => message.includes("var(--color-surface)")));
  assert.ok(color.some((message) => message.includes("#8a8a8a") && message.includes("not in")));
  assert.ok(color.some((message) => message.includes("#111111") && message.includes("var(--color-ink)")));
  assert.equal(color.some((message) => message.includes("1px")), false);

  const spacing = messages(findings, "design-system/hardcoded-spacing");
  assert.deepEqual(spacing, ["13px is hard-coded. It is not a spacing token in tokens.css."]);

  const font = messages(findings, "design-system/hardcoded-font-size");
  assert.deepEqual(font, ["13px is hard-coded. It is not a font-size token in tokens.css."]);

  assert.deepEqual(messages(findings, "design-system/unknown-component"), [
    "FancyBanner is not a known component.",
  ]);
});

test("a token reference and a known component are clean", () => {
  const findings = runDesignSystem(
    [
      source(
        "Button.tsx",
        `export function SignIn() {
  return <Button style={{ background: "var(--color-surface)", padding: "var(--space-2)", fontSize: "var(--font-size-body)" }} />;
}
`,
      ),
    ],
    baseConfig(),
    palette,
  );
  assert.deepEqual(findings, []);
});

test("return <div> is read as JSX", () => {
  const findings = runDesignSystem(
    [source("Card.tsx", `export function Card() { return <div style={{ padding: "8px" }} />; }\n`)],
    baseConfig(),
    palette,
  );
  assert.deepEqual(messages(findings), ["8px is hard-coded. Use var(--space-2)."]);
});

test("html style attributes and style blocks are declarations", () => {
  const findings = runDesignSystem(
    [
      source(
        "page.html",
        `<!DOCTYPE html>
<style>
  .card { color: #8a8a8a; background: #ffffff; padding: 13px; font-size: 13px }
  .round { border-radius: 8px; padding: 8px; }
  /* .skip { color: #123456; padding: 9px; } */
</style>
<!-- <div style="color: #abcdef; padding: 21px">hidden</div> -->
<script>const tag = '<div style="color: #abcdef; margin: 4px"></div>';</script>
<div style="margin: 8px; font-size: 16px">Hi</div>
`,
      ),
    ],
    baseConfig(),
    palette,
  );

  const color = messages(findings, "design-system/hardcoded-color");
  assert.ok(color.some((message) => message.includes("#8a8a8a") && message.includes("not in")));
  assert.ok(color.some((message) => message.includes("var(--color-surface)")));
  assert.equal(color.some((message) => message.includes("#123456") || message.includes("#abcdef")), false);

  assert.deepEqual(messages(findings, "design-system/hardcoded-spacing").sort(), [
    "13px is hard-coded. It is not a spacing token in tokens.css.",
    "8px is hard-coded. Use var(--space-2).",
    "8px is hard-coded. Use var(--space-2).",
  ]);
  assert.deepEqual(messages(findings, "design-system/hardcoded-font-size").sort(), [
    "13px is hard-coded. It is not a font-size token in tokens.css.",
    "16px is hard-coded. Use var(--font-size-body).",
  ]);
});

test("lowercase html is allowed and a spacing token is suggested", () => {
  const findings = runDesignSystem(
    [
      source(
        "Card.tsx",
        `export function Card() {
  return (
    <div style={{ padding: "8px" }} />
  );
}
`,
      ),
    ],
    baseConfig(),
    palette,
  );
  assert.deepEqual(messages(findings), ["8px is hard-coded. Use var(--space-2)."]);
});
