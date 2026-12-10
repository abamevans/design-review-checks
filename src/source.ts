export interface Tag {
  name: string;
  line: number;
  attributes: string;
  attributeIndex: number;
  selfClosing: boolean;
  ancestors: string[];
}

export interface Snippet {
  text: string;
  start: number;
}

export interface Declaration {
  property: string;
  value: string;
  line: number;
}

export interface Attribute {
  name: string;
  /** Raw value, including quotes or braces. Null when the attribute is boolean. */
  value: string | null;
  valueOffset: number;
}

interface Range {
  start: number;
  end: number;
}

export function lineOf(source: string, index: number): number {
  let line = 1;
  const end = Math.min(Math.max(index, 0), source.length);
  for (let i = 0; i < end; i++) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function jsxTags(source: string): Tag[] {
  const tags: Tag[] = [];
  const stack: string[] = [];
  let i = 0;
  while (i < source.length) {
    const skipped = skipNoise(source, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (source[i] === "<" && isJsxStart(source, i)) {
      const parsed = parseTag(source, i, stack);
      if (parsed.tag) tags.push(parsed.tag);
      if (parsed.pop !== undefined) popStack(stack, parsed.pop);
      if (parsed.push !== undefined) stack.push(parsed.push);
      i = parsed.end > i ? parsed.end : i + 1;
      continue;
    }
    i += 1;
  }
  return tags;
}

export function stringLiterals(source: string): Snippet[] {
  return collectSnippets(source).strings;
}

export function jsxText(source: string): Snippet[] {
  const hidden = collectSnippets(source).hidden;
  const snippets: Snippet[] = [];
  for (const match of source.matchAll(/>([^<]+)</g)) {
    const index = match.index ?? 0;
    if (inside(hidden, index)) continue;
    const raw = match[1] ?? "";
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text.length === 0 || !/[A-Za-z]/.test(text) || /[{};=]/.test(text)) continue;
    snippets.push({ text, start: index + 1 + lead });
  }
  return snippets;
}

export function styleDeclarations(source: string): Declaration[] {
  return jsxTags(source).flatMap((tag) => tagStyleDeclarations(source, tag));
}

export function tagStyleDeclarations(source: string, tag: Tag): Declaration[] {
  const style = readAttributes(tag.attributes).find((attr) => attr.name.toLowerCase() === "style");
  if (!style?.value) return [];
  return declarationsFromStyleValue(source, style.value, tag.attributeIndex + style.valueOffset);
}

export function cssDeclarations(source: string): Declaration[] {
  return cssDeclarationsAt(source, 0, source);
}

/** Declarations in a CSS slice. `offset` is where `css` begins in `lineSource`. */
export function cssDeclarationsAt(css: string, offset: number, lineSource: string): Declaration[] {
  return parseCssDeclarations(maskCssComments(css), offset, lineSource).filter(
    (declaration) => !declaration.property.startsWith("--"),
  );
}

export function readAttributes(attributes: string): Attribute[] {
  const attrs: Attribute[] = [];
  let i = 0;
  while (i < attributes.length) {
    while (i < attributes.length && /\s/.test(attributes[i] ?? "")) i += 1;
    if (i >= attributes.length) break;
    if (attributes[i] === "{") {
      i = skipBalanced(attributes, i);
      continue;
    }
    if (attributes[i] === "/" && attributes[i + 1] === "*") {
      i = skipBlockComment(attributes, i);
      continue;
    }
    const nameStart = i;
    while (i < attributes.length && /[A-Za-z0-9_:-]/.test(attributes[i] ?? "")) i += 1;
    const name = attributes.slice(nameStart, i);
    if (name.length === 0) {
      i += 1;
      continue;
    }
    while (i < attributes.length && /\s/.test(attributes[i] ?? "")) i += 1;
    if (attributes[i] !== "=") {
      attrs.push({ name, value: null, valueOffset: -1 });
      continue;
    }
    i += 1;
    while (i < attributes.length && /\s/.test(attributes[i] ?? "")) i += 1;
    const valueOffset = i;
    const value = readAttributeValue(attributes, i);
    attrs.push({ name, value: value.raw, valueOffset });
    i = value.end;
  }
  return attrs;
}

export function staticString(raw: string | null): string | null {
  if (raw === null) return null;
  if (
    (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
    (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
  ) {
    return raw.slice(1, -1);
  }
  const expression = raw.match(/^\{\s*(["'])([\s\S]*)\1\s*\}$/);
  if (expression) return expression[2] ?? "";
  return null;
}

function collectSnippets(source: string): { strings: Snippet[]; hidden: Range[] } {
  const strings: Snippet[] = [];
  const hidden: Range[] = [];
  let i = 0;
  while (i < source.length) {
    const skipped = skipNoise(source, i);
    if (skipped > i) {
      hidden.push({ start: i, end: skipped });
      i = skipped;
      continue;
    }
    const current = source[i];
    if (current === "'" || current === '"') {
      const quoted = readQuoted(source, i);
      strings.push({ text: quoted.inner, start: i + 1 });
      hidden.push({ start: i, end: quoted.end });
      i = quoted.end > i ? quoted.end : i + 1;
      continue;
    }
    if (current === "`") {
      const template = readTemplate(source, i);
      if (template.inner !== null) strings.push({ text: template.inner, start: i + 1 });
      hidden.push({ start: i, end: template.end });
      i = template.end > i ? template.end : i + 1;
      continue;
    }
    i += 1;
  }
  return { strings, hidden };
}

function declarationsFromStyleValue(source: string, raw: string, absolute: number): Declaration[] {
  if (raw.startsWith("'") || raw.startsWith('"')) {
    return parseCssDeclarations(raw.slice(1, -1), absolute + 1, source);
  }
  if (!raw.startsWith("{")) return [];

  const expression = unwrapBraces(raw);
  const expressionStart = absolute + expression.offset;
  const lead = expression.inner.length - expression.inner.trimStart().length;
  const body = expression.inner.trimStart();
  if (!body.startsWith("{")) return [];

  const object = unwrapBraces(body);
  return parseObjectBody(object.inner, expressionStart + lead + object.offset, source);
}

function parseObjectBody(body: string, absolute: number, source: string): Declaration[] {
  const declarations: Declaration[] = [];
  let i = 0;
  while (i < body.length) {
    const before = i;
    while (i < body.length && /[\s,]/.test(body[i] ?? "")) i += 1;
    if (i >= body.length) break;
    if (body.startsWith("...", i)) {
      i += 3;
      i = skipUntilComma(body, i);
      continue;
    }
    if (!/[A-Za-z_]/.test(body[i] ?? "")) {
      i += 1;
      if (i === before) i += 1;
      continue;
    }
    const keyStart = i;
    i += 1;
    while (i < body.length && /[A-Za-z0-9_-]/.test(body[i] ?? "")) i += 1;
    const property = body.slice(keyStart, i);
    while (i < body.length && /\s/.test(body[i] ?? "")) i += 1;
    if (body[i] !== ":") {
      i += 1;
      continue;
    }
    i += 1;
    while (i < body.length && /\s/.test(body[i] ?? "")) i += 1;
    const valueStart = i;
    const read = readJsValue(body, i);
    declarations.push({
      property,
      value: read.text,
      line: lineOf(source, absolute + valueStart),
    });
    i = read.end > i ? read.end : i + 1;
  }
  return declarations;
}

function parseCssDeclarations(body: string, absolute: number, source: string): Declaration[] {
  const declarations: Declaration[] = [];
  for (const match of body.matchAll(/([A-Za-z-]+)\s*:\s*([^;{}]+?)\s*(?:;|(?=\}|$))/g)) {
    const property = match[1];
    const value = match[2];
    if (!property || value === undefined) continue;
    declarations.push({
      property,
      value: unquote(value.trim()),
      line: lineOf(source, absolute + (match.index ?? 0)),
    });
  }
  return declarations;
}

function parseTag(
  source: string,
  start: number,
  stack: string[],
): { tag: Tag | null; end: number; push?: string; pop?: string } {
  let i = start + 1;
  let closing = false;
  if (source[i] === "/") {
    closing = true;
    i += 1;
  }
  const nameStart = i;
  while (i < source.length && /[A-Za-z0-9.]/.test(source[i] ?? "")) i += 1;
  const name = source.slice(nameStart, i);
  const attributeIndex = i;
  let brace = 0;
  let paren = 0;
  let quote: string | null = null;

  while (i < source.length) {
    const current = source[i] ?? "";
    if (quote) {
      if (current === "\\") {
        i += 2;
        continue;
      }
      if (current === quote) quote = null;
      i += 1;
      continue;
    }
    if (current === "'" || current === '"' || current === "`") {
      quote = current;
      i += 1;
      continue;
    }
    if (current === "{") brace += 1;
    else if (current === "}") brace = Math.max(0, brace - 1);
    else if (current === "(") paren += 1;
    else if (current === ")") paren = Math.max(0, paren - 1);
    else if (brace === 0 && paren === 0 && current === "/" && source[i + 1] === ">") {
      return {
        tag: tagAt(source, start, name, attributeIndex, i, true, stack),
        end: i + 2,
      };
    } else if (brace === 0 && paren === 0 && current === ">") {
      if (closing) return { tag: null, end: i + 1, pop: name };
      return {
        tag: tagAt(source, start, name, attributeIndex, i, false, stack),
        end: i + 1,
        push: name,
      };
    }
    i += 1;
  }

  return { tag: null, end: source.length };
}

function tagAt(
  source: string,
  start: number,
  name: string,
  attributeIndex: number,
  attributeEnd: number,
  selfClosing: boolean,
  stack: string[],
): Tag {
  return {
    name,
    line: lineOf(source, start),
    attributes: source.slice(attributeIndex, attributeEnd),
    attributeIndex,
    selfClosing,
    ancestors: [...stack],
  };
}

function isJsxStart(source: string, index: number): boolean {
  const next = source[index + 1];
  if (next === undefined) return false;
  if (next === "/") {
    const after = source[index + 2];
    if (after !== ">" && (after === undefined || !/[A-Za-z]/.test(after))) return false;
  } else if (next !== ">" && !/[A-Za-z]/.test(next)) {
    return false;
  }

  let previous = index - 1;
  while (previous >= 0 && /[ \t]/.test(source[previous] ?? "")) previous -= 1;
  if (previous < 0) return true;
  if (!/[A-Za-z0-9_$]/.test(source[previous] ?? "")) return true;
  // `return <div>` is JSX. `count < 3` and `Array<T>` are not.
  const word = identifierEndingAt(source, previous);
  return word === "return" || word === "throw" || word === "yield" || word === "case";
}

function identifierEndingAt(source: string, end: number): string {
  let start = end;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(source[start] ?? "")) start -= 1;
  return source.slice(start + 1, end + 1);
}

function popStack(stack: string[], name: string): void {
  if (stack[stack.length - 1] === name) {
    stack.pop();
    return;
  }
  const at = stack.lastIndexOf(name);
  if (at >= 0) stack.length = at;
}

function readAttributeValue(source: string, start: number): { raw: string; end: number } {
  const current = source[start];
  if (current === "'" || current === '"') {
    const quoted = readQuoted(source, start);
    return { raw: source.slice(start, quoted.end), end: quoted.end };
  }
  if (current === "{") {
    const end = skipBalanced(source, start);
    return { raw: source.slice(start, end), end };
  }
  let i = start;
  while (i < source.length && /[^\s=>]/.test(source[i] ?? "")) i += 1;
  return { raw: source.slice(start, i), end: i };
}

function readJsValue(body: string, start: number): { text: string; end: number } {
  const current = body[start];
  if (current === "'" || current === '"') {
    const quoted = readQuoted(body, start);
    return { text: quoted.inner, end: quoted.end };
  }
  let i = start;
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let quote: string | null = null;
  while (i < body.length) {
    const character = body[i] ?? "";
    if (quote) {
      if (character === "\\") {
        i += 2;
        continue;
      }
      if (character === quote) quote = null;
      i += 1;
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      i += 1;
      continue;
    }
    if (character === "{") brace += 1;
    else if (character === "}") {
      if (brace === 0 && paren === 0 && bracket === 0) break;
      brace -= 1;
    } else if (character === "(") paren += 1;
    else if (character === ")") paren = Math.max(0, paren - 1);
    else if (character === "[") bracket += 1;
    else if (character === "]") bracket = Math.max(0, bracket - 1);
    else if (character === "," && brace === 0 && paren === 0 && bracket === 0) break;
    i += 1;
  }
  return { text: body.slice(start, i).trim(), end: i };
}

function unwrapBraces(value: string): { inner: string; offset: number } {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < value.length; i += 1) {
    const character = value[i] ?? "";
    if (quote) {
      if (character === "\\") {
        i += 1;
        continue;
      }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      continue;
    }
    if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return { inner: value.slice(1, i), offset: 1 };
    }
  }
  return { inner: value.slice(1), offset: 1 };
}

function readQuoted(source: string, start: number): { inner: string; end: number } {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === quote) return { inner: source.slice(start + 1, i), end: i + 1 };
    if ((quote === "'" || quote === '"') && source[i] === "\n") break;
    i += 1;
  }
  return { inner: source.slice(start + 1, i), end: i };
}

function readTemplate(source: string, start: number): { inner: string | null; end: number } {
  let i = start + 1;
  let simple = true;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === "`") {
      return { inner: simple ? source.slice(start + 1, i) : null, end: i + 1 };
    }
    if (source[i] === "$" && source[i + 1] === "{") {
      simple = false;
      i = skipBalanced(source, i + 1);
      continue;
    }
    i += 1;
  }
  return { inner: null, end: i };
}

