import type PcrmPlugin from './main';

import {
  Notice,
  TFile,
  TFolder,
  requestUrl,
} from 'obsidian';
import { t } from './i18n';

export interface Stamp {
  m: number;
  r: number;
}

export interface DavEntry {
  path: string;
  isDir: boolean;
  mtime: number;
}

export interface DavResponse {
  status: number;
  text: string;
  arrayBuffer: ArrayBuffer;
}

/**
 * Собирает WebDAV-адрес. Если указан домен (или домен с подпапкой) —
 * достраивает путь до DAV-эндпоинта Nextcloud по имени пользователя.
 * Полный адрес (с remote.php/dav, dav или webdav в пути) не меняется.
 */
export function davEndpoint(url: string, user: string): string {
  let u = (url || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/(remote\.php\/dav|dav|webdav)(\/|$)/.test(u)) return u;
  const m = u.match(/^(https?:\/\/[^/]+)(\/.*)?$/);
  if (!m) return u;
  const host = m[1];
  const sub = (m[2] || '').replace(/^\/+|\/+$/g, '');
  const parts = [sub, 'remote.php/dav/files'].filter(Boolean);
  const name = (user || '').trim().replace(/^\/+|\/+$/g, '');
  if (name) parts.push(name);
  return `${host}/${parts.join('/')}`;
}

/**
 * Сервис синхронизации WebDAV. Вынесен из плагина, чтобы main.ts оставался
 * обзорным: состояние обмена (таймеры, очередь) живёт здесь, штампы файлов — в плагине.
 */
export class SyncService {
  private syncing = false;
  private syncQueued = false;
  private syncTimer: number | null = null;
  private syncPeriodicId: number | null = null;
  /** Постоянное оповещение о ходе ручной синхронизации (обновляется на месте). */
  private progressNotice: Notice | null = null;
  /** Смещение часов сервера относительно локальных (из заголовка Date). */
  private clockOffset = 0;
  /** Каталоги сервера прочитаны полностью? false — удаления в этом прогоне не делаем. */
  private walkComplete = true;

  constructor(private plugin: PcrmPlugin) {}

  /** Останавливает таймеры обмена; вызывается из onunload плагина. */
  dispose(): void {
    if (this.syncTimer !== null) {
      window.clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.syncPeriodicId !== null) {
      window.clearInterval(this.syncPeriodicId);
      this.syncPeriodicId = null;
    }
    this.endProgress();
  }

  // --- Помощники сообщений ---

  /** Постоянное оповещение о ходе синхронизации, обновляется на месте. */
  private progress(text: string): void {
    if (this.progressNotice) {
      this.progressNotice.setMessage(text);
      return;
    }
    this.progressNotice = new Notice(text, 0); // 0 = висит, пока не скроем сами
  }

  private endProgress(): void {
    this.progressNotice?.hide();
    this.progressNotice = null;
  }

  /** Понятная формулировка технической ошибки обмена. */
  private friendlyError(e: unknown): string {
    const msg = String(e instanceof Error ? e.message : e);
    if (/\b401\b/.test(msg)) return t('Сервер не принял логин или пароль');
    if (/\b404\b/.test(msg)) return t('Адрес или папка на сервере не найдены');
    if (/\b403\b/.test(msg)) return t('Нет прав доступа к этой папке');
    if (/Failed to fetch|NetworkError|timed? ?out|ECONN/i.test(msg))
      return t('Нет связи с сервером — проверьте интернет и адрес');
    if (/\b50\d\b/.test(msg)) return t('Сервер временно не отвечает');
    return msg;
  }

  // --- Пути ---

  private syncRoots(): string[] {
    const out: string[] = [];
    const add = (d: string): void => {
      const clean = d.replace(/\/+$/g, '');
      if (clean && !out.includes(clean)) out.push(clean);
    };
    for (const d of [
      this.plugin.settings.folderPractice,
      this.plugin.settings.folderEncyclopedia,
      this.plugin.settings.folderJournal,
      this.plugin.settings.folderNotes,
      this.plugin.settings.folderBooks,
      this.plugin.settings.folderLearning,
      this.plugin.settings.folderProjects,
      this.plugin.settings.folderFiles,
    ]) add(d);
    // папка шаблонов ходит в синхронизацию целиком: корень выводим
    // из настроенных путей шаблонов (_ШАБЛОНЫ/Клиент.md → _ШАБЛОНЫ)
    add(this.templatesRoot());
    return out;
  }

