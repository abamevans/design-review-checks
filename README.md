# design-review-checks

This repo is for stopping AI slop in a fast-paced world. AI generates UI faster than a person can review every line. Design-system drift, accessibility gaps, and generic filler copy slip into production unless automated checks fail the pull request the same way a broken test does.

Run [should-we-build-this](https://github.com/abamevans/should-we-build-this) before you build. Brief the agent with [designer-agent-rules](https://github.com/abamevans/designer-agent-rules). `design-review-checks` fails the pull request when the UI drifts. Sign [definition-of-done](https://github.com/abamevans/definition-of-done) when you ship.

The kits run as a loop, not a straight line: direction before the gate, and what I learn after shipping feeds back in.

![Before and after. The generated signup card fails with 10 blockers and 4 warnings. The token-compliant card passes with 0 blockers and 0 warnings.](assets/review-before-after.png)

[Use generative UI smartly](https://github.com/abamevans/designer-agent-rules#philosophy) means generated UI stays inside written supervision. A fixed toolkit is the design-system check. Accessibility and copy are part of the same pass. One blocker fails it.

## The pass

Write the rule down, then let the check keep it. Taste that lives only in a review comment does not survive the next agent run.

`npm run design-review` reads `design-review.config.yml`, loads the tokens and the content guidelines, and scans `scan.roots`. Each rule is `blocker` or `warn`. The report lists the file, the line, the severity, the rule, and what to change.

Exit code `1` means the pass failed. Exit code `0` means there was no blocker. Warnings are printed either way. With `failOn: blocker`, one blocker fails the pass. Set `failOn: warn` if a warning should fail it too.

## What it checks

### Design system

Color, spacing, and type come from the tokens file. A raw value fails.

I read those values in `.css` files. I also read them in `.html`: a `<style>` block and a `style` attribute are the same kind of declaration. I ignore a block inside a comment or a `<script>`. A linked `.css` file is checked when the scan includes it.

- Hex, `rgb()`, and `hsl()` written out instead of `var(--token)`.
- Padding, margin, gap, and inset values that are not spacing tokens.
- `font-size` and `fontSize` values that are not font-size tokens.
- Uppercase JSX tags that are not on the allow list. Lowercase HTML is allowed.

Border radius is its own decision. `border-radius`, `rounded-*`, and a `--radius-*` token often share a number with the spacing scale. A padding of `12px` suggests `--space-3` when that token exists. The radius token stays on the radius scale.

### Tailwind

Brackets are raw values.

- `bg-[#fff]` and `text-[#111]` are color.
- `p-[13px]` and `gap-[17px]` are spacing.
- `text-[11px]` is type.
- `rounded-[8px]` is radius, so it is not a spacing finding.
- `p-[var(--space-3)]` and `bg-[var(--color-surface)]` are tokens.

Named utilities such as `p-4` and `bg-surface` are your theme. Set `designSystem.theme` when an off-list name should fail. A star covers named classes only: `p-*` allows `p-4` and still rejects `p-[13px]`.

### Accessibility

I look for the same kinds of mistakes as axe-core and eslint-plugin-jsx-a11y, from source:

- A control with no label.
- An image with no alt. `alt=""` is fine when the image is decorative.
- A `div` or `span` with `onClick`. Use a button.
- Text contrast below the configured ratio. The sample uses 4.5, the WCAG AA ratio for body text.

Label, alt, and click checks read `.tsx`, `.jsx`, and `.html`.

Contrast reads the foreground that paints text I can see in the file. I take that color from the element's inline style, from a `<style>` block in the same file, or from a local stylesheet this file links with a relative `href` when that file is in the scan. A plain local `@import` is included once. Specificity, source order, and `!important` pick the winner. `color` inherits. The background is the element's own solid color, or the nearest ancestor that paints one. A fragment with no `<body>` still gets `body` and `:root` rules.

I skip a pair instead of guessing. I do not fetch a remote sheet. I do not apply `@media`, `@supports`, `@container`, or `@layer`. I do not apply `:hover`, `:focus`, or other pseudo-classes. I do not read CSS modules or CSS-in-JS. A gradient, an image, a translucent color, or a variable I cannot resolve drops that element. I do not assume black text on a white page. `hidden` and `aria-hidden="true"` are skipped. I check `color` against a solid background, not SVG `fill`. A hard-coded color inside a skipped rule is still a design-system finding. I do not apply a `.css` file that this page does not link.

### Copy

From the content guideline list, matched case-insensitively, on word boundaries:

- Lorem ipsum and other dummy copy.
- Placeholder copy.
- Banned phrases.
- Terminology on the avoid list.

## Config

`design-review.config.yml` is the site config. Point `scan.roots` at your UI, `designSystem.tokens` at your tokens, and `copy.guidelines` at your word list.

Ignored paths can be a file, a directory, or a glob (`vendor`, `**/dist/**`, `**/*.min.css`). The tokens file and the guidelines file are ignored for you, so the token values are not findings.

Prefixes tell scales apart when a length could be either. Radius prefixes are never spacing. Names that already say radius (`--radius-`, `--radii-`, `--rounded-`, or a `radius` segment) stay out of the spacing map even if you set no prefixes. Add a prefix when the scale uses a shorter name, such as `--r-` or `--pad-`.

```yaml
designSystem:
  tokens: tokens.css
  prefixes:
    color: ["--color-", "--brand-"]
    spacing: ["--space-", "--pad-"]
    fontSize: ["--font-size-", "--fs-"]
    radius: ["--radius-", "--r-"]
  theme:
    - bg-surface
    - text-ink
    - p-*
    - px-*
    - gap-*
    - rounded-*
```

## Baseline

An existing product should not start at zero. Record the current findings, commit the file, and fail the pull request only when something new appears.

```bash
npm run design-review -- --update-baseline
npm run design-review -- --baseline
```

`--update-baseline` writes `design-review.baseline.json` next to the config and exits 0, even when the tree is full of blockers. `--baseline` compares. Pass a path after either flag to use a different file.

A finding already in the baseline is kept. Fixing one does not fail the run. Adding one does. The match is the file, the rule, and the message. The line is not part of the match, so a finding that moves stays quiet. A second copy of the same message is new. `--update-baseline` rewrites the file. It does not append.

This repo does not commit a baseline. `examples/SignupCard.tsx` is wrong on purpose, and `npm run design-review` exits 1. The tests assert the blockers and the warnings. CI runs the tests, so `main` stays green.

## Sample

`examples/SignupCard.tsx` breaks the rules on purpose: raw color, spacing, and type, an unknown component, a clickable div, a missing label, a missing alt, weak contrast, dummy copy, a banned phrase, and an off-list term.

The figure at the top is that card beside a rewrite with tokens, a button, a label, alt text, and human copy. The rewrite passes with 0 blockers and 0 warnings. `examples/SignupCard.tsx` itself stays wrong on purpose.

`examples/SignInButton.tsx` is the same kind of control written with tokens, a known component, a label, alt text, and approved copy. It produces no findings.

## Quick start

Node 22 or newer.

```bash
npm install
npm test
npm run design-review
npm run interaction
```

`npm test` and `npm run typecheck` exit 0. `npm run design-review` exits 1 on this repo because the sample card has blockers. That is the check working.

## CI

`.github/workflows/design-review.yml` runs `npm test` and `npm run typecheck` on pull requests and on `main`.

In a product repo, fail the job on the review:

```yaml
- run: npm ci
- run: npm run design-review -- --baseline
```

Drop `--baseline` when the codebase is already clean and every blocker should fail.

## Interaction module

This module chooses a presentation for one person. The checks above then score whatever gets generated.

`getPreferences(userId)` returns that person's taste, their explore share, and the outcome counts. `getRecommendation({ userId, intent, explicitFormat? })` returns a component, a layout, and a reason: `explicit`, `learned`, or `exploring`. `recordOutcome` stores whether that component worked for that intent. Counts are kept per person, per intent, and per component. The store is in memory.

Explicit requests win. If someone asks for a table, the component is a table. Taste only changes the layout inside that format, such as a color-coded table or a plain one.

Infer from intent when nothing is explicit. A request to compare looks at what has worked for `compare`. If a comparison table has more successes than failures, the next recommendation uses it. If that table has failed more often than it has worked, the next recommendation uses another presentation, such as a bar list.

Keep exploring. `exploreRate` is the share of generations that try a different presentation, so an early success does not get locked in. The default share is 0.2. `setPreferences` changes the share and the table taste. The module keeps learning from new outcomes.

```bash
npm run interaction
```

## Interaction SDK

`packages/interaction-sdk` is a second module, and the one a product installs. It is an npm package (`interaction-sdk`) with a build and public exports. This repo does not publish it.

It records how a person uses generated UI on a site and in chat. Implicit signals are visibility, dwell, clicks, edits, undos, and dismissals. Explicit signals are thumbs up, thumbs down, and a short note. `getPreferences(userId)` turns those into a profile: components and layouts ranked by score, a preferred density, and whether the person engages more on the site or in chat.

A generator reads that profile to bias the next choice. The bias stays inside the fixed toolkit and the predictable-layout rule from `generative-ui.mdc`. You pass `approvedComponents` and `approvedLayouts`. Scores are kept only for those ids. A component the toolkit does not list, even one a person clicked, is left out of the profile. The SDK does not invent a new component or a new layout. It reorders approved ones.

The in-repo module above is a separate demo of the choice rules. This package is the memory a generator reads. An explicit format request still wins. The profile only fills in taste when the person did not ask.

Storage is a small interface: `append`, `list`, `deleteUser`, and `purgeOlderThan`. The default is in-memory. `createLocalStorageAdapter` is the browser default. A server store implements `ServerStorageAdapter` with the same four methods.

Privacy is on by default. `setConsent(userId, true)` is required before anything is stored. Events carry an opaque `userId`, not a name, email, or phone number, and feedback that contains either is rejected. `retentionDays` drops old events (the default is 30). `deleteUserData(userId)` erases that person, including consent.

The event shape is `schema/interaction-event.schema.json`, with the same fields in the TypeScript types. `examples/TrackedRegion.tsx` is a site wrapper for visibility, dwell, and clicks. `examples/ChatMessage.tsx` records edits, undos, dismissals, thumbs, and a short note on a chat message.

```bash
npm test
npm run build -w interaction-sdk
```

## Related

- [designer-agent-rules](https://github.com/abamevans/designer-agent-rules): how to brief an agent before it builds.
- [should-we-build-this](https://github.com/abamevans/should-we-build-this): the gate before a prototype.
- [definition-of-done](https://github.com/abamevans/definition-of-done): the bar you sign when you ship.

## Folder overview

```
design-review.config.yml                 tokens, rules, severities, prefixes
src/                                     runner, baseline, report
checks/design-system/                    tokens, Tailwind values, known components
checks/accessibility/                    labels, alt, clickable divs, contrast
checks/copy/                             lorem, placeholders, banned phrases, terminology
test/                                    unit tests, including the sample card
interaction/                             presentation choice: explicit, learned, exploring
packages/interaction-sdk/                installable tracker and getPreferences profile
examples/                                sample components, tokens, content guidelines
.github/workflows/design-review.yml      test workflow
```

## License

MIT. Copyright (c) 2026 Adam Evans.

Personal site: [adamevans.us](https://adamevans.us)
