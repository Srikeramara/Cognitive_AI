/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). Returns rows keyed by header. */
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      record.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      record.push(field);
      if (record.some((v) => v.trim() !== "")) records.push(record);
      record = [];
      field = "";
    } else field += c;
  }
  record.push(field);
  if (record.some((v) => v.trim() !== "")) records.push(record);

  const [head = [], ...body] = records;
  const headers = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  return {
    headers,
    rows: body.map((r) => Object.fromEntries(headers.map((h, idx) => [h, (r[idx] ?? "").trim()]))),
  };
}
