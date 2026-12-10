/** A color we can compare to a token or run through the contrast formula. */
export interface NormalizedColor {
  /** Source text, such as `#fff` or `rgb(0, 0, 0)`. */
  raw: string;
  /** Lowercase `#rrggbb`. Absent when the color is not opaque. */
  hex: string | null;
}

const HEX =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g;
const RGB =
  /rgba?\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})\s*(?:(?:,|\/)\s*([0-9.]+%?)\s*)?\)/gi;
const HSL = /hsla?\([^)]*\)/gi;

export function colorLiterals(value: string): NormalizedColor[] {
  const found: NormalizedColor[] = [];
  for (const match of value.matchAll(HEX)) {
    const raw = match[0] ?? "";
    found.push({ raw, hex: opaqueHex(raw) });
  }
  for (const match of value.matchAll(RGB)) {
    found.push({ raw: match[0] ?? "", hex: rgbToHex(match) });
  }
  for (const match of value.matchAll(HSL)) {
    found.push({ raw: match[0] ?? "", hex: null });
  }
  return found.filter((color) => color.raw.length > 0);
}

/** `#rgb`, `#rrggbb`, and opaque `#rrggbbaa` become `#rrggbb`. */
export function opaqueHex(raw: string): string | null {
  const body = raw.startsWith("#") ? raw.slice(1) : raw;
  let expanded = body;
  if (expanded.length === 3 || expanded.length === 4) {
    expanded = expanded
      .split("")
      .map((channel) => channel + channel)
      .join("");
  }
  if (expanded.length !== 6 && expanded.length !== 8) return null;
  if (expanded.length === 8 && expanded.slice(6).toLowerCase() !== "ff") return null;
  return `#${expanded.slice(0, 6).toLowerCase()}`;
}

export function lengthLiterals(value: string): string[] {
  const lengths: string[] = [];
  for (const match of value.matchAll(/(\d*\.?\d+)(px|rem|em)\b/gi)) {
    const number = match[1];
    const unit = match[2];
    if (!number || !unit || Number(number) === 0) continue;
    lengths.push(`${number}${unit.toLowerCase()}`);
  }
  return lengths;
}

/**
 * WCAG 2 contrast ratio.
 * https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio
 */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = relativeLuminance(foreground);
  const bg = relativeLuminance(background);
  if (fg === null || bg === null) return null;
  const lighter = Math.max(fg, bg);
  const darker = Math.min(fg, bg);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * One opaque color when `value` is only that color.
 * Hex, `rgb()`, `hsl()`, and CSS named colors. Anything else is refused.
 */
export function opaqueColor(value: string): string | null {
  const trimmed = value.trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
    return opaqueHex(trimmed);
  }
  const named = NAMED_COLORS.get(trimmed.toLowerCase());
  if (named) return named;
  const rgb = RGB_WHOLE.exec(trimmed);
  if (rgb) return rgbToHex(rgb);
  return hslToHex(trimmed);
}

const RGB_WHOLE =
  /^rgba?\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})\s*(?:(?:,|\/)\s*([0-9.]+%?)\s*)?\)$/i;

function hslToHex(value: string): string | null {
  const match =
    /^hsla?\(\s*([+-]?[\d.]+)(deg|rad|turn)?\s*(?:,\s*|\s+)([\d.]+)%\s*(?:,\s*|\s+)([\d.]+)%\s*(?:(?:,|\/)\s*([+-]?[\d.]+%?)\s*)?\)$/i.exec(
      value,
    );
  if (!match) return null;
  const alpha = match[5];
  if (alpha !== undefined && !isOpaqueAlpha(alpha)) return null;
  let hue = Number(match[1]);
  const saturation = Number(match[3]) / 100;
  const lightness = Number(match[4]) / 100;
  if (![hue, saturation, lightness].every(Number.isFinite)) return null;
  if (saturation < 0 || saturation > 1 || lightness < 0 || lightness > 1) return null;
  const unit = (match[2] ?? "deg").toLowerCase();
  if (unit === "rad") hue = (hue * 180) / Math.PI;
  else if (unit === "turn") hue *= 360;
  return hslChannels(hue, saturation, lightness);
}

