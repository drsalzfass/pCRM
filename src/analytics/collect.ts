// pCRM analytics — чистый модуль агрегации (без Obsidian)
export interface ConsultRecord { file: string; client: string; date: string; type: string; cost: number | null; }
export interface ClientAgg { client: string; count: number; lastDate: string; daysSince: number | null; }
export interface Aggregate {
  total: number; thisMonth: number; prevMonth: number;
  incomeThisMonth: number; incomePrevMonth: number; incomeTotal: number;
  months: { key: string; label: string; count: number; income: number }[];
  types: { type: string; count: number; pct: number }[];
  topClients: ClientAgg[];
}
export interface StaleClient { client: string; lastDate: string; days: number | null; hasVisits: boolean; }
export interface OverloadStats {
  peakDay: { date: string; count: number } | null;
  overLimit: { date: string; count: number }[];
  perDay: Map<string, number>;
}

const MONTHS_RU = ["янв","фев","мар","апр","май","июн","июл","авг","сен","окт","ноя","дек"];

function validDate(s: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return s;
}

export function parseDateFromFilename(name: string): string {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(name);
  return m ? (validDate(m[1]) ?? "") : "";
}

/** Стоимость из frontmatter: «3000», «3 000», «3 000 ₽», «0»,
 *  «60 мин × 1500» (берётся второй множитель — ставка). Текст — null. */
