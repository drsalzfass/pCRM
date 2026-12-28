/** Разбор CSV-выгрузки Goodreads: автодетект разделителя и кавычек. */
import type { GoodreadsRow } from './types';

/** Делит строку с учётом кавычек и удвоенных кавычек внутри значений. */
function splitQuoted(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Делит текст CSV на строки с учётом переносов внутри кавычек. */
function splitCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch === '\r') { /* переносы Windows игнорируем */ }
    else cur += ch;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** Нормализует дату Goodreads (MM/DD/YYYY) в YYYY-MM-DD; остальное возвращает как есть. */
export function normalizeGoodreadsDate(v: string): string {
  const s = v.trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  return '';
}

/** Разбирает CSV-выгрузку Goodreads в строки с нормализованными полями. */
export function parseGoodreadsCsv(text: string): GoodreadsRow[] {
  const clean = text.replace(/^\uFEFF/, '');
  const head = clean.split('\n', 1)[0] || '';
  let delim = ',';
  let best = 0;
  for (const d of [',', ';', '\t']) {
    const n = head.split(d).length;
    if (n > best) { best = n; delim = d; }
  }
  const rows = splitCsv(clean, delim);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (names: string[]): number => {
    for (const nm of names) {
      const i = header.indexOf(nm);
      if (i !== -1) return i;
    }
    return -1;
  };
  const iTitle = col(['title']);
  const iAuthor = col(['author', 'author l-f', 'book author']);
  const iShelf = col(['exclusive shelf']);
  const iRead = col(['date read']);
  const iAdded = col(['date added']);
  const iPages = col(['number of pages']);
  const iRating = col(['my rating']);
  const out: GoodreadsRow[] = [];
  for (const r of rows.slice(1)) {
    const get = (i: number): string => (i >= 0 && i < r.length ? r[i].trim() : '');
    const title = get(iTitle);
    if (!title) continue;
    const shelf = get(iShelf).toLowerCase();
    out.push({
      title,
      author: get(iAuthor),
      shelf,
      dateRead: normalizeGoodreadsDate(get(iRead)),
      dateAdded: normalizeGoodreadsDate(get(iAdded)),
      pages: Number(get(iPages).replace(/[^\d]/g, '')) || 0,
      rating: Number(get(iRating)) || 0,
    });
  }
  return out;
}