  /** Корень папки шаблонов, выведенный из настроенных путей шаблонов. */
  private templatesRoot(): string {
    for (const p of [
      this.plugin.settings.templateClient,
      this.plugin.settings.templateConsultation,
      this.plugin.settings.templateDaily,
    ]) {
      const i = p.lastIndexOf('/');
      if (i > 0) return p.slice(0, i);
    }
    return '';
  }

  /** Локальный путь (NFC) принадлежит одной из рабочих папок? */
  isSyncedPath(path: string): boolean {
    const p = path.normalize('NFC');
    return this.syncRoots().some((root) => p === root || p.startsWith(root + '/'));
  }

  private toLocalPath(remotePath: string): string | null {
    const norm = remotePath.normalize('NFC');
    return this.isSyncedPath(norm) ? norm : null;
  }

  /** Папка-контейнер на сервере ('' — корень пользователя). */
  private remoteFolder(): string {
    return this.plugin.settings.syncFolder.replace(/^\/+|\/+$/g, '');
  }

  /** Прибавляет папку-контейнер к пути запроса. */
  private remotePath(path: string): string {
    const folder = this.remoteFolder();
    const clean = path.replace(/^\/+/, '');
    return folder ? `${folder}/${clean}` : clean;
  }

  /** Текущее время по часам сервера (для штампов выгрузки). */
  private remoteNow(): number {
    return Date.now() + this.clockOffset;
  }

  // --- Планирование ---

  /** Фактическая задержка запуска: запрошенная, но не меньше остатка
   *  минутного троттлинга (синхронизация не чаще раза в минуту). */
  private effectiveDelay(requested: number): number {
    let d = Math.max(0, requested);
    const since = Date.now() - this.plugin.lastSyncAt;
    if (since < 60_000) d = Math.max(d, 60_000 - since + 1000);
    return d;
  }

  /** Отложенный запуск синхронизации (защита от шквала событий). */
  scheduleSync(delayMs?: number): void {
    if (!this.plugin.settings.syncEnabled || !this.plugin.settings.syncUrl.trim()) return;
    if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(
      () => {
        this.syncTimer = null;
        void this.syncNow(false);
      },
      this.effectiveDelay(delayMs ?? 0),
    );
  }

  /** Периодический таймер; интервал зажат в 1–5 минут, перезапускается из настроек. */
  startSyncTimer(): void {
    if (this.syncPeriodicId !== null) {
      window.clearInterval(this.syncPeriodicId);
      this.syncPeriodicId = null;
    }
    if (this.plugin.settings.syncEnabled && this.plugin.settings.syncUrl.trim()) {
      const min = Math.min(5, Math.max(1, this.plugin.settings.syncIntervalMinutes));
      this.syncPeriodicId = window.setInterval(() => this.scheduleSync(), min * 60_000);
    }
  }

  async syncNow(manual: boolean): Promise<void> {
    if (!this.plugin.settings.syncEnabled || !this.plugin.settings.syncUrl.trim()) {
      if (manual)
        new Notice(
          t('Синхронизация не настроена — заполните адрес сервера и имя пользователя в настройках'),
        );
      return;
    }
    if (this.syncing) {
      this.syncQueued = true;
      if (manual) new Notice(t('Синхронизация уже идёт — изменения будут учтены'));
      return;
    }
    // автозапуски не чаще раза в минуту; ручной запуск — всегда по просьбе пользователя
    if (!manual && Date.now() - this.plugin.lastSyncAt < 60_000) return;
    this.syncing = true;
    try {
      if (manual) this.progress(t('Связываюсь с сервером…'));
      const r = await this.runSync(manual);
      this.plugin.lastSyncAt = Date.now();
      await this.plugin.saveAll();
      console.log(
        `[pCRM] синхронизация: выгружено ${r.up}, загружено ${r.down}, удалено ${r.del}`,
      );
      if (manual) {
        this.endProgress();
        new Notice(
          r.up + r.down + r.del === 0
            ? t('Всё актуально — изменений нет')
            : t('Готово: выгружено %1, загружено %2, удалено %3')
                .replace('%1', String(r.up))
                .replace('%2', String(r.down))
                .replace('%3', String(r.del)),
        );
      }
    } catch (e) {
      console.error('[pCRM] ошибка синхронизации:', e);
      this.endProgress();
      if (manual)
        new Notice(t('Синхронизация не удалась: %1').replace('%1', this.friendlyError(e)));
    } finally {
      this.syncing = false;
      if (this.syncQueued) {
        this.syncQueued = false;
        this.scheduleSync(2000);
      }
    }
  }

