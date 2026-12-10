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

// ---------- Модальные окна ----------

// ---------- Помощники форм ----------


/**
 * Сервис синхронизации WebDAV. Вынесен из плагина, чтобы main.ts оставался
 * обзорным: состояние обмена (таймеры, очередь) живёт здесь, штампы файлов — в плагине.
 */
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

export class SyncService {
  private syncing = false;
  private syncQueued = false;
  private syncTimer: number | null = null;
  private syncPeriodicId: number | null = null;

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
  }

  private syncRoots(): string[] {
    return [
      this.plugin.settings.folderPractice,
      this.plugin.settings.folderEncyclopedia,
      this.plugin.settings.folderJournal,
      this.plugin.settings.folderNotes,
      this.plugin.settings.folderBooks,
      this.plugin.settings.folderLearning,
      this.plugin.settings.folderProjects,
      this.plugin.settings.folderFiles,
    ]
      .map((d) => d.replace(/\/+$/g, ''))
      .filter((d) => d.length > 0);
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

  /** Помечает ближайшие события хранилища как внутренние (не запускать синхронизацию). */
  scheduleSync(delayMs = 10_000): void {
    if (!this.plugin.settings.syncEnabled || !this.plugin.settings.syncUrl.trim()) return;
    if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      void this.syncNow(false);
    }, delayMs);
  }

  /** Периодический таймер; перезапускается из настроек. */
  startSyncTimer(): void {
    if (this.syncPeriodicId !== null) {
      window.clearInterval(this.syncPeriodicId);
      this.syncPeriodicId = null;
    }
    if (this.plugin.settings.syncEnabled && this.plugin.settings.syncUrl.trim()) {
      const min = Math.max(1, this.plugin.settings.syncIntervalMinutes);
      this.syncPeriodicId = window.setInterval(() => this.scheduleSync(0), min * 60_000);
    }
  }

  async syncNow(manual: boolean): Promise<void> {
    if (!this.plugin.settings.syncEnabled || !this.plugin.settings.syncUrl.trim()) {
      if (manual) new Notice(t('Синхронизация не настроена'));
      return;
    }
    if (this.syncing) {
      this.syncQueued = true;
      return;
    }
    this.syncing = true;
    try {
      const r = await this.runSync();
      this.plugin.lastSyncAt = Date.now();
      await this.plugin.saveAll();
      console.log(
        `[pCRM] синхронизация: выгружено ${r.up}, загружено ${r.down}, удалено ${r.del}`,
      );
      if (manual) {
        new Notice(
          t('Синхронизация завершена: выгружено %1, загружено %2, удалено %3')
            .replace('%1', String(r.up))
            .replace('%2', String(r.down))
            .replace('%3', String(r.del)),
        );
      }
    } catch (e) {
      console.error('[pCRM] ошибка синхронизации:', e);
      if (manual) new Notice(t('Ошибка синхронизации — подробности в консоли'));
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
    if (!this.plugin.settings.syncUrl.trim()) {
      new Notice(t('Синхронизация не настроена'));
      return;
    }
    const base = davEndpoint(this.plugin.settings.syncUrl, this.plugin.settings.syncUser);
    if (!this.plugin.settings.syncUser.trim() && !/\/remote\.php\/dav\/files\//.test(base)) {
      new Notice(t('Не указано имя пользователя — для Nextcloud адрес должен содержать его'));
    }
    console.log(`[pCRM] проверка соединения: ${base}`);
    const lines: string[] = [];
    try {
      const pf = await this.dav('PROPFIND', '', {
        headers: { Depth: '0', 'Content-Type': 'application/xml' },
        body: '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>',
      });
      lines.push(`PROPFIND: ${pf.status}`);
      if (pf.status === 404) {
        new Notice(t('Папка на сервере не найдена — будет создана при первой синхронизации'));
        return;
      }
      if (pf.status !== 207 && pf.status !== 200) {
        new Notice(t('Ошибка соединения: %1').replace('%1', lines.join(', ')));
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
      new Notice(t('Проверка соединения: %1').replace('%1', lines.join(', ')));
    } catch (e) {
      console.error('[pCRM] проверка соединения:', e);
      const msg = String(e instanceof Error ? e.message : e);
      new Notice(t('Ошибка соединения: %1').replace('%1', lines.length ? `${lines.join(', ')}; ${msg}` : msg));
    }
  }

  /** Забывает штампы обмена: следующая синхронизация сравнит всё заново. */
  async resetSyncJournal(): Promise<void> {
    this.plugin.fileStamps = {};
    this.plugin.lastSyncAt = 0;
    await this.plugin.saveAll();
    new Notice(t('Журнал обмена сброшен'));
  }

  // --- WebDAV ---

  private dav(
    method: string,
    path: string,
    opts: { body?: string | ArrayBuffer; headers?: Record<string, string> } = {},
  ): Promise<DavResponse> {
    const s = this.plugin.settings;
    const base = davEndpoint(s.syncUrl, s.syncUser).replace(/\/+$/, '');
    const rel = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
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
    }).then((r) => ({ status: r.status, text: r.text, arrayBuffer: r.arrayBuffer }));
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
      basePath = new URL(
        davEndpoint(this.plugin.settings.syncUrl, this.plugin.settings.syncUser),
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

  private async remoteWalk(dir: string): Promise<DavEntry[]> {
    const out: DavEntry[] = [];
    const queue = [dir];
    while (queue.length) {
      const cur = queue.shift() as string;
      let entries: DavEntry[];
      try {
        entries = await this.remoteList(cur);
      } catch (e) {
        console.error('[pCRM] не удалось прочитать каталог на сервере:', cur, e);
        continue;
      }
      for (const e of entries) {
        if (e.isDir) queue.push(e.path);
        else out.push(e);
      }
    }
    return out;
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
    this.plugin.fileStamps[file.path] = { m: file.stat.mtime, r: Date.now() };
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

  private async runSync(): Promise<{ up: number; down: number; del: number }> {
    const roots = this.syncRoots();
    for (const root of roots) await this.ensureRemoteDir(root);

    // локальные файлы
    const local = new Map<string, TFile>();
    for (const root of roots) {
      const abs = this.plugin.app.vault.getAbstractFileByPath(root);
      if (abs instanceof TFolder) this.collectFiles(abs, local);
    }

    // удалённые файлы
    const remote = new Map<string, DavEntry>();
    for (const root of roots) {
      const list = await this.remoteWalk(root);
      for (const e of list) remote.set(e.path, e);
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
          // конфликт: побеждает более свежая сторона (с допуском на часы)
          if (file.stat.mtime + 5000 >= rem.mtime) {
            await this.upload(file);
            up++;
          } else {
            await this.download(file.path, rem);
            down++;
          }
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
        await this.upload(file);
        up++;
        continue;
      }
      // файл есть по обе стороны, но мы его не помним — новейший побеждает
      if (file.stat.mtime + 5000 >= rem.mtime) {
        await this.upload(file);
        up++;
      } else {
        await this.download(file.path, rem);
        down++;
      }
    }

    for (const [path, rem] of remote) {
      if (seen.has(path)) continue;
      if (this.plugin.fileStamps[path]) {
        // файл был синхронизирован и удалён локально — удаляем на сервере
        const res = await this.dav('DELETE', path);
        if (res.status >= 300 && res.status !== 404) {
          throw new Error(`DELETE ${path}: ${res.status}`);
        }
        delete this.plugin.fileStamps[path];
        del++;
      } else {
        // новый файл с другого устройства
        await this.download(path, rem);
        down++;
      }
    }

    // чистим штампы файлов, которых нет ни локально, ни на сервере
    for (const path of Object.keys(this.plugin.fileStamps)) {
      if (!local.has(path) && !remote.has(path)) delete this.plugin.fileStamps[path];
    }
    return { up, down, del };
  }
}