function skipNoise(source: string, index: number): number {
  if (source[index] === "/" && source[index + 1] === "/") return skipLineComment(source, index);
  if (source[index] === "/" && source[index + 1] === "*") return skipBlockComment(source, index);
  return index;
}

function skipLineComment(source: string, start: number): number {
  let i = start;
  while (i < source.length && source[i] !== "\n") i += 1;
  return i;
}

function skipBlockComment(source: string, start: number): number {
  const end = source.indexOf("*/", start + 2);
  return end === -1 ? source.length : end + 2;
}

function skipBalanced(source: string, start: number): number {
  const open = source[start];
  const close = open === "{" ? "}" : ")";
  let depth = 1;
  let i = start + 1;
  let quote: string | null = null;
  while (i < source.length && depth > 0) {
    const character = source[i] ?? "";
    if (quote) {
      if (character === "\\") {
        i += 2;
        continue;
      }
      if (character === quote) quote = null;
      i += 1;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      i += 1;
      continue;
    }
    if (character === "`") {
      i = readTemplate(source, i).end;
      continue;
    }
    if (character === open) depth += 1;
    else if (character === close) depth -= 1;
    i += 1;
  }
  return i;
}

function skipUntilComma(body: string, start: number): number {
  let i = start;
  let brace = 0;
  while (i < body.length) {
    const character = body[i];
    if (character === "{") brace += 1;
    else if (character === "}") {
      if (brace === 0) return i;
      brace -= 1;
    } else if (character === "," && brace === 0) return i + 1;
    i += 1;
  }
  return i;
}

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function inside(ranges: Range[], index: number): boolean {
  return ranges.some((range) => index >= range.start && index < range.end);
}

function maskCssComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (comment) => " ".repeat(comment.length));
}

const HTML_VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const TEXT_INPUT = new Set([
  "hidden",
  "checkbox",
  "radio",
  "file",
  "image",
  "button",
  "submit",
  "reset",
  "range",
  "color",
]);

export interface MarkupElement {
  name: string;
  line: number;
  classes: string[];
  id: string | null;
  inline: Declaration[];
  parent: number | null;
  hasDirectText: boolean;
  hasExpressionText: boolean;
  textControl: boolean;
  hidden: boolean;
}

export interface EmbeddedStyle {
  kind: "inline" | "href";
  href: string | null;
  css: string | null;
  /** Index of the CSS text in the markup file. Zero for a linked sheet. */
  index: number;
}

export interface MarkupDocument {
  elements: MarkupElement[];
  styles: EmbeddedStyle[];
}

/** Style blocks and style attributes in an HTML file, with lines in that file. */
export function htmlDeclarations(source: string): Declaration[] {
  const document = parseMarkup(source, true);
  const inline = document.elements.flatMap((element) => element.inline);
  const blocks = document.styles.flatMap((style) => {
    if (style.kind !== "inline" || style.css === null) return [];
    return cssDeclarationsAt(style.css, style.index, source);
  });
  return [...inline, ...blocks];
}