export function parseCost(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : null;
  const m = /(\d+(?:[.,]\d+)?)\s*(?:мин\.?)?\s*[xх*×]\s*(\d+(?:[.,]\d+)?)/i.exec(raw.trim());
  let s = m ? m[2] : raw;
  s = s.replace(/[\s\u00a0\u202f]/g, '').replace(/,/g, '.').replace(/[^\d.]/g, '');
  if (!s || /^\.*$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

/** Деньги для показа: целые, разряды через неразрывный пробел. */
export function formatMoney(n: number): string {
  const v = Math.round(n);
  const s = Math.abs(v).toString();
  const parts: string[] = [];
  for (let i = s.length; i > 0; i -= 3) parts.unshift(s.slice(Math.max(0, i - 3), i));
  return (v < 0 ? '-' : '') + parts.join('\u00a0');
}

/** Компактная подпись столбца: «12,5к» до 100 тыс., дальше целые «к» и «м». */
export function formatCompact(n: number): string {
  if (n < 1000) return String(Math.round(n));
  let v: number;
  let unit: string;
  if (n < 100000) { v = Math.round((n / 1000) * 10) / 10; unit = 'к'; }
  else if (n < 1000000) { v = Math.round(n / 1000); unit = 'к'; }
  else { v = Math.round((n / 1000000) * 10) / 10; unit = 'м'; }
  let s = v.toString().replace('.', ',');
  if (s.endsWith(',0')) s = s.slice(0, -2);
  return s + unit;
}

export function recordFromFrontmatter(file: string, fm: Record<string, unknown> | null): ConsultRecord {
  let client = "", type = "", date = "";
  let cost: number | null = null;
  if (fm) {
    const link = fm["клиент"];
    if (typeof link === "string") {
      const mm = /\[\[([^\]|#]+)/.exec(link);
      client = mm ? mm[1].trim() : "";
    }
    const nm = fm["имя"];
    if (!client && typeof nm === "string") client = nm.trim();
    const t = fm["тип"];
    if (typeof t === "string") type = t.trim();
    const d = fm["дата консультации"];
    if (typeof d === "string") date = validDate(d.trim()) ?? "";
    const c = fm["стоимость"];
    if (typeof c === "number") cost = Number.isFinite(c) && c >= 0 ? c : null;
    else if (typeof c === "string") cost = parseCost(c);
  }
  if (!date) date = parseDateFromFilename(file);
  return { file, client, date, type, cost };
}

export function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function lastNMonths(n: number, now: Date): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function monthKey(iso: string): string { return iso.slice(0, 7); }

export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return key;
  return `${MONTHS_RU[m - 1]} ${String(y).slice(2)}`;
}

function daysBetween(a: string, b: string): number | null {
  const da = new Date(a + "T00:00:00"), db = new Date(b + "T00:00:00");
  if (isNaN(da.getTime()) || isNaN(db.getTime())) return null;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

export function aggregateConsultations(records: ConsultRecord[], now: Date, monthsWindow = 12): Aggregate {
  const dated = records.filter(r => r.date);
  const keys = lastNMonths(monthsWindow, now);
  const thisKey = monthKey(isoOf(now));
  const prevKey = monthKey(isoOf(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
  const months = keys.map(k => ({ key: k, label: monthLabel(k), count: 0, income: 0 }));
  const idx = new Map(months.map(m => [m.key, m]));
  const typeCount = new Map<string, number>();
  const byClient = new Map<string, string[]>();
  for (const r of dated) {
    const slot = idx.get(monthKey(r.date));
    if (slot) slot.count++;
    if (slot && r.cost !== null) slot.income += r.cost;
    const t = r.type || "Без типа";
    typeCount.set(t, (typeCount.get(t) ?? 0) + 1);
    if (r.client) {
      if (!byClient.has(r.client)) byClient.set(r.client, []);
      byClient.get(r.client)!.push(r.date);
    }
  }
  const today = isoOf(now);
  const types = [...typeCount.entries()]
    .map(([type, c]) => ({ type, count: c, pct: dated.length ? Math.round((c / dated.length) * 100) : 0 }))
    .sort((a, b) => b.count - a.count);
  const topClients: ClientAgg[] = [...byClient.entries()]
    .map(([client, dates]) => {
      const sorted = dates.sort();
      const last = sorted[sorted.length - 1];
      return { client, count: dates.length, lastDate: last, daysSince: daysBetween(last, today) };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  const incomeOf = (key: string): number =>
    dated.reduce((a, r) => a + (r.cost !== null && monthKey(r.date) === key ? r.cost : 0), 0);
  return {
    total: dated.length,
    thisMonth: dated.filter(r => monthKey(r.date) === thisKey).length,
    prevMonth: dated.filter(r => monthKey(r.date) === prevKey).length,
    incomeThisMonth: incomeOf(thisKey),
    incomePrevMonth: incomeOf(prevKey),
    incomeTotal: dated.reduce((a, r) => a + (r.cost ?? 0), 0),
    months, types, topClients
  };
}

// ЭТАП 3: клиенты, с которыми давно не было связи
export function staleClients(records: ConsultRecord[], now: Date, thresholdDays: number): StaleClient[] {
  const today = isoOf(now);
  const byClient = new Map<string, string[]>();
  for (const r of records) {
    if (!r.date || !r.client) continue;
    if (!byClient.has(r.client)) byClient.set(r.client, []);
    byClient.get(r.client)!.push(r.date);
  }
  const out: StaleClient[] = [];
  for (const [client, dates] of byClient) {
    const last = dates.sort()[dates.length - 1];
    const days = daysBetween(last, today);
    if (days !== null && days >= thresholdDays) out.push({ client, lastDate: last, days, hasVisits: true });
  }
  out.sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
  return out;
}

// ЭТАП 4: нагрузка — дни, где сессий строго больше лимита
export function overloadStats(records: ConsultRecord[], limitPerDay: number): OverloadStats {
  const perDay = new Map<string, number>();
  for (const r of records) {
    if (!r.date) continue;
    perDay.set(r.date, (perDay.get(r.date) ?? 0) + 1);
  }
  const overLimit: { date: string; count: number }[] = [];
  let peak: { date: string; count: number } | null = null;
  for (const [date, count] of perDay) {
    if (count > limitPerDay) overLimit.push({ date, count });
    if (!peak || count > peak.count) peak = { date, count };
  }
  overLimit.sort((a, b) => a.date.localeCompare(b.date));
  return { peakDay: peak, overLimit, perDay };
}