  /** Проверка сервера: PROPFIND, MKCOL, PUT, GET, DELETE — отчёт по каждому методу. */
  async testConnection(): Promise<void> {
    const s = this.plugin.settings;
    if (!s.syncUrl.trim()) {
      new Notice(
        t('Синхронизация не настроена — заполните адрес сервера и имя пользователя в настройках'),
      );
      return;
    }
    const base = davEndpoint(s.syncUrl, s.syncUser);
    if (!s.syncUser.trim() && !/\/remote\.php\/dav\/files\//.test(base)) {
      new Notice(
        t(
          'В адресе нет имени пользователя — для Nextcloud он должен выглядеть так: https://…/remote.php/dav/files/ваш-логин/',
        ),
      );
      return;
    }
    console.log(`[pCRM] проверка соединения: ${base}`);
    const lines: string[] = [];
    const propfind = () =>
      this.dav('PROPFIND', '', {
        headers: { Depth: '0', 'Content-Type': 'application/xml' },
        body:
          '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>',
      });
    try {
      const pf = await propfind();
      lines.push(`PROPFIND: ${pf.status}`);
      if (pf.status === 401) {
        new Notice(t('Сервер не принял логин или пароль'));
        return;
      }
      if (pf.status === 403) {
        new Notice(t('Нет прав доступа к этой папке'));
        return;
      }
      if (pf.status === 404 && this.remoteFolder()) {
        new Notice(t('Папки на сервере нет — создаю её'));
        const mk0 = await this.dav('MKCOL', '');
        if (mk0.status !== 201 && mk0.status !== 405) {
          new Notice(
            t('Не удалось создать папку на сервере: %1').replace('%1', String(mk0.status)),
          );
          return;
        }
        lines.push(`MKCOL (${this.remoteFolder()}): ${mk0.status}`);
        const pf2 = await propfind();
        lines.push(`PROPFIND: ${pf2.status}`);
        if (pf2.status !== 207 && pf2.status !== 200) {
          new Notice(t('Адрес или папка на сервере не найдены'));
          return;
        }
      } else if (pf.status !== 207 && pf.status !== 200) {
        new Notice(t('Адрес или папка на сервере не найдены'));
        return;
      }
      const dir = '__pcrm_test__';
      const file = `${dir}/probe.txt`;
      const mk = await this.dav('MKCOL', dir);
      lines.push(mk.status === 405 ? 'MKCOL: 405 (папка уже существует)' : `MKCOL: ${mk.status}`);
      const put = await this.dav('PUT', file, { body: 'pcrm' });
      lines.push(`PUT: ${put.status}`);
      let get = 300;
      if (put.status < 300) {
        const g = await this.dav('GET', file);
        get = g.status;
        lines.push(`GET: ${get}`);
      }
      if (get < 300) {
        const del = await this.dav('DELETE', file);
        lines.push(`DELETE: ${del.status}`);
        await this.dav('DELETE', dir);
      }
      new Notice(t('Соединение работает: %1').replace('%1', lines.join(', ')));
    } catch (e) {
      console.error('[pCRM] проверка соединения:', e);
      new Notice(t('Не удалось связаться с сервером: %1').replace('%1', this.friendlyError(e)));
    }
  }

  /** Забывает штампы обмена: следующая синхронизация сравнит всё заново. */
  async resetSyncJournal(): Promise<void> {
    this.plugin.fileStamps = {};
    this.plugin.lastSyncAt = 0;
    await this.plugin.saveAll();
    new Notice(t('Журнал сброшен — следующая синхронизация сравнит все файлы заново'));
  }

  // --- WebDAV ---

  private dav(
    method: string,
    path: string,
    opts: { body?: string | ArrayBuffer; headers?: Record<string, string> } = {},
  ): Promise<DavResponse> {
    const s = this.plugin.settings;
    const base = davEndpoint(s.syncUrl, s.syncUser).replace(/\/+$/, '');
    const rel = this.remotePath(path)
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');
    const url = `${base}/${rel}`;
    const headers: Record<string, string> = {
      Authorization: 'Basic ' + btoa(`${s.syncUser}:${s.syncPassword}`),
      ...(opts.headers ?? {}),
    };
    return requestUrl({
      url,
      method: method as 'GET',
      headers,
      body: opts.body,
      throw: false,
    }).then((r) => {
      // смещение часов сервера — из заголовка Date каждого ответа
      const hs = (r.headers ?? {}) as Record<string, string>;
      const ds = hs['date'] ?? hs['Date'];
      if (ds) {
        const srv = Date.parse(ds);
        if (!Number.isNaN(srv)) this.clockOffset = srv - Date.now();
      }
      return { status: r.status, text: r.text, arrayBuffer: r.arrayBuffer };
    });
  }

