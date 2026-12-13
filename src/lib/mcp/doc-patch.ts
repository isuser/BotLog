// Small edits to a doc's Markdown, so agents don't have to resend a whole page to change a
// part of it. The MCP edit_doc tool reads the doc, applies these and saves the result with the
// version it read, so a doc that changed in between still fails with a 409.

export type DocEdit =
  /** Replaces the text under a heading (up to the next heading of the same or a higher level); the heading stays. */
  | { op: "replace_section"; heading: string; content: string }
  /** Adds text at the end of the doc, or at the end of a section. */
  | { op: "append"; content: string; heading?: string }
  /** Replaces exact text. It must occur once, unless `all` is set. */
  | { op: "replace"; find: string; replace: string; all?: boolean };

/** An edit that can't be applied: the message says why, for the agent to fix its request. */
export class DocPatchError extends Error {}

type Heading = { line: number; level: number; text: string };

/** The longest body the API accepts; edits that would grow past it fail before saving. */
export const DOC_BODY_MAX = 500_000;

// No regex here may backtrack on long lines: bodies can be 500k characters of anyone's text.
const HEADING_START = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** An ATX heading's text: the rest of the line without the optional closing #s (`## A ##`). */
function headingText(rest: string) {
  let text = rest.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  // Closing #s only count when a space or tab comes before them (or they're all there is).
  if (end < text.length && (end === 0 || text[end - 1] === " " || text[end - 1] === "\t")) text = text.slice(0, end);
  return text.trim();
}

/** ATX headings (`## Title`), skipping lines inside fenced code blocks. */
export function headings(lines: string[]): Heading[] {
  const found: Heading[] = [];
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return;
    }
    if (fence !== null) return;
    const match = HEADING_START.exec(line);
    if (match) found.push({ line: i, level: match[1].length, text: headingText(line.slice(match[0].length)) });
  });
  return found;
}

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** The one heading `ref` names: "## Setup" (that level) or "Setup" (any level), case-insensitive. */
function findHeading(all: Heading[], ref: string): Heading {
  const match = /^\s*(#{1,6})\s+(.*)$/.exec(ref);
  const level = match ? match[1].length : null;
  const text = normalize(match ? match[2] : ref);
  const hits = all.filter((h) => normalize(h.text) === text && (level === null || h.level === level));
  const list = () =>
    all.length ? ` Headings in this doc: ${all.map((h) => `${"#".repeat(h.level)} ${h.text}`).join(", ")}.` : " This doc has no headings.";
  if (hits.length === 0) throw new DocPatchError(`No heading "${ref.trim()}".${list()}`);
  if (hits.length > 1) {
    throw new DocPatchError(`${hits.length} headings match "${ref.trim()}". Use its level (like "## ${hits[0].text}") or a replace edit.${list()}`);
  }
  return hits[0];
}

/** The section's lines: the heading's index and the index where the section ends (exclusive). */
function sectionBounds(lines: string[], heading: string) {
  const all = headings(lines);
  const target = findHeading(all, heading);
  const next = all.find((h) => h.line > target.line && h.level <= target.level);
  return { start: target.line, end: next ? next.line : lines.length };
}

/** Text as lines without trailing blank lines. */
const block = (text: string) => text.trimEnd().split("\n");

function dropLeadingBlankLines(text: string) {
  const lines = text.split("\n");
  let first = 0;
  while (first < lines.length - 1 && lines[first].trim() === "") first++;
  return lines.slice(first).join("\n");
}

function replaceSection(body: string, heading: string, content: string) {
  const lines = body.split("\n");
  const { start, end } = sectionBounds(lines, heading);
  const after = lines.slice(end);
  const inner = content.trim() === "" ? [] : ["", ...block(dropLeadingBlankLines(content))];
  return [...lines.slice(0, start + 1), ...inner, ...(after.length ? [""] : []), ...after].join("\n");
}

function append(body: string, content: string, heading?: string) {
  if (heading === undefined) {
    const existing = body.trimEnd();
    return existing === "" ? content.trimEnd() + "\n" : `${existing}\n\n${content.trimEnd()}\n`;
  }
  const lines = body.split("\n");
  const { start, end } = sectionBounds(lines, heading);
  let last = end;
  while (last > start + 1 && lines[last - 1].trim() === "") last--;
  const after = lines.slice(end);
  return [...lines.slice(0, last), "", ...block(content), ...(after.length ? [""] : []), ...after].join("\n");
}

function replace(body: string, find: string, replacement: string, all = false) {
  if (find === "") throw new DocPatchError("A replace edit needs the text to find.");
  const count = body.split(find).length - 1;
  if (count === 0) throw new DocPatchError(`Text not found: "${preview(find)}". It must match exactly, including spaces and line breaks.`);
  if (count > 1 && !all) {
    throw new DocPatchError(`The text "${preview(find)}" occurs ${count} times. Include more of the text around it, or set all to replace every one.`);
  }
  const length = body.length + count * (replacement.length - find.length);
  if (length > DOC_BODY_MAX) throw tooLong(length);
  return body.split(find).join(replacement);
}

const tooLong = (length: number) =>
  new DocPatchError(`The edited body would be ${length} characters; docs can be at most ${DOC_BODY_MAX}.`);

const preview = (text: string) => (text.length > 80 ? `${text.slice(0, 77)}...` : text);

/** Applies edits in order. Throws `DocPatchError` (naming the edit) if any can't be applied. */
export function applyDocEdits(body: string, edits: DocEdit[]): string {
  return edits.reduce((current, edit, i) => {
    try {
      const next = (() => {
        switch (edit.op) {
          case "replace_section":
            return replaceSection(current, edit.heading, edit.content);
          case "append":
            return append(current, edit.content, edit.heading);
          case "replace":
            return replace(current, edit.find, edit.replace, edit.all);
        }
      })();
      if (next.length > DOC_BODY_MAX) throw tooLong(next.length);
      return next;
    } catch (error) {
      if (error instanceof DocPatchError && edits.length > 1) {
        throw new DocPatchError(`Edit ${i + 1} (${edit.op}): ${error.message} No edits were saved.`);
      }
      throw error;
    }
  }, body);
}
