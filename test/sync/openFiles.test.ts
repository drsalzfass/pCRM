import {
  OpenFilesRegistry,
  DebouncedSync,
  WorkspaceLike,
} from '../../src/sync/openFiles';

function leafOf(path: string | null) {
  return { view: { file: path === null ? null : { path } } };
}

function fakeWorkspace(paths: (string | null)[]): WorkspaceLike {
  return { iterateAllLeaves: (cb) => { for (const p of paths) cb(leafOf(p)); } };
}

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

total++; if (run('сбор открытых путей из нескольких листов', () => {
  const w = fakeWorkspace(['a.md', 'b.md']);
  const r = new OpenFilesRegistry(w);
  expect(r.isOpen('a.md') && r.isOpen('b.md'), 'оба открыты');
  expect(!r.isOpen('c.md'), 'посторонний не открыт');
})) passed++;

total++; if (run('дубликаты схлопываются', () => {
  const r = new OpenFilesRegistry(fakeWorkspace(['a.md', 'a.md', 'b.md']));
  expect(r.isOpen('a.md'), 'a.md открыт');
  expectEq(r.refresh(), [], 'ничего не закрылось');
})) passed++;

total++; if (run('лист без файла игнорируется', () => {
  const r = new OpenFilesRegistry(fakeWorkspace([null]));
  expectEq(r.refresh(), [], 'пусто');
  expect(!r.isOpen(''), 'пустого пути нет');
})) passed++;

total++; if (run('закрытие с прошлого обновления возвращается', () => {
  let paths = ['a.md', 'b.md'];
  const w = { iterateAllLeaves: (cb: (l: ReturnType<typeof leafOf>) => void) => { for (const p of paths) cb(leafOf(p)); } };
  const r = new OpenFilesRegistry(w);
  paths = ['a.md'];
  expectEq(r.refresh(), ['b.md'], 'b.md закрылся');
  expect(!r.isOpen('b.md'), 'b.md больше не открыт');
})) passed++;

total++; if (run('закрытие нескольких файлов в одном обновлении', () => {
  let paths = ['a.md', 'b.md', 'c.md'];
  const w = { iterateAllLeaves: (cb: (l: ReturnType<typeof leafOf>) => void) => { for (const p of paths) cb(leafOf(p)); } };
  const r = new OpenFilesRegistry(w);
  paths = [];
  const closed = r.refresh().sort();
  expectEq(closed, ['a.md', 'b.md', 'c.md'], 'все закрылись');
})) passed++;

total++; if (run('повторное открытие снова блокирует выгрузку', () => {
  let paths = ['a.md'];
  const w = { iterateAllLeaves: (cb: (l: ReturnType<typeof leafOf>) => void) => { for (const p of paths) cb(leafOf(p)); } };
  const r = new OpenFilesRegistry(w);
  paths = [];
  r.refresh();
  paths = ['a.md'];
  r.refresh();
  expect(r.isOpen('a.md'), 'снова открыт');
})) passed++;

total++; if (run('пустой воркспейс', () => {
  const r = new OpenFilesRegistry(fakeWorkspace([]));
  expectEq(r.refresh(), [], 'пусто');
})) passed++;

total++; if (run('DebouncedSync: серия вызовов стреляет один раз', () => {
  let fired = 0;
  const timers: { id: number; cb: () => void }[] = [];
  let nextId = 1;
  const d = new DebouncedSync(800, () => fired++, {
    set: (cb) => { const id = nextId++; const real = () => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); cb(); }; timers.push({ id, cb: real }); return id; },
    clear: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
  });
  d.schedule(); d.schedule(); d.schedule();
  expectEq(timers.length, 1, 'один таймер');
  timers[0].cb();
  expectEq(fired, 1, 'один обмен');
  expectEq(timers.length, 0, 'таймер отработал');
})) passed++;

total++; if (run('DebouncedSync: cancel снимает обмен', () => {
  let fired = 0;
  let cleared = 0;
  const d = new DebouncedSync(800, () => fired++, {
    set: () => 1,
    clear: () => cleared++,
  });
  d.schedule();
  d.cancel();
  expectEq(cleared, 1, 'снятый таймер исчез');
  expectEq(fired, 0, 'обмен не стрелял');
  d.cancel(); // повторный cancel — без последствий
  expectEq(cleared, 1, 'не снял ничего лишнего');
})) passed++;

console.log(`ИТОГ ${passed}/${total}`);
