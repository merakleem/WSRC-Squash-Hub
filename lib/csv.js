// CSV for spreadsheet downloads.
//
// A field with a comma, quote or line break is quoted. A field a spreadsheet
// would read as a formula (=, @, or + and - not followed by a digit) gets a
// leading apostrophe, so a name like "=HYPERLINK(...)" stays text. Phone
// numbers such as "+1 204 555 0101" are left alone.

function csvField(value) {
  let s = value == null ? '' : String(value);
  if (/^[=@]/.test(s) || /^[+-](?![\d\s(])/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole file: a header row then the rows, CRLF line ends, with a BOM so Excel reads UTF-8. */
function csvFile(header, rows) {
  return `\uFEFF${[header, ...rows].map((r) => r.map(csvField).join(',')).join('\r\n')}\r\n`;
}

/** "Fall Doubles 2026" -> "fall-doubles-2026", for a download's file name. */
function fileSlug(name, fallback = 'export') {
  return String(name || '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || fallback;
}

module.exports = { csvField, csvFile, fileSlug };
