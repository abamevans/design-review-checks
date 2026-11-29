# design-review-checks

Design decisions should fail a pull request the same way a broken test does. This repo checks three things on every pull request: the design system, accessibility, and copy.

Inspired by Meaghan Choi's UXCon Vienna 2026 talk, [Design Will Never Be the Same](https://www.youtube.com/watch?v=na1OyJ3E7Kc).

## Philosophy

[Use generative UI smartly](https://github.com/abamevans/designer-agent-rules#philosophy) is the fifth belief in the companion repo [designer-agent-rules](https://github.com/abamevans/designer-agent-rules#philosophy). That belief describes written supervision of generated UI. These checks are that supervision.

The rules in `generative-ui.mdc` map onto the checks. A fixed toolkit is the design-system check: color, spacing, and type come from the tokens file, and components come from the allow list. A score before shipping is the pass itself. Accessibility and copy are part of that score. One blocker fails the pass.

## How it works

`npm run design-review` reads `design-review.config.yml`, loads the tokens file and the content guidelines, and scans the paths under `scan`. Each folder in `checks/` is one area. The config turns rules on and sets each one to `blocker` or `warn`.

The report lists the file, the line, the severity, the rule, and what to change. Exit code `1` means the pass failed. Exit code `0` means there was no blocker. Warnings are printed either way. With `failOn: blocker`, one blocker fails the pass. Set `failOn: warn` if a warning should fail it too.

The checks read source and print findings in the terminal. Accessibility covers the same kinds of mistakes as axe-core and eslint-plugin-jsx-a11y: a control with no label, an image with no alt, a `div` or `span` with `onClick`, and text contrast below the configured ratio. The sample uses 4.5, the WCAG AA ratio for body text. Label, alt, and clickable-element checks read `.tsx`, `.jsx`, and `.html`. Contrast reads an element's own inline style, not a rule in a stylesheet.

A read-only pass on two live sites showed the gap. On the portfolio source (`adamevans.us`, Vite and React), the JSX checks ran: inline colors, spacing, and type failed against that site's own variables, six divs had `onClick`, and the password field had no label. Contrast reported no failure, and copy was clean against the sample guidelines. On `camptourz.com`, which is static HTML and CSS, color, spacing, and type failed inside `style.css` (645 blockers). Copy on the home, explore, and campgrounds pages was clean. Before this pass, label, alt, clickable div, and contrast did not run on HTML at all. Stylesheet contrast still does not run.

Design system:

- Hex, `rgb()`, and `hsl()` that are written out instead of `var(--token)`
- Padding, margin, gap, and inset values that are not spacing tokens
- `font-size` and `fontSize` values that are not font-size tokens
- Uppercase JSX tags that are not on the allow list. Lowercase HTML is allowed.

Copy, from the content guideline list:

- Lorem ipsum and other dummy copy
- Placeholder copy
- Banned phrases
- Terminology on the avoid list

`examples/SignupCard.tsx` breaks these rules on purpose. `examples/SignInButton.tsx` is the same kind of control written with tokens, a known component, a label, alt text, and approved copy. It should produce no findings.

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

## Quick start

Node 22 or newer.

```bash
npm install
npm run design-review
npm run interaction
npm test
```

`npm run design-review` exits `1` on this repo because the sample card has blockers. That is the check working. `npm run interaction` and `npm test` exit `0`. Point `scan.roots` at your own UI, and point `designSystem.tokens` and `copy.guidelines` at your own files, when you use it in another project.

## CI

`.github/workflows/design-review.yml` runs `npm run design-review` on every pull request. The job uses the same exit code as the local command.

This repo's sample fails on purpose, so a pull request that still scans `examples/` will fail the check.

## Folder overview

```
design-review.config.yml                 tokens, rules, severities
src/                                     runner and report
checks/design-system/                    tokens and known components
checks/accessibility/                    labels, alt, clickable divs, contrast
checks/copy/                             lorem, placeholders, banned phrases, terminology
interaction/                             presentation choice: explicit, learned, exploring
packages/interaction-sdk/                installable tracker and getPreferences profile
examples/                                sample components, tokens, content guidelines
.github/workflows/design-review.yml      pull request workflow
```

## License

MIT. Copyright (c) 2026 Adam Evans.
This pull request exists to exercise the design review CI workflow.
