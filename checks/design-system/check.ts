import { colorLiterals, lengthLiterals, type NormalizedColor } from "../../src/color.ts";
import { isFontSizeProperty, isRadiusProperty, isSpacingProperty } from "../../src/properties.ts";
import { cssDeclarations, htmlDeclarations, jsxTags, styleDeclarations } from "../../src/source.ts";
import { findUtilities, matchesTheme } from "../../src/tailwind.ts";
import { fontTokenFor, spacingTokenFor, type TokenSet } from "../../src/tokens.ts";
import { finding, type Config, type Finding, type Rule, type SourceFile } from "../../src/types.ts";

// Flags hard-coded color, spacing, and font-size, and JSX tags outside the allow list.
// HTML contributes <style> blocks and style attributes.
// Border radius shares numbers with the spacing scale and stays out of the spacing check.
export function runDesignSystem(
  files: SourceFile[],
  config: Config,
  tokens: TokenSet,
): Finding[] {
  const rules = config.designSystem.rules;
  const findings: Finding[] = [];
  const color = ruleById(rules, "hardcoded-color");
  const spacing = ruleById(rules, "hardcoded-spacing");
  const fontSize = ruleById(rules, "hardcoded-font-size");
  const unknown = ruleById(rules, "unknown-component");
  const allow = new Set(unknown?.allow ?? []);
  const theme = config.designSystem.theme;

  for (const file of files) {
    if (color || spacing || fontSize) {
      for (const declaration of declarations(file)) {
        if (declaration.property.startsWith("--")) continue;
        if (isRadiusProperty(declaration.property)) continue;
        if (color) {
          for (const literal of colorLiterals(declaration.value)) {
            findings.push(
              finding(
                color.severity,
                "design-system",
                color.id,
                file.path,
                declaration.line,
                colorMessage(literal, tokens),
              ),
            );
          }
        }
        if (spacing && isSpacingProperty(declaration.property)) {
          for (const length of lengthLiterals(declaration.value)) {
            findings.push(
              finding(
                spacing.severity,
                "design-system",
                spacing.id,
                file.path,
                declaration.line,
                lengthMessage(length, spacingTokenFor(tokens, length), "spacing", tokens.display),
              ),
            );
          }
        }
        if (fontSize && isFontSizeProperty(declaration.property)) {
          for (const length of lengthLiterals(declaration.value)) {
            findings.push(
              finding(
                fontSize.severity,
                "design-system",
                fontSize.id,
                file.path,
                declaration.line,
                lengthMessage(length, fontTokenFor(tokens, length), "font-size", tokens.display),
              ),
            );
          }
        }
      }

      for (const use of findUtilities(file.text, { named: theme.length > 0 })) {
        if (use.kind === "radius" || matchesTheme(use.label, theme)) continue;
        if (!use.arbitrary) {
          const rule = use.kind === "spacing" ? spacing : use.kind === "font" ? fontSize : color;
          if (!rule) continue;
          findings.push(
            finding(
              rule.severity,
              "design-system",
              rule.id,
              file.path,
              use.line,
              `${use.label} is not a theme token.`,
            ),
          );
          continue;
        }
        if (use.kind === "spacing" && spacing) {
          for (const length of use.lengths) {
            const token = spacingTokenFor(tokens, length);
            findings.push(
              finding(
                spacing.severity,
                "design-system",
                spacing.id,
                file.path,
                use.line,
                token
                  ? `${use.label} is hard-coded. Use var(${token}).`
                  : `${use.label} is hard-coded. ${length} is not a spacing token in ${tokens.display}.`,
              ),
            );
          }
        }
        if (use.kind === "font" && fontSize) {
          for (const length of use.lengths) {
            const token = fontTokenFor(tokens, length);
            findings.push(
              finding(
                fontSize.severity,
                "design-system",
                fontSize.id,
                file.path,
                use.line,
                token
                  ? `${use.label} is hard-coded. Use var(${token}).`
                  : `${use.label} is hard-coded. ${length} is not a font-size token in ${tokens.display}.`,
              ),
            );
          }
        }
        if (use.kind === "color" && color) {
          for (const literal of use.colors) {
            const token = literal.hex ? tokens.color.get(literal.hex) : undefined;
            findings.push(
              finding(
                color.severity,
                "design-system",
                color.id,
                file.path,
                use.line,
                token
                  ? `${use.label} is hard-coded. Use var(${token}).`
                  : `${use.label} is hard-coded. ${literal.raw} is not in ${tokens.display}.`,
              ),
            );
          }
        }
      }
    }

    if (unknown && isJsx(file.path)) {
      for (const tag of jsxTags(file.text)) {
        if (!/^[A-Z]/.test(tag.name) || allow.has(tag.name)) continue;
        findings.push(
          finding(
            unknown.severity,
            "design-system",
            unknown.id,
            file.path,
            tag.line,
            `${tag.name} is not a known component.`,
          ),
        );
      }
    }
  }

  return findings;
}

function declarations(file: SourceFile) {
  if (file.path.endsWith(".css")) return cssDeclarations(file.text);
  if (file.path.endsWith(".html")) return htmlDeclarations(file.text);
  if (isJsx(file.path)) return styleDeclarations(file.text);
  return [];
}

function colorMessage(literal: NormalizedColor, tokens: TokenSet): string {
  const token = literal.hex ? tokens.color.get(literal.hex) : undefined;
  if (token) return `${literal.raw} is hard-coded. Use var(${token}).`;
  return `${literal.raw} is hard-coded. It is not in ${tokens.display}.`;
}

function lengthMessage(
  length: string,
  token: string | undefined,
  kind: string,
  display: string,
): string {
  if (token) return `${length} is hard-coded. Use var(${token}).`;
  return `${length} is hard-coded. It is not a ${kind} token in ${display}.`;
}

function isJsx(filePath: string): boolean {
  return filePath.endsWith(".tsx") || filePath.endsWith(".jsx");
}

function ruleById(rules: Rule[], id: string): Rule | undefined {
  return rules.find((rule) => rule.id === id);
}
