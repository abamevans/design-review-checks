import assert from "node:assert/strict";
import test from "node:test";

import { runAccessibility } from "../checks/accessibility/check.ts";
import { baseConfig, source, tokens } from "./fixture.ts";

const palette = tokens({
  color: new Map([
    ["#ffffff", "--color-surface"],
    ["#111111", "--color-ink"],
  ]),
  colorsByName: new Map([
    ["--color-surface", "#ffffff"],
    ["--color-ink", "#111111"],
  ]),
});

function rules(text: string, file = "Form.tsx") {
  return runAccessibility([source(file, text)], baseConfig(), palette).map(
    (item) => `${item.severity} ${item.rule}`,
  );
}

test("missing label, alt, and a clickable div", () => {
  const found = rules(`export function Form() {
  return (
    <div onClick={() => join()}>
      <img src="/mark.png" />
      <input placeholder="Email" />
    </div>
  );
}
`);
  assert.deepEqual(found, [
    "blocker accessibility/clickable-div",
    "blocker accessibility/missing-alt",
    "blocker accessibility/missing-label",
  ]);
});

test("a label, empty alt, and a button are clean", () => {
  const found = rules(`export function Form() {
  return (
    <button type="button">
      <img src="/mark.png" alt="" />
      <label>
        Email address
        <input type="email" />
      </label>
    </button>
  );
}
`);
  assert.deepEqual(found, []);
});

test("aria-label and a linked label count as a name", () => {
  const found = rules(`export function Form() {
  return (
    <div>
      <label htmlFor="email">Email address</label>
      <input id="email" />
      <input aria-label="Search" />
    </div>
  );
}
`);
  assert.deepEqual(found, []);
});

test("html gets the same label, alt, and click checks", () => {
  const found = rules(
    `<div onclick="join()">
      <img src="/mark.png">
      <input>
    </div>`,
    "form.html",
  );
  assert.ok(found.includes("blocker accessibility/missing-alt"));
  assert.ok(found.includes("blocker accessibility/missing-label"));
});

test("contrast uses the element style and the configured ratio", () => {
  const low = runAccessibility(
    [
      source(
        "Card.tsx",
        `export function Card() {
  return (
    <p style={{ color: "#8a8a8a", background: "#ffffff" }}>Sign in</p>
  );
}
`,
      ),
    ],
    baseConfig(),
    palette,
  );
  assert.equal(low.length, 1);
  assert.equal(low[0]?.rule, "accessibility/contrast");
  assert.match(low[0]?.message ?? "", /3\.45:1/);

  const high = runAccessibility(
    [
      source(
        "Card.tsx",
        `export function Card() {
  return (
    <p style={{ color: "var(--color-ink)", background: "var(--color-surface)" }}>Sign in</p>
  );
}
`,
      ),
    ],
    baseConfig(),
    palette,
  );
  assert.deepEqual(high, []);
});

function contrastOf(files: ReturnType<typeof source>[]) {
  return runAccessibility(files, baseConfig(), palette)
    .filter((item) => item.rule === "accessibility/contrast")
    .map((item) => `${item.file}:${item.message}`);
}

test("a style block and a linked stylesheet supply contrast", () => {
  const block = contrastOf([
    source(
      "page.html",
      `<style>
        .card { color: #8a8a8a; background: #ffffff; }
        .ink { color: #111111; background: #ffffff; }
      </style>
      <p class="card">Low</p>
      <p class="ink">Ok</p>`,
    ),
  ]);
  assert.deepEqual(block, ["page.html:#8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1."]);

  const linked = contrastOf([
    source("page.html", `<link rel="stylesheet" href="./site.css"><p class="muted">Help</p>`),
    source("site.css", `body { background: #ffffff; }\n.muted { color: #8a8a8a; }\n`),
  ]);
  assert.deepEqual(linked, ["site.css:#8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1."]);
});

test("hover, media, and layer rules are not contrast", () => {
  const found = contrastOf([
    source(
      "page.html",
      `<style>
        a { color: #111111; background: #ffffff; }
        a:hover { color: #cccccc; }
        @media (max-width: 600px) { a { color: #cccccc; } }
        @layer bad { a { color: #cccccc; } }
      </style>
      <a href="/">Home</a>`,
    ),
  ]);
  assert.deepEqual(found, []);
});

test("cascade keeps inline, important, and custom properties deterministic", () => {
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>p { color: #cccccc; background: #ffffff; }</style><p style="color: #111111">Ok</p>`,
      ),
    ]),
    [],
  );
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>p { color: #111111 !important; background: #ffffff; }</style><p style="color: #cccccc">Ok</p>`,
      ),
    ]),
    [],
  );
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>p { color: #111111; background: #ffffff; }</style><p style="color: #cccccc !important">Bad</p>`,
      ),
    ]),
    ["page.html:#cccccc on #ffffff is 1.61:1. Minimum is 4.5:1."],
  );
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>
          :root { --ink: #111111; --paper: #ffffff; }
          .night { --ink: #f5f5f5; --paper: #111111; }
          p { color: var(--ink); background-color: var(--paper); }
        </style>
        <p>Day</p>
        <p class="night">Night</p>`,
      ),
    ]),
    [],
  );
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>:root { --ink: #8a8a8a; --paper: #ffffff; } p { color: var(--ink); background: var(--paper); }</style><p>Low</p>`,
      ),
    ]),
    ["page.html:var(--ink) on var(--paper) is 3.45:1. Minimum is 4.5:1."],
  );
});

test("gradients, hidden text, remote sheets, and unlinked css are skipped", () => {
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>.shade { color: #111111; background: linear-gradient(#000, #fff); }</style><p class="shade">Text</p>`,
      ),
    ]),
    [],
  );
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>p { color: #8a8a8a; background: #ffffff; }</style><p hidden>Secret</p><p aria-hidden="true">Also</p><p>Shown</p>`,
      ),
    ]),
    ["page.html:#8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1."],
  );
  assert.deepEqual(
    contrastOf([
      source("page.html", `<link rel="stylesheet" href="https://cdn.example.com/a.css"><p>Hi</p>`),
    ]),
    [],
  );
  assert.deepEqual(
    contrastOf([
      source("Card.tsx", `export function Card() { return <p className="muted">Help</p>; }\n`),
      source("site.css", `.muted { color: #8a8a8a; background: #ffffff; }\n`),
    ]),
    [],
  );
});

test("named colors, child selectors, and local imports resolve", () => {
  assert.deepEqual(
    contrastOf([
      source("page.html", `<p style="color: gray; background: white">Gray</p>`),
    ]),
    ["page.html:gray on white is 3.95:1. Minimum is 4.5:1."],
  );
  assert.deepEqual(
    contrastOf([
      source("page.html", `<p style="color: white; background: black">Ok</p>`),
    ]),
    [],
  );
  assert.deepEqual(
    contrastOf([
      source(
        "page.html",
        `<style>.card { background: #ffffff; } .card > p { color: #8a8a8a; }</style><div class="card"><p>Bad</p><div><p>Nested</p></div></div>`,
      ),
    ]),
    ["page.html:#8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1."],
  );
  assert.deepEqual(
    contrastOf([
      source("page.html", `<style>@import "extra.css";</style><p class="warn">Low</p>`),
      source("extra.css", `body { background: #ffffff; }\n.warn { color: #8a8a8a; }\n`),
    ]),
    ["extra.css:#8a8a8a on #ffffff is 3.45:1. Minimum is 4.5:1."],
  );
});