function hslChannels(hue: number, saturation: number, lightness: number): string {
  const turns = ((hue % 360) + 360) % 360;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const mix = chroma * (1 - Math.abs(((turns / 60) % 2) - 1));
  const shift = lightness - chroma / 2;
  let red = 0;
  let green = 0;
  let blue = 0;
  if (turns < 60) [red, green, blue] = [chroma, mix, 0];
  else if (turns < 120) [red, green, blue] = [mix, chroma, 0];
  else if (turns < 180) [red, green, blue] = [0, chroma, mix];
  else if (turns < 240) [red, green, blue] = [0, mix, chroma];
  else if (turns < 300) [red, green, blue] = [mix, 0, chroma];
  else [red, green, blue] = [chroma, 0, mix];
  const channelHex = (channelValue: number) =>
    toHex(Math.min(255, Math.max(0, Math.round((channelValue + shift) * 255))));
  return `#${channelHex(red)}${channelHex(green)}${channelHex(blue)}`;
}

function relativeLuminance(hex: string): number | null {
  const body = hex.startsWith("#") ? hex.slice(1) : hex;
  if (!/^[0-9a-f]{6}$/i.test(body)) return null;
  const channels = [0, 2, 4].map((index) => {
    const channel = Number.parseInt(body.slice(index, index + 2), 16) / 255;
    // WCAG 2 sRGB threshold is 0.03928.
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const [red, green, blue] = channels;
  if (red === undefined || green === undefined || blue === undefined) return null;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function rgbToHex(match: RegExpMatchArray): string | null {
  const red = channel(match[1]);
  const green = channel(match[2]);
  const blue = channel(match[3]);
  if (red === null || green === null || blue === null) return null;
  if (match[4] !== undefined && !isOpaqueAlpha(match[4])) return null;
  return `#${toHex(red)}${toHex(green)}${toHex(blue)}`;
}

function isOpaqueAlpha(alpha: string): boolean {
  if (alpha.endsWith("%")) {
    const percent = Number(alpha.slice(0, -1));
    return Number.isFinite(percent) && percent >= 100;
  }
  const value = Number(alpha);
  return Number.isFinite(value) && value >= 1;
}

function channel(value: string | undefined): number | null {
  if (value === undefined) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 255) return null;
  return number;
}

function toHex(value: number): string {
  return value.toString(16).padStart(2, "0");
}

const NAMED_COLORS = new Map<string, string>([
  ["aliceblue", "#f0f8ff"],
  ["antiquewhite", "#faebd7"],
  ["aqua", "#00ffff"],
  ["aquamarine", "#7fffd4"],
  ["azure", "#f0ffff"],
  ["beige", "#f5f5dc"],
  ["bisque", "#ffe4c4"],
  ["black", "#000000"],
  ["blanchedalmond", "#ffebcd"],
  ["blue", "#0000ff"],
  ["blueviolet", "#8a2be2"],
  ["brown", "#a52a2a"],
  ["burlywood", "#deb887"],
  ["cadetblue", "#5f9ea0"],
  ["chartreuse", "#7fff00"],
  ["chocolate", "#d2691e"],
  ["coral", "#ff7f50"],
  ["cornflowerblue", "#6495ed"],
  ["cornsilk", "#fff8dc"],
  ["crimson", "#dc143c"],
  ["cyan", "#00ffff"],
  ["darkblue", "#00008b"],
  ["darkcyan", "#008b8b"],
  ["darkgoldenrod", "#b8860b"],
  ["darkgray", "#a9a9a9"],
  ["darkgreen", "#006400"],
  ["darkgrey", "#a9a9a9"],
  ["darkkhaki", "#bdb76b"],
  ["darkmagenta", "#8b008b"],
  ["darkolivegreen", "#556b2f"],
  ["darkorange", "#ff8c00"],
  ["darkorchid", "#9932cc"],
  ["darkred", "#8b0000"],
  ["darksalmon", "#e9967a"],
  ["darkseagreen", "#8fbc8f"],
  ["darkslateblue", "#483d8b"],
  ["darkslategray", "#2f4f4f"],
  ["darkslategrey", "#2f4f4f"],
  ["darkturquoise", "#00ced1"],
  ["darkviolet", "#9400d3"],
  ["deeppink", "#ff1493"],
  ["deepskyblue", "#00bfff"],
  ["dimgray", "#696969"],
  ["dimgrey", "#696969"],
  ["dodgerblue", "#1e90ff"],
  ["firebrick", "#b22222"],
  ["floralwhite", "#fffaf0"],
  ["forestgreen", "#228b22"],
  ["fuchsia", "#ff00ff"],
  ["gainsboro", "#dcdcdc"],
  ["ghostwhite", "#f8f8ff"],
  ["gold", "#ffd700"],
  ["goldenrod", "#daa520"],
  ["gray", "#808080"],
  ["green", "#008000"],
  ["greenyellow", "#adff2f"],
  ["grey", "#808080"],
  ["honeydew", "#f0fff0"],
  ["hotpink", "#ff69b4"],
  ["indianred", "#cd5c5c"],
  ["indigo", "#4b0082"],
  ["ivory", "#fffff0"],
  ["khaki", "#f0e68c"],
  ["lavender", "#e6e6fa"],
  ["lavenderblush", "#fff0f5"],
  ["lawngreen", "#7cfc00"],
  ["lemonchiffon", "#fffacd"],
  ["lightblue", "#add8e6"],
  ["lightcoral", "#f08080"],
  ["lightcyan", "#e0ffff"],
  ["lightgoldenrodyellow", "#fafad2"],
  ["lightgray", "#d3d3d3"],
  ["lightgreen", "#90ee90"],
  ["lightgrey", "#d3d3d3"],
  ["lightpink", "#ffb6c1"],
  ["lightsalmon", "#ffa07a"],
  ["lightseagreen", "#20b2aa"],
  ["lightskyblue", "#87cefa"],
  ["lightslategray", "#778899"],
  ["lightslategrey", "#778899"],
  ["lightsteelblue", "#b0c4de"],
  ["lightyellow", "#ffffe0"],
  ["lime", "#00ff00"],
  ["limegreen", "#32cd32"],
  ["linen", "#faf0e6"],
  ["magenta", "#ff00ff"],
  ["maroon", "#800000"],
  ["mediumaquamarine", "#66cdaa"],
  ["mediumblue", "#0000cd"],
  ["mediumorchid", "#ba55d3"],
  ["mediumpurple", "#9370db"],
  ["mediumseagreen", "#3cb371"],
  ["mediumslateblue", "#7b68ee"],
  ["mediumspringgreen", "#00fa9a"],
  ["mediumturquoise", "#48d1cc"],
  ["mediumvioletred", "#c71585"],
  ["midnightblue", "#191970"],
  ["mintcream", "#f5fffa"],
  ["mistyrose", "#ffe4e1"],
  ["moccasin", "#ffe4b5"],
  ["navajowhite", "#ffdead"],
  ["navy", "#000080"],
  ["oldlace", "#fdf5e6"],
  ["olive", "#808000"],
  ["olivedrab", "#6b8e23"],
  ["orange", "#ffa500"],
  ["orangered", "#ff4500"],
  ["orchid", "#da70d6"],
  ["palegoldenrod", "#eee8aa"],
  ["palegreen", "#98fb98"],
  ["paleturquoise", "#afeeee"],
  ["palevioletred", "#db7093"],
  ["papayawhip", "#ffefd5"],
  ["peachpuff", "#ffdab9"],
  ["peru", "#cd853f"],
  ["pink", "#ffc0cb"],
  ["plum", "#dda0dd"],
  ["powderblue", "#b0e0e6"],
  ["purple", "#800080"],
  ["rebeccapurple", "#663399"],
  ["red", "#ff0000"],
  ["rosybrown", "#bc8f8f"],
  ["royalblue", "#4169e1"],
  ["saddlebrown", "#8b4513"],
  ["salmon", "#fa8072"],
  ["sandybrown", "#f4a460"],
  ["seagreen", "#2e8b57"],
  ["seashell", "#fff5ee"],
  ["sienna", "#a0522d"],
  ["silver", "#c0c0c0"],
  ["skyblue", "#87ceeb"],
  ["slateblue", "#6a5acd"],
  ["slategray", "#708090"],
  ["slategrey", "#708090"],
  ["snow", "#fffafa"],
  ["springgreen", "#00ff7f"],
  ["steelblue", "#4682b4"],
  ["tan", "#d2b48c"],
  ["teal", "#008080"],
  ["thistle", "#d8bfd8"],
  ["tomato", "#ff6347"],
  ["turquoise", "#40e0d0"],
  ["violet", "#ee82ee"],
  ["wheat", "#f5deb3"],
  ["white", "#ffffff"],
  ["whitesmoke", "#f5f5f5"],
  ["yellow", "#ffff00"],
  ["yellowgreen", "#9acd32"],
]);