  /** MKCOL по всем уровням пути; 405 (уже есть) — не ошибка. */
  private async ensureRemoteDir(dir: string): Promise<void> {
    const parts = dir.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      const res = await this.dav('MKCOL', cur);
      if (res.status !== 201 && res.status !== 405 && res.status !== 301) {
        throw new Error(`MKCOL ${cur}: ${res.status}`);
      }
    }
  }

  private async remoteList(dir: string): Promise<DavEntry[]> {
    const res = await this.dav('PROPFIND', dir, {
      headers: { Depth: '1', 'Content-Type': 'application/xml' },
      body:
        '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getlastmodified/></D:prop></D:propfind>',
    });
    if (res.status === 404) return [];
    if (res.status !== 207) throw new Error(`PROPFIND ${dir}: ${res.status}`);
    return this.parsePropfind(res.text, dir);
  }

  private parsePropfind(xml: string, dir: string): DavEntry[] {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const out: DavEntry[] = [];
    let basePath = '';
    try {
      // basePath включает папку-контейнер: ссылки вида «Папка/Практика/…»
      // должны корректно мапиться на локальные пути
      const folder = this.remoteFolder();
      const fe = folder.split('/').filter(Boolean).map(encodeURIComponent).join('/');
      basePath = new URL(
        fe
          ? `${davEndpoint(this.plugin.settings.syncUrl, this.plugin.settings.syncUser)}/${fe}`
          : davEndpoint(this.plugin.settings.syncUrl, this.plugin.settings.syncUser),
      ).pathname.replace(/\/+$/, '');
    } catch {
      basePath = '';
    }
    for (const resp of Array.from(doc.getElementsByTagNameNS('*', 'response'))) {
      const hrefEl = resp.getElementsByTagNameNS('*', 'href')[0];
      if (!hrefEl) continue;
      let href = hrefEl.textContent ?? '';
      if (href.startsWith(basePath)) href = href.slice(basePath.length);
      href = href.replace(/^\/+/, '').replace(/\/+$/, '');
      try {
        href = decodeURIComponent(href);
      } catch {
        // некорректное кодирование — берём как есть
      }
      const isDir = !!resp.getElementsByTagNameNS('*', 'collection')[0];
      const lm = resp.getElementsByTagNameNS('*', 'getlastmodified')[0];
      const mtime = lm ? Date.parse(lm.textContent ?? '') || 0 : 0;
      if (!href || href === dir) continue;
      const local = this.toLocalPath(href);
      if (!local) continue;
      out.push({ path: local, isDir, mtime });
    }
    return out;
  }

  /** Обход каталогов сервера. При сбое сети возвращает complete=false —
   *  вызывающий код не выполняет удалений и не чистит штампы. */
  private async remoteWalk(
    dir: string,
  ): Promise<{ files: DavEntry[]; complete: boolean }> {
    const files: DavEntry[] = [];
    const queue = [dir];
    let complete = true;
    while (queue.length) {
      const cur = queue.shift() as string;
      let entries: DavEntry[];
      try {
        entries = await this.remoteList(cur);
      } catch (e) {
        console.error('[pCRM] не удалось прочитать каталог на сервере:', cur, e);
        complete = false;
        continue;
      }
      for (const e of entries) {
        if (e.isDir) queue.push(e.path);
        else files.push(e);
      }
    }
    return { files, complete };
  }

  private collectFiles(folder: TFolder, out: Map<string, TFile>): void {
    for (const child of folder.children) {
      if (child instanceof TFolder) this.collectFiles(child, out);
      else if (child instanceof TFile) out.set(child.path, child);
    }
  }

  private async upload(file: TFile): Promise<void> {
    const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
    if (dir) await this.ensureRemoteDir(dir);
    const buffer = await this.plugin.app.vault.readBinary(file);
    const res = await this.dav('PUT', file.path, { body: buffer });
    if (res.status >= 300) throw new Error(`PUT ${file.path}: ${res.status}`);
    // штамп — в серверном времени: часы устройств не должны расходиться
    this.plugin.fileStamps[file.path] = { m: file.stat.mtime, r: this.remoteNow() };
  }

  private async download(path: string, rem: DavEntry): Promise<void> {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir) await this.plugin.ensureFolder(dir);
    this.plugin.markInternal(10_000);
    const res = await this.dav('GET', path);
    if (res.status >= 300) throw new Error(`GET ${path}: ${res.status}`);
    const existing = this.plugin.app.vault.getAbstractFileByPath(path);
    if (path.toLowerCase().endsWith('.md')) {
      const text = new TextDecoder().decode(res.arrayBuffer);
      if (existing instanceof TFile) await this.plugin.app.vault.modify(existing, text);
      else await this.plugin.app.vault.create(path, text);
    } else {
      // Бинарные файлы пишем через adapter — доступен во всех версиях API
      await this.plugin.app.vault.adapter.writeBinary(path, res.arrayBuffer);
    }
    const f = this.plugin.app.vault.getAbstractFileByPath(path);
    this.plugin.fileStamps[path] = {
      m: f instanceof TFile ? f.stat.mtime : Date.now(),
      r: rem.mtime,
    };
  }

  private async runSync(progress: boolean): Promise<{ up: number; down: number; del: number }> {
    const roots = this.syncRoots();
    if (progress) this.progress(t('Проверяю изменения…'));
    for (const root of roots) await this.ensureRemoteDir(root);

    // локальные файлы
    const local = new Map<string, TFile>();
    for (const root of roots) {
      const abs = this.plugin.app.vault.getAbstractFileByPath(root);
      if (abs instanceof TFolder) this.collectFiles(abs, local);
    }

    // удалённые файлы
    const remote = new Map<string, DavEntry>();
    this.walkComplete = true;
    for (const root of roots) {
      const { files, complete } = await this.remoteWalk(root);
      if (!complete) this.walkComplete = false;
      for (const e of files) remote.set(e.path, e);
    }

    let up = 0;
    let down = 0;
    let del = 0;
    const seen = new Set<string>();

    for (const [path, file] of local) {
      seen.add(path);
      const st = this.plugin.fileStamps[path];
      const rem = remote.get(path);
      if (rem && st) {
        const localChanged = Math.abs(file.stat.mtime - st.m) > 1500;
        const remoteChanged = Math.abs(rem.mtime - st.r) > 10_000;
        if (!localChanged && !remoteChanged) continue;
        if (localChanged && remoteChanged) {
          // конфликт: сервер считается более актуальным
          await this.download(file.path, rem);
          down++;
          continue;
        }
        if (localChanged) {
          await this.upload(file);
          up++;
          continue;
        }
        await this.download(file.path, rem);
        down++;
        continue;
      }
      if (!rem) {
        if (st) {
          // файл был на сервере (есть в журнале), а теперь его там нет:
          // удалён на другом устройстве
          if (this.plugin.settings.syncTwoWayDelete && this.walkComplete) {
            await this.plugin.app.vault.trash(file, true); // в системную корзину
            delete this.plugin.fileStamps[path];
            del++;
            continue;
          }
          // без опции «синхронизировать удаления» — восстанавливаем на сервере
        }
        await this.upload(file);
        up++;
        continue;
      }
      // файл есть по обе стороны, но мы его не помним (сброс журнала):
      // сервер считается более актуальным
      await this.download(file.path, rem);
      down++;
    }

    for (const [path, rem] of remote) {
      if (seen.has(path)) continue;
      const st = this.plugin.fileStamps[path];
      if (st && !this.walkComplete) continue; // каталог прочитан не полностью — не рискуем
      if (st) {
        // файл был синхронизирован и удалён локально
        if (this.plugin.settings.syncTwoWayDelete) {
          const res = await this.dav('DELETE', path);
          if (res.status >= 300 && res.status !== 404) {
            throw new Error(`DELETE ${path}: ${res.status}`);
          }
          delete this.plugin.fileStamps[path];
          del++;
        } else {
          // без опции — восстанавливаем локально
          await this.download(path, rem);
          down++;
        }
      } else {
        // новый файл с другого устройства
        await this.download(path, rem);
        down++;
      }
    }

    // чистим штампы файлов, которых нет ни локально, ни на сервере
    // (только если каталог сервера прочитан полностью)
    if (this.walkComplete) {
      for (const path of Object.keys(this.plugin.fileStamps)) {
        if (!local.has(path) && !remote.has(path)) delete this.plugin.fileStamps[path];
      }
    }
    return { up, down, del };
  }
}
