/** Мини-раннер юнит-тестов на чистом TS: без зависимостей, для ядра плагина. */
declare const process: { exit(code?: number): void };
declare function require(id: string): unknown;
declare namespace require { const main: object | undefined; }
declare const module: object;
type TestCase = { name: string; fn: () => void };

const tests: TestCase[] = [];
let passed = 0;
let failed = 0;

/** Регистрирует тест. */
export function test(name: string, fn: () => void): void {
  tests.push({ name, fn });
}

/** Простые проверки без внешних библиотек. */
export function expect(actual: unknown): {
  toBe: (v: unknown) => void;
  toEqual: (v: unknown) => void;
  toContain: (v: unknown) => void;
  toBeTruthy: () => void;
  toThrow: (msg?: string) => void;
} {
  const eq = (a: unknown, b: unknown): boolean =>
    JSON.stringify(a) === JSON.stringify(b);
  return {
    toBe(v) { if (actual !== v) throw new Error(`expected ${String(v)}, got ${String(actual)}`); },
    toEqual(v) { if (!eq(actual, v)) throw new Error(`expected ${JSON.stringify(v)}, got ${JSON.stringify(actual)}`); },
    toContain(v) {
      const s = String(actual);
      if (!s.includes(String(v))) throw new Error(`expected ${s} to contain ${String(v)}`);
    },
    toBeTruthy() { if (!actual) throw new Error(`expected truthy, got ${String(actual)}`); },
    toThrow(msg) {
      let threw: unknown = undefined;
      try { (actual as () => void)(); } catch (e) { threw = e; }
      if (!threw) throw new Error('expected function to throw');
      if (msg && !String((threw as Error).message).includes(msg))
        throw new Error(`expected error "${msg}", got "${String((threw as Error).message)}"`);
    },
  };
}

/** Запускает все зарегистрированные тесты и печатает отчёт. */
export function runAll(): void {
  for (const t of tests) {
    try {
      t.fn();
      passed++;
      console.log(`  ok  ${t.name}`);
    } catch (e) {
      failed++;
      console.error(`FAIL  ${t.name}: ${(e as Error).message}`);
    }
  }
  console.log(`\ntests: ${tests.length}, passed: ${passed}, failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

if (require.main === module) {
  require('./core/applyPlaceholders.test');
  require('./core/goodreadsCsv.test');
  require('./core/frontmatter.test');
  require('./analytics/cost.test');
  require('./sync/openFiles.test');
  runAll();
}
