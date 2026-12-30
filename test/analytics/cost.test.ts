import {
  parseCost,
  formatMoney,
  formatCompact,
  recordFromFrontmatter,
  aggregateConsultations,
  ConsultRecord,
} from '../../src/analytics/collect';

const NOW = new Date(2026, 5, 15);

function run(title: string, fn: () => void): boolean {
  try { fn(); console.log(`PASS ${title}`); return true; }
  catch (e) { console.log(`FAIL ${title}: ${(e as Error).message}`); return false; }
}
let passed = 0, total = 0;
function expect(cond: boolean, msg: string): void { if (!cond) throw new Error(msg); }
function expectEq(a: unknown, b: unknown, msg: string): void {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg}: ${ja} != ${jb}`);
}

total++; if (run('parseCost: простое число', () => {
  expectEq(parseCost(3000), 3000, 'число проходит как есть');
})) passed++;

total++; if (run('parseCost: строка с пробелом-разделителем', () => {
  expectEq(parseCost('3 000'), 3000, 'пробел убран');
  expectEq(parseCost('3\u00a0000'), 3000, 'неразрывный пробел убран');
})) passed++;

total++; if (run('parseCost: с валютой', () => {
  expectEq(parseCost('3000 ₽'), 3000, 'рубль отброшен');
  expectEq(parseCost('3 000 руб.'), 3000, 'руб. отброшено');
})) passed++;

total++; if (run('parseCost: ноль — валидная стоимость', () => {
  expectEq(parseCost('0'), 0, 'ноль не null');
})) passed++;

total++; if (run('parseCost: «60 мин × 1500» — берёт стоимость', () => {
  expectEq(parseCost('60 мин × 1500'), 1500, 'не 60');
})) passed++;

total++; if (run('parseCost: текст без числа — null', () => {
  expectEq(parseCost('бесплатно'), null, 'не число');
  expectEq(parseCost(''), null, 'пустая строка');
  expectEq(parseCost(null), null, 'null на входе');
})) passed++;

total++; if (run('formatMoney: разделитель разрядов', () => {
  expectEq(formatMoney(1234567).replace(/\u00a0/g, ' '), '1 234 567', 'пробелы между разрядами');
  expectEq(formatMoney(500), '500', 'малое число без разделителя');
})) passed++;

total++; if (run('formatCompact: компактная подпись', () => {
  expectEq(formatCompact(12500), '12,5к', 'один десятичный знак');
  expectEq(formatCompact(150000), '150к', 'целые «к» от сотен тысяч');
  expectEq(formatCompact(900), '900', 'до тысячи — как есть');
})) passed++;

total++; if (run('записи читают стоимость из frontmatter', () => {
  const r = recordFromFrontmatter('x.md', { 'стоимость': '3 000 ₽', 'тип': 'Первичная' });
  expectEq(r.cost, 3000, 'стоимость распарсена');
})) passed++;

total++; if (run('запись без стоимости — cost null', () => {
  const r = recordFromFrontmatter('x.md', { 'тип': 'Первичная' });
  expectEq(r.cost, null, 'cost null');
})) passed++;

total++; if (run('агрегат: доход месяца и дельта', () => {
  const recs: ConsultRecord[] = [
    { file: '2026-06-01.md', client: 'А', date: '2026-06-01', type: 'Первичная', cost: 3000 },
    { file: '2026-06-02.md', client: 'Б', date: '2026-06-02', type: 'Повторная', cost: 2500 },
    { file: '2026-06-03.md', client: 'А', date: '2026-06-03', type: 'Повторная', cost: 2500 },
    { file: '2026-05-20.md', client: 'В', date: '2026-05-20', type: 'Первичная', cost: 500 },
  ];
  const agg = aggregateConsultations(recs, NOW);
  expectEq(agg.incomeThisMonth, 8000, 'текущий месяц');
  expectEq(agg.incomePrevMonth, 500, 'прошлый месяц');
  expectEq(agg.incomeTotal, 8500, 'всего');
})) passed++;

total++; if (run('регрессия: слоты месяцев заполнены доходом (баг нулевых столбцов)', () => {
  const recs: ConsultRecord[] = [
    { file: '2026-06-01.md', client: 'А', date: '2026-06-01', type: 'Первичная', cost: 1000 },
    { file: '2026-04-01.md', client: 'Б', date: '2026-04-01', type: 'Первичная', cost: 2000 },
  ];
  const agg = aggregateConsultations(recs, NOW, 12);
  const june = agg.months.find(m => m.key === '2026-06');
  const apr = agg.months.find(m => m.key === '2026-04');
  expectEq(june && june.income, 1000, 'июнь 1000');
  expectEq(apr && apr.income, 2000, 'апрель 2000');
  expectEq(agg.incomeTotal, 3000, 'итого 3000');
})) passed++;

total++; if (run('агрегат: пустая история — нули без ошибок', () => {
  const agg = aggregateConsultations([], NOW);
  expectEq(agg.incomeThisMonth, 0, 'нулевые доходы');
  expectEq(agg.incomeTotal, 0, 'нулевой итог');
  expectEq(agg.months.length, 12, '12 месяцев на месте');
})) passed++;

console.log(`ИТОГ ${passed}/${total}`);