/**
 * Elements, inline styles, `<style>` blocks, and stylesheet links.
 * HTML void tags do not stay open. Comments, scripts, and style bodies are not elements.
 */
export function parseMarkup(source: string, html: boolean): MarkupDocument {
  const elements: MarkupElement[] = [];
  const styles: EmbeddedStyle[] = [];
  const stack: number[] = [];
  const names: string[] = [];
  let i = 0;
  let textStart = 0;

  const noteText = (end: number) => {
    const parent = stack[stack.length - 1];
    if (parent !== undefined) {
      const raw = source.slice(textStart, end);
      const element = elements[parent];
      if (element) {
        if (hasStaticText(raw)) element.hasDirectText = true;
        if (hasExpressionText(raw)) element.hasExpressionText = true;
      }
    }
    textStart = end;
  };

  while (i < source.length) {
    if (html && source.startsWith("<!--", i)) {
      noteText(i);
      const end = source.indexOf("-->", i + 4);
      i = end === -1 ? source.length : end + 3;
      textStart = i;
      continue;
    }
    if (source.startsWith("{/*", i)) {
      noteText(i);
      const end = source.indexOf("*/}", i + 3);
      i = end === -1 ? source.length : end + 3;
      textStart = i;
      continue;
    }
    const skipped = skipNoise(source, i);
    if (skipped > i) {
      noteText(i);
      i = skipped;
      textStart = i;
      continue;
    }
    // `text</p>` is a close tag. isJsxStart rejects it when the previous word is not return.
    const closeAfterText =
      source[i] === "<" &&
      source[i + 1] === "/" &&
      /[A-Za-z]/.test(source[i + 2] ?? "") &&
      (html || stack.length > 0);
    if (source[i] === "<" && (isJsxStart(source, i) || closeAfterText)) {
      noteText(i);
      const parsed = parseTag(source, i, names);
      const end = parsed.end > i ? parsed.end : i + 1;
      if (parsed.pop !== undefined) popMarkup(stack, names, parsed.pop, html);
      if (parsed.tag) {
        const lower = parsed.tag.name.toLowerCase();
        if (parsed.push !== undefined && (lower === "style" || lower === "script")) {
          const close = findClose(source, end, lower);
          if (lower === "style" && styleIsCss(parsed.tag)) {
            styles.push({
              kind: "inline",
              href: null,
              css: source.slice(end, close.contentEnd),
              index: end,
            });
          }
          i = close.end;
          textStart = i;
          continue;
        }
        if (lower === "link") {
          const href = stylesheetHref(parsed.tag);
          if (href) styles.push({ kind: "href", href, css: null, index: i });
        }
        const index = elements.length;
        const voidTag = html && HTML_VOID.has(lower);
        elements.push({
          name: parsed.tag.name,
          line: parsed.tag.line,
          classes: classList(parsed.tag),
          id: optionalText(attributeText(parsed.tag, "id")),
          inline: tagStyleDeclarations(source, parsed.tag),
          parent: stack[stack.length - 1] ?? null,
          hasDirectText: false,
          hasExpressionText: false,
          textControl: isTextControl(parsed.tag),
          hidden: isHiddenElement(parsed.tag),
        });
        if (parsed.push !== undefined && !voidTag && !parsed.tag.selfClosing) {
          stack.push(index);
          names.push(parsed.tag.name);
        }
      }
      i = end;
      textStart = i;
      continue;
    }
    i += 1;
  }
  noteText(source.length);
  return { elements, styles };
}

