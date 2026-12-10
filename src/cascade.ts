import { opaqueColor } from "./color.ts";
import { lineOf, parseMarkup, type Declaration, type MarkupElement } from "./source.ts";
import type { TokenSet } from "./tokens.ts";
import type { SourceFile } from "./types.ts";

export interface ContrastHit {
  file: string;
  line: number;
  foreground: string;
  background: string;
  foregroundHex: string;
  backgroundHex: string;
}

interface RawDecl {
  property: string;
  value: string;
  important: boolean;
  line: number;
  file: string;
  order: number;
}

interface Winner {
  decl: RawDecl;
  spec: [number, number, number, number];
}

type Part =
  | { kind: "universal" }
  | { kind: "type"; name: string }
  | { kind: "class"; name: string }
  | { kind: "id"; name: string }
  | { kind: "root" };

interface Compound {
  parts: Part[];
}

interface Selector {
  compounds: Compound[];
  combinators: Array<"descendant" | "child">;
  spec: [number, number, number];
}

interface StyleRule {
  selectors: Selector[];
  declarations: RawDecl[];
}

interface StyleNode {
  name: string;
  parent: number | null;
  classes: string[];
  id: string | null;
  inline: Declaration[];
  hasDirectText: boolean;
  hasExpressionText: boolean;
  textControl: boolean;
  hidden: boolean;
  synthetic: boolean;
}

interface Paint {
  raw: string;
  hex: string;
  line: number;
  file: string;
}

interface ComputedStyle {
  color: Paint | null;
  colorKnown: boolean;
  background: Paint | null;
  backgroundKnown: boolean;
  vars: Map<string, string>;
}

interface Matched {
  color: Winner | null;
  background: Winner | null;
  vars: Map<string, Winner>;
}

/**
 * Contrast pairs for one markup file.
 * Inline styles, `<style>` blocks, and local stylesheets linked from that file.
 * A rule is skipped when applying it would be a guess: media, layers, pseudo-classes.
 */
export function contrastHits(markup: SourceFile, files: SourceFile[], tokens: TokenSet): ContrastHit[] {
  const document = parseMarkup(markup.text, markup.path.endsWith(".html"));
  const byPath = indexFiles(files);
  const rules: StyleRule[] = [];
  const order = { n: 0 };
  const seen = new Set<string>();
  for (const style of document.styles) {
    if (style.kind === "inline" && style.css !== null) {
      parseStylesheet(style.css, markup.path, style.index, markup.text, order, rules, (href) => {
        const next = resolveRelative(markup.path, href);
        if (next) pullStylesheet(next, byPath, seen, order, rules, 0);
      });
      continue;
    }
    if (style.kind === "href" && style.href) {
      const next = resolveRelative(markup.path, style.href);
      if (next) pullStylesheet(next, byPath, seen, order, rules, 0);
    }
  }

  const nodes = withDocumentRoots(document.elements);
  const children = childLists(nodes);
  const computed: ComputedStyle[] = [];
  const specifies: boolean[] = [];
  for (const index of treeOrder(nodes, children)) {
    const node = nodes[index];
    if (!node) continue;
    const parent = node.parent === null ? null : (computed[node.parent] ?? null);
    const matched = matchNode(node, index, nodes, rules, markup.path);
    const applied = applyComputed(parent, matched, tokens);
    computed[index] = applied.style;
    specifies[index] = applied.specifiesColor;
  }

  const hits: ContrastHit[] = [];
  const seenHits = new Set<string>();
  for (let index = 0; index < nodes.length; index += 1) {
    if (!specifies[index]) continue;
    if (insideHidden(index, nodes)) continue;
    if (!paintsText(index, nodes, specifies, children)) continue;
    const style = computed[index];
    if (!style?.color || !style.background) continue;
    const key = `${style.color.file}\0${style.color.line}\0${style.color.raw}\0${style.background.raw}`;
    if (seenHits.has(key)) continue;
    seenHits.add(key);
    hits.push({
      file: style.color.file,
      line: style.color.line,
      foreground: style.color.raw,
      background: style.background.raw,
      foregroundHex: style.color.hex,
      backgroundHex: style.background.hex,
    });
  }
  return hits;
}

