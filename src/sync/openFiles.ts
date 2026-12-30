/** Реестр открытых файлов и планировщик отложенного обмена.
 *  Чистый модуль — без импорта Obsidian, листья описаны структурно. */
export interface LeafLike {
  view?: { file?: { path: string } | null } | null;
}
export interface WorkspaceLike {
  iterateAllLeaves(cb: (leaf: LeafLike) => void): void;
}

/** Пути всех открытых файлов воркспейса: открытая заметка не выгружается,
 *  пока её правят, и не затирается удалённой копией. */
export class OpenFilesRegistry {
  private open = new Set<string>();

  constructor(private workspace: WorkspaceLike) {
    this.refresh();
  }

  /** Пересобрать набор; возвращает пути, закрытые с прошлого обновления. */
  refresh(): string[] {
    const cur = new Set<string>();
    this.workspace.iterateAllLeaves((leaf) => {
      const p = leaf.view && leaf.view.file ? leaf.view.file.path : null;
      if (p) cur.add(p);
    });
    const closed: string[] = [];
    for (const p of this.open) {
      if (!cur.has(p)) closed.push(p);
    }
    this.open = cur;
    return closed;
  }

  isOpen(path: string): boolean {
    return this.open.has(path);
  }
}

/** Обмен после паузы: серия вызовов за окно тишины даёт один обмен. */
export class DebouncedSync {
  private timer: number | null = null;
  private tset: (cb: () => void, ms: number) => number;
  private tclear: (id: number) => void;

  constructor(
    private delayMs: number,
    private fire: () => void,
    timers?: { set: (cb: () => void, ms: number) => number; clear: (id: number) => void }
  ) {
    this.tset = timers ? timers.set : (cb, ms) => window.setTimeout(cb, ms);
    this.tclear = timers ? timers.clear : (id) => window.clearTimeout(id);
  }

  schedule(): void {
    if (this.timer !== null) this.tclear(this.timer);
    this.timer = this.tset(() => {
      this.timer = null;
      this.fire();
    }, this.delayMs);
  }

  cancel(): void {
    if (this.timer !== null) {
      this.tclear(this.timer);
      this.timer = null;
    }
  }
}