function styleIsCss(tag: Tag): boolean {
  if (attributeByName(tag, "jsx")) return false;
  if (attributeByName(tag, "disabled")) return false;
  const type = attributeText(tag, "type");
  if (type && type.toLowerCase() !== "text/css") return false;
  return mediaApplies(tag);
}

function stylesheetHref(tag: Tag): string | null {
  if (attributeByName(tag, "disabled")) return null;
  if (!mediaApplies(tag)) return null;
  const rel = (attributeText(tag, "rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!rel.includes("stylesheet") || rel.includes("alternate")) return null;
  const href = attributeText(tag, "href");
  if (!href) return null;
  const clean = href.trim().split(/[?#]/)[0] ?? "";
  if (clean.length === 0 || clean.startsWith("/") || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(clean)) {
    return null;
  }
  return clean;
}

function mediaApplies(tag: Tag): boolean {
  const media = attributeText(tag, "media");
  if (media === null) return true;
  const value = media.trim().toLowerCase();
  return value === "" || value === "all" || value === "screen";
}

function classList(tag: Tag): string[] {
  const raw = attributeText(tag, "class") ?? attributeText(tag, "className");
  if (!raw) return [];
  return raw.split(/\s+/).filter((item) => item.length > 0);
}

function isTextControl(tag: Tag): boolean {
  const name = tag.name.toLowerCase();
  if (name === "textarea" || name === "select" || name === "option" || name === "button") return true;
  if (name !== "input") return false;
  const type = (attributeText(tag, "type") ?? "text").toLowerCase();
  return !TEXT_INPUT.has(type);
}

function isHiddenElement(tag: Tag): boolean {
  if (attributeByName(tag, "hidden")) return true;
  return attributeText(tag, "aria-hidden") === "true";
}

function attributeText(tag: Tag, name: string): string | null {
  const found = attributeByName(tag, name);
  if (!found) return null;
  if (found.value === null) return "";
  const quoted = staticString(found.value);
  if (quoted !== null) return quoted;
  if (/^[^\s"'{}<>=]+$/.test(found.value)) return found.value;
  return null;
}

function attributeByName(tag: Tag, name: string): Attribute | undefined {
  return readAttributes(tag.attributes).find((attr) => attr.name.toLowerCase() === name.toLowerCase());
}

function optionalText(value: string | null): string | null {
  if (value === null || value.length === 0) return null;
  return value;
}

function findClose(
  source: string,
  from: number,
  name: string,
): { contentEnd: number; end: number } {
  const matcher = new RegExp(`</${name}\\s*>`, "ig");
  matcher.lastIndex = from;
  const match = matcher.exec(source);
  if (!match) return { contentEnd: source.length, end: source.length };
  return { contentEnd: match.index, end: match.index + match[0].length };
}

function popMarkup(stack: number[], names: string[], name: string, html: boolean): void {
  const same = (left: string, right: string) =>
    html ? left.toLowerCase() === right.toLowerCase() : left === right;
  if (names.length > 0 && same(names[names.length - 1] ?? "", name)) {
    names.pop();
    stack.pop();
    return;
  }
  for (let index = names.length - 1; index >= 0; index -= 1) {
    if (!same(names[index] ?? "", name)) continue;
    names.length = index;
    stack.length = index;
    return;
  }
}

function hasStaticText(raw: string): boolean {
  let text = "";
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "{") {
      const end = skipBalanced(raw, i);
      i = end > i ? end : i + 1;
      continue;
    }
    text += raw[i] ?? "";
    i += 1;
  }
  return /[^\s]/.test(text);
}

function hasExpressionText(raw: string): boolean {
  let i = 0;
  while (i < raw.length) {
    if (raw[i] !== "{") {
      i += 1;
      continue;
    }
    if (raw.startsWith("{/*", i)) {
      const end = raw.indexOf("*/}", i + 3);
      i = end === -1 ? raw.length : end + 3;
      continue;
    }
    const end = skipBalanced(raw, i);
    const inner = raw.slice(i + 1, Math.max(i + 1, end - 1));
    if (!inner.includes("<") && /[A-Za-z0-9"']/.test(inner)) return true;
    i = end > i ? end : i + 1;
  }
  return false;
}
