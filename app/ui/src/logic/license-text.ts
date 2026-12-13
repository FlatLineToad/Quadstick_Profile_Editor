// License texts as paragraphs that flow with the width of the window. The files wrap their lines at 70 or 80 columns, and
// those breaks, wrapped again by a narrower dialog, leave lines of one or two words. A paragraph ends at a blank line, and
// a line that opens a list item, a heading, a copyright line or a rule opens a new one; inside a paragraph the line breaks
// become spaces. Only the line breaks change: the words are the file's, all of them and in order.

/** A line that opens a list item: «* », «• », «- », «1. », «(a) », «(iii) ». */
const LIST_ITEM = /^([*•]|-(?!-))\s|^\d+\.\s|^\((\d{1,2}|[a-z]{1,3})\)\s/i
/** A copyright line: «Copyright (c) 2018 …», «Copyright 2021 …», «Copyright © …», «(C) 2024 …», «© …». */
const COPYRIGHT = /^(copyright\s+(\(c\)|©|\d)|\(c\)\s*\d|©)/i
/** A line that stands alone: a Markdown heading, or a rule of dashes, equals signs or tildes. */
const ALONE = /^#|^[-=~_*]{3,}$/

export function licenseParagraphs(text: string): string[] {
  const paragraphs: string[] = []
  let lines: string[] = []
  const close = () => {
    if (lines.length) paragraphs.push(lines.join(' '))
    lines = []
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) {
      close()
      continue
    }
    if (LIST_ITEM.test(line) || COPYRIGHT.test(line) || ALONE.test(line)) close()
    lines.push(line.replace(/\s+/g, ' '))
    if (ALONE.test(line)) close()
  }
  close()
  return paragraphs
}
