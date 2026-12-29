const ZWSP = '\u200B';

/**
 * Make a data value inert in Markdown, Discord and GitHub: one line, no formatting, links, HTML or
 * table breaks, and no live @mention, #issue reference or auto-link.
 */
export function escapeMd(value: unknown): string {
  return String(value ?? '')
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .replace(/[\\`*_~|[\]<>]/g, '\\$&')
    .replace(/&(?=#?\w+;)/g, `&${ZWSP}`)
    .replace(/@/g, `@${ZWSP}`)
    .replace(/#(?=\d)/g, `#${ZWSP}`)
    .replace(/:\/\//g, `:${ZWSP}//`)
    .replace(/www\./gi, (m) => `${m.slice(0, 3)}${ZWSP}.`);
}