function pullStylesheet(
  filePath: string,
  files: Map<string, SourceFile>,
  seen: Set<string>,
  order: { n: number },
  rules: StyleRule[],
  depth: number,
): void {
  if (depth > 8) return;
  const key = normalizePath(filePath);
  if (seen.has(key)) return;
  const file = files.get(key);
  if (!file) return;
  seen.add(key);
  parseStylesheet(file.text, file.path, 0, file.text, order, rules, (href) => {
    const next = resolveRelative(file.path, href);
    if (next) pullStylesheet(next, files, seen, order, rules, depth + 1);
  });
}

function indexFiles(files: SourceFile[]): Map<string, SourceFile> {
  const map = new Map<string, SourceFile>();
  for (const file of files) map.set(normalizePath(file.path), file);
  return map;
}

function resolveRelative(fromFile: string, href: string): string | null {
  const clean = href.trim().split(/[?#]/)[0] ?? "";
  if (clean.length === 0 || clean.startsWith("/")) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(clean)) return null;
  const parts = fromFile.split(/[\\/]+/).slice(0, -1).filter((part) => part.length > 0);
  for (const part of clean.split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

function normalizePath(filePath: string): string {
  const parts: string[] = [];
  for (const part of filePath.split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

function withDocumentRoots(elements: MarkupElement[]): StyleNode[] {
  const nodes: StyleNode[] = elements.map((element) => ({
    name: element.name,
    parent: element.parent,
    classes: element.classes,
    id: element.id,
    inline: element.inline,
    hasDirectText: element.hasDirectText,
    hasExpressionText: element.hasExpressionText,
    textControl: element.textControl,
    hidden: element.hidden,
    synthetic: false,
  }));

  if (!nodes.some((node) => node.name.toLowerCase() === "html")) {
    nodes.unshift(syntheticNode("html", null));
    for (const node of nodes) {
      if (node.synthetic) continue;
      node.parent = node.parent === null ? 0 : node.parent + 1;
    }
  }

  const htmlIndex = nodes.findIndex((node) => node.name.toLowerCase() === "html");
  const bodyIndex = nodes.findIndex((node) => node.name.toLowerCase() === "body");
  if (bodyIndex === -1 && htmlIndex >= 0) {
    const created = nodes.length;
    nodes.push(syntheticNode("body", htmlIndex));
    for (const node of nodes) {
      if (node.synthetic) continue;
      if (node.parent === htmlIndex && node.name.toLowerCase() !== "head") node.parent = created;
    }
  } else if (bodyIndex >= 0 && nodes[bodyIndex]?.parent === null && bodyIndex !== htmlIndex) {
    const body = nodes[bodyIndex];
    if (body) body.parent = htmlIndex;
  }
  return nodes;
}

function syntheticNode(name: string, parent: number | null): StyleNode {
  return {
    name,
    parent,
    classes: [],
    id: null,
    inline: [],
    hasDirectText: false,
    hasExpressionText: false,
    textControl: false,
    hidden: false,
    synthetic: true,
  };
}

function childLists(nodes: StyleNode[]): number[][] {
  const lists = nodes.map(() => [] as number[]);
  for (let index = 0; index < nodes.length; index += 1) {
    const parent = nodes[index]?.parent;
    if (parent === null || parent === undefined || parent === index) continue;
    lists[parent]?.push(index);
  }
  return lists;
}

function treeOrder(nodes: StyleNode[], children: number[][]): number[] {
  const ordered: number[] = [];
  const seen = new Set<number>();
  const visit = (index: number) => {
    if (seen.has(index)) return;
    seen.add(index);
    ordered.push(index);
    for (const child of children[index] ?? []) visit(child);
  };
  for (let index = 0; index < nodes.length; index += 1) {
    if (nodes[index]?.parent === null) visit(index);
  }
  for (let index = 0; index < nodes.length; index += 1) visit(index);
  return ordered;
}

function matchNode(
  node: StyleNode,
  index: number,
  nodes: StyleNode[],
  rules: StyleRule[],
  markupFile: string,
): Matched {
  const matched: Matched = { color: null, background: null, vars: new Map() };
  for (const rule of rules) {
    let spec: [number, number, number] | null = null;
    for (const selector of rule.selectors) {
      if (!selectorMatches(selector, index, nodes)) continue;
      if (!spec || compareSpec(selector.spec, spec) > 0) spec = selector.spec;
    }
    if (!spec) continue;
    for (const decl of rule.declarations) {
      consider(matched, decl, [0, spec[0], spec[1], spec[2]]);
    }
  }
  let inlineOrder = 1_000_000_000;
  for (const declaration of node.inline) {
    const split = splitImportant(declaration.value);
    consider(
      matched,
      {
        property: canonical(declaration.property),
        value: split.value,
        important: split.important,
        line: declaration.line,
        file: markupFile,
        order: inlineOrder,
      },
      [1, 0, 0, 0],
    );
    inlineOrder += 1;
  }
  return matched;
}

function consider(matched: Matched, decl: RawDecl, spec: [number, number, number, number]): void {
  const next: Winner = { decl, spec };
  if (decl.property.startsWith("--")) {
    const current = matched.vars.get(decl.property) ?? null;
    if (!current || preferred(next, current)) matched.vars.set(decl.property, next);
    return;
  }
  if (decl.property === "color") {
    if (!matched.color || preferred(next, matched.color)) matched.color = next;
    return;
  }
  if (decl.property === "background" || decl.property === "backgroundcolor") {
    if (!matched.background || preferred(next, matched.background)) matched.background = next;
  }
}

function preferred(next: Winner, current: Winner): boolean {
  if (next.decl.important !== current.decl.important) return next.decl.important;
  for (let index = 0; index < 4; index += 1) {
    const delta = next.spec[index]! - current.spec[index]!;
    if (delta !== 0) return delta > 0;
  }
  return next.decl.order >= current.decl.order;
}

function compareSpec(left: [number, number, number], right: [number, number, number]): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  }
  return 0;
}

function applyComputed(
  parent: ComputedStyle | null,
  matched: Matched,
  tokens: TokenSet,
): { style: ComputedStyle; specifiesColor: boolean } {
  const base: ComputedStyle = parent ?? {
    color: null,
    colorKnown: true,
    background: null,
    backgroundKnown: true,
    vars: new Map(),
  };
  const vars = new Map(base.vars);
  for (const [name, winner] of matched.vars) vars.set(name, winner.decl.value);

  let color = base.colorKnown ? base.color : null;
  let colorKnown = base.colorKnown;
  let specifiesColor = false;
  if (matched.color) {
    const resolved = interpret(matched.color.decl.value, vars, tokens, "color");
    if (resolved.kind === "color") {
      color = {
        raw: matched.color.decl.value,
        hex: resolved.hex,
        line: matched.color.decl.line,
        file: matched.color.decl.file,
      };
      colorKnown = true;
      specifiesColor = true;
    } else if (resolved.kind === "unknown") {
      color = null;
      colorKnown = false;
      specifiesColor = true;
    }
  }

  let background = base.backgroundKnown ? base.background : null;
  let backgroundKnown = base.backgroundKnown;
  if (matched.background) {
    const resolved = interpret(matched.background.decl.value, vars, tokens, "background");
    if (resolved.kind === "color") {
      background = {
        raw: matched.background.decl.value,
        hex: resolved.hex,
        line: matched.background.decl.line,
        file: matched.background.decl.file,
      };
      backgroundKnown = true;
    } else if (resolved.kind === "unknown") {
      background = null;
      backgroundKnown = false;
    }
  }

  return {
    style: { color, colorKnown, background, backgroundKnown, vars },
    specifiesColor,
  };
}

function interpret(
  value: string,
  vars: Map<string, string>,
  tokens: TokenSet,
  kind: "color" | "background",
): { kind: "color"; hex: string } | { kind: "inherit" } | { kind: "unknown" } {
  const trimmed = value.trim();
  if (/^(inherit|unset)$/i.test(trimmed)) return { kind: "inherit" };
  if (kind === "color" && /^currentcolor$/i.test(trimmed)) return { kind: "inherit" };
  if (kind === "background" && /^(transparent|none)$/i.test(trimmed)) return { kind: "inherit" };
  if (/^(initial|revert|revert-layer|currentcolor|transparent)$/i.test(trimmed)) return { kind: "unknown" };
  const hex = resolveWhole(trimmed, vars, tokens, new Set());
  if (!hex) return { kind: "unknown" };
  return { kind: "color", hex };
}

function resolveWhole(
  value: string,
  vars: Map<string, string>,
  tokens: TokenSet,
  seen: Set<string>,
): string | null {
  const direct = opaqueColor(value);
  if (direct) return direct;
  const variable = wholeVar(value.trim());
  if (!variable || seen.has(variable.name)) return null;
  const next = new Set(seen);
  next.add(variable.name);
  if (vars.has(variable.name)) return resolveWhole(vars.get(variable.name) ?? "", vars, tokens, next);
  const token = tokens.colorsByName.get(variable.name);
  if (token) return token;
  if (variable.fallback !== null) return resolveWhole(variable.fallback, vars, tokens, next);
  return null;
}

function wholeVar(value: string): { name: string; fallback: string | null } | null {
  if (!value.startsWith("var(") || !value.endsWith(")")) return null;
  const inner = value.slice(4, -1).trim();
  let depth = 0;
  for (let index = 0; index < inner.length; index += 1) {
    const character = inner[index];
    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (character === "," && depth === 0) {
      const name = inner.slice(0, index).trim();
      if (!/^--[A-Za-z0-9-]+$/.test(name)) return null;
      return { name, fallback: inner.slice(index + 1).trim() };
    }
  }
  if (!/^--[A-Za-z0-9-]+$/.test(inner)) return null;
  return { name: inner, fallback: null };
}

function insideHidden(index: number, nodes: StyleNode[]): boolean {
  let current: number | null = index;
  const seen = new Set<number>();
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    const node: StyleNode | undefined = nodes[current];
    if (!node) return false;
    if (node.hidden) return true;
    const name = node.name.toLowerCase();
    if (name === "head" || name === "template") return true;
    current = node.parent;
  }
  return false;
}

function paintsText(
  index: number,
  nodes: StyleNode[],
  specifies: boolean[],
  children: number[][],
): boolean {
  const node = nodes[index];
  if (!node || node.hidden || node.name.toLowerCase() === "template") return false;
  if (node.hasDirectText || node.hasExpressionText || node.textControl) return true;
  for (const child of children[index] ?? []) {
    if (specifies[child]) continue;
    if (paintsText(child, nodes, specifies, children)) return true;
  }
  return false;
}

function selectorMatches(selector: Selector, index: number, nodes: StyleNode[]): boolean {
  let current: number | null = index;
  const last = selector.compounds.length - 1;
  const subject = current === null ? undefined : nodes[current];
  const subjectCompound = selector.compounds[last];
  if (!subject || !subjectCompound || !compoundMatches(subjectCompound, subject)) return false;
  for (let cursor = last - 1; cursor >= 0; cursor -= 1) {
    if (current === null) return false;
    const combinator = selector.combinators[cursor];
    const compound = selector.compounds[cursor];
    if (!compound) return false;
    if (combinator === "child") {
      current = nodes[current]?.parent ?? null;
      if (current === null || !compoundMatches(compound, nodes[current]!)) return false;
      continue;
    }
    let parent: number | null = nodes[current]?.parent ?? null;
    let found = false;
    while (parent !== null) {
      const ancestor = nodes[parent];
      if (ancestor && compoundMatches(compound, ancestor)) {
        current = parent;
        found = true;
        break;
      }
      parent = ancestor?.parent ?? null;
    }
    if (!found) return false;
  }
  return true;
}

function compoundMatches(compound: Compound, node: StyleNode): boolean {
  if (compound.parts.length === 0) return false;
  for (const part of compound.parts) {
    if (part.kind === "universal") continue;
    if (part.kind === "type" && node.name.toLowerCase() !== part.name) return false;
    if (part.kind === "class" && !node.classes.includes(part.name)) return false;
    if (part.kind === "id" && node.id !== part.name) return false;
    if (part.kind === "root" && node.name.toLowerCase() !== "html") return false;
  }
  return true;
}

function parseStylesheet(
  css: string,
  file: string,
  offset: number,
  lineSource: string,
  order: { n: number },
  rules: StyleRule[],
  onImport: (href: string) => void,
): void {
  const masked = maskBlockComments(css);
  let index = 0;
  while (index < masked.length) {
    index = skipWs(masked, index);
    if (index >= masked.length) break;
    if (masked[index] === "@") {
      const at = consumeAt(masked, index);
      if (at.importHref) onImport(at.importHref);
      index = Math.max(at.end, index + 1);
      continue;
    }
    if (masked[index] === "}") {
      index += 1;
      continue;
    }
    const found = findRule(masked, index);
    if (!found) break;
    const prelude = masked.slice(index, found.open);
    const body = masked.slice(found.open + 1, found.close);
    index = found.close + 1;
    if (prelude.includes("{") || body.includes("{")) continue;
    const selectors = parseSelectorList(prelude);
    if (selectors.length === 0) continue;
    const declarations = parseDeclarations(body, file, offset + found.open + 1, lineSource, order);
    if (!declarations || declarations.length === 0) continue;
    rules.push({ selectors, declarations });
  }
}

function parseDeclarations(
  body: string,
  file: string,
  bodyOffset: number,
  lineSource: string,
  order: { n: number },
): RawDecl[] | null {
  const declarations: RawDecl[] = [];
  let index = 0;
  while (index < body.length) {
    while (index < body.length && /[\s;]/.test(body[index] ?? "")) index += 1;
    if (index >= body.length) break;
    const character = body[index];
    if (character === "{" || character === "@" || character === "}") return null;
    const property = readProperty(body, index);
    if (!property) return null;
    index = property.end;
    while (index < body.length && /\s/.test(body[index] ?? "")) index += 1;
    if (body[index] !== ":") return null;
    index += 1;
    while (index < body.length && /\s/.test(body[index] ?? "")) index += 1;
    const valueStart = index;
    let depth = 0;
    let quote: string | null = null;
    while (index < body.length) {
      const current = body[index] ?? "";
      if (quote) {
        if (current === "\\") {
          index += 2;
          continue;
        }
        if (current === quote) quote = null;
        index += 1;
        continue;
      }
      if (current === "'" || current === '"') {
        quote = current;
        index += 1;
        continue;
      }
      if (current === "(") depth += 1;
      else if (current === ")") depth = Math.max(0, depth - 1);
      else if (current === "{") return null;
      else if ((current === ";" || current === "}") && depth === 0) break;
      index += 1;
    }
    const split = splitImportant(body.slice(valueStart, index));
    const name = canonical(property.text);
    if (
      name === "color" ||
      name === "background" ||
      name === "backgroundcolor" ||
      name.startsWith("--")
    ) {
      declarations.push({
        property: name,
        value: split.value,
        important: split.important,
        line: lineOf(lineSource, bodyOffset + valueStart),
        file,
        order: order.n,
      });
      order.n += 1;
    }
    if (body[index] === ";") index += 1;
  }
  return declarations;
}

function parseSelectorList(prelude: string): Selector[] {
  const selectors: Selector[] = [];
  for (const part of splitTop(prelude, ",")) {
    const selector = parseSelector(part.trim());
    if (selector) selectors.push(selector);
  }
  return selectors;
}

function parseSelector(input: string): Selector | null {
  const compounds: Compound[] = [];
  const combinators: Array<"descendant" | "child"> = [];
  let index = 0;
  let pending: "descendant" | "child" | null = null;
  while (index < input.length) {
    const character = input[index] ?? "";
    if (/\s/.test(character)) {
      if (compounds.length > 0 && pending === null) pending = "descendant";
      index += 1;
      continue;
    }
    if (character === ">") {
      if (compounds.length === 0) return null;
      pending = "child";
      index += 1;
      continue;
    }
    if (character === "+" || character === "~" || character === "|" || character === "[" || character === "(") {
      return null;
    }
    if (compounds.length > 0) {
      if (pending === null) return null;
      combinators.push(pending);
      pending = null;
    }
    const compound = parseCompound(input, index);
    if (!compound) return null;
    compounds.push(compound.compound);
    index = compound.end;
  }
  if (pending !== null || compounds.length === 0) return null;
  if (combinators.length !== compounds.length - 1) return null;
  return { compounds, combinators, spec: specificity(compounds) };
}

function parseCompound(input: string, start: number): { compound: Compound; end: number } | null {
  let index = start;
  const parts: Part[] = [];
  while (index < input.length) {
    const character = input[index] ?? "";
    if (/\s/.test(character) || character === ">" || character === "+" || character === "~" || character === ",") {
      break;
    }
    if (character === "*") {
      if (parts.length > 0) return null;
      parts.push({ kind: "universal" });
      index += 1;
      continue;
    }
    if (character === "#") {
      const ident = readIdent(input, index + 1);
      if (!ident) return null;
      parts.push({ kind: "id", name: ident.text });
      index = ident.end;
      continue;
    }
    if (character === ".") {
      const ident = readIdent(input, index + 1);
      if (!ident) return null;
      parts.push({ kind: "class", name: ident.text });
      index = ident.end;
      continue;
    }
    if (character === ":") {
      if (input.startsWith(":root", index) && !/[A-Za-z0-9_-]/.test(input[index + 5] ?? "")) {
        parts.push({ kind: "root" });
        index += 5;
        continue;
      }
      return null;
    }
    if (character === "[" || character === "\\") return null;
    if (/[A-Za-z_-]/.test(character)) {
      const ident = readIdent(input, index);
      if (!ident) return null;
      parts.push({ kind: "type", name: ident.text.toLowerCase() });
      index = ident.end;
      continue;
    }
    return null;
  }
  if (parts.length === 0) return null;
  return { compound: { parts }, end: index };
}

function specificity(compounds: Compound[]): [number, number, number] {
  let ids = 0;
  let classes = 0;
  let types = 0;
  for (const compound of compounds) {
    for (const part of compound.parts) {
      if (part.kind === "id") ids += 1;
      else if (part.kind === "class" || part.kind === "root") classes += 1;
      else if (part.kind === "type") types += 1;
    }
  }
  return [ids, classes, types];
}

function readIdent(source: string, start: number): { text: string; end: number } | null {
  if (source[start] === "\\") return null;
  let index = start;
  if (source[index] === "-") index += 1;
  if (source[index] === "-") index += 1;
  const body = index;
  while (index < source.length && /[A-Za-z0-9_-]/.test(source[index] ?? "")) index += 1;
  if (index === body) return null;
  return { text: source.slice(start, index), end: index };
}

function readProperty(body: string, start: number): { text: string; end: number } | null {
  let index = start;
  if (body.startsWith("--", index)) {
    index += 2;
    const nameStart = index;
    while (index < body.length && /[A-Za-z0-9-]/.test(body[index] ?? "")) index += 1;
    if (index === nameStart) return null;
    return { text: body.slice(start, index), end: index };
  }
  if (!/[A-Za-z_-]/.test(body[index] ?? "")) return null;
  while (index < body.length && /[A-Za-z0-9-]/.test(body[index] ?? "")) index += 1;
  if (index === start) return null;
  return { text: body.slice(start, index), end: index };
}

function findRule(css: string, start: number): { open: number; close: number } | null {
  let index = start;
  let quote: string | null = null;
  let depth = 0;
  let open = -1;
  while (index < css.length) {
    const character = css[index] ?? "";
    if (quote) {
      if (character === "\\") {
        index += 2;
        continue;
      }
      if (character === quote) quote = null;
      index += 1;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      index += 1;
      continue;
    }
    if (character === "{") {
      if (depth === 0) open = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0 && open >= 0) return { open, close: index };
      if (depth < 0) return null;
    }
    index += 1;
  }
  return null;
}

function consumeAt(css: string, start: number): { end: number; importHref: string | null } {
  let index = start;
  let quote: string | null = null;
  let depth = 0;
  while (index < css.length) {
    const character = css[index] ?? "";
    if (quote) {
      if (character === "\\") {
        index += 2;
        continue;
      }
      if (character === quote) quote = null;
      index += 1;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      index += 1;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && character === ";") {
      return { end: index + 1, importHref: plainImport(css.slice(start, index).trim()) };
    } else if (depth === 0 && character === "{") {
      return { end: skipBraces(css, index), importHref: null };
    }
    index += 1;
  }
  return { end: css.length, importHref: null };
}

function plainImport(header: string): string | null {
  const match = header.match(
    /^@import\s+(?:url\(\s*(['"]?)([^"')\s]+)\1\s*\)|(['"])([^"']+)\3)\s*$/i,
  );
  if (!match) return null;
  const href = (match[2] ?? match[4] ?? "").trim().split(/[?#]/)[0] ?? "";
  if (href.length === 0 || href.startsWith("/") || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
    return null;
  }
  return href;
}

function skipBraces(css: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  let index = open;
  while (index < css.length) {
    const character = css[index] ?? "";
    if (quote) {
      if (character === "\\") {
        index += 2;
        continue;
      }
      if (character === quote) quote = null;
      index += 1;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      index += 1;
      continue;
    }
    if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
    index += 1;
  }
  return css.length;
}

function splitTop(source: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: string | null = null;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === "\\") {
        index += 1;
        continue;
      }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") depth = Math.max(0, depth - 1);
    else if (character === separator && depth === 0) {
      parts.push(source.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(source.slice(start));
  return parts;
}

function splitImportant(value: string): { value: string; important: boolean } {
  const match = value.match(/^(.*)\s*!important\s*$/i);
  if (!match) return { value: value.trim(), important: false };
  return { value: (match[1] ?? "").trim(), important: true };
}

function canonical(property: string): string {
  if (property.startsWith("--")) return property;
  return property.toLowerCase().replace(/-/g, "");
}

function skipWs(source: string, index: number): number {
  let cursor = index;
  while (cursor < source.length && /\s/.test(source[cursor] ?? "")) cursor += 1;
  return cursor;
}

function maskBlockComments(css: string): string {
  let out = "";
  let index = 0;
  let quote: string | null = null;
  while (index < css.length) {
    const character = css[index] ?? "";
    if (quote) {
      out += character;
      if (character === "\\") {
        out += css[index + 1] ?? "";
        index += 2;
        continue;
      }
      if (character === quote) quote = null;
      index += 1;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      out += character;
      index += 1;
      continue;
    }
    if (character === "/" && css[index + 1] === "*") {
      const end = css.indexOf("*/", index + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += css.slice(index, stop).replace(/[^\n]/g, " ");
      index = stop;
      continue;
    }
    out += character;
    index += 1;
  }
  return out;
}
