/** Discord's limit for one message without Nitro. */
export const DISCORD_LIMIT = 2000;
export const TRIMMED_NOTE = '_Trimmed to fit one Discord message. Full detail: Export Pack (.md)._';

/** Last resort: drop whole lines from the end until the message fits, so no line's markdown is split. */
export function fitLines(markdown: string, limit = DISCORD_LIMIT): string {
  if (markdown.length <= limit) return markdown;
  let out = '';
  for (const line of markdown.split('\n')) {
    if (out.length + line.length + 1 + TRIMMED_NOTE.length > limit) break;
    out += `${line}\n`;
  }
  return `${out}${TRIMMED_NOTE}`;
}
