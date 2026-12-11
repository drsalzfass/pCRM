import { Notice, requestUrl, TAbstractFile, TFile, TFolder } from 'obsidian';
import type PcrmPlugin from './main';
import { t } from './i18n';

/** Штамп файла в журнале: состояние на момент последнего обмена. */
export interface Stamp {
  /** Время изменения файла (мс). */
  mtime: number;
  /** Размер файла (байт). */
  size: number;
}

interface RemoteEntry {
  path: string;
  dir: boolean;
  mtime: number;
  size: number;
}

interface SyncCounts {
  uploaded: number;
  downloaded: number;
  deletedLocal: number;
  deletedRemote: number;
}

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getlastmodified/>
    <d:getcontentlength/>
  </d:prop>
</d:propfind>`;

/** Разница времён, которая ещё считается «одновременной» (мс): серверы и
 *  файловые системы округляют время по-разному, слишком точное сравнение
 *  вызывает лишние обмены. */
const MTIME_EPSILON = 1000;

/** Синхронизация хранилища с WebDAV-сервером.
 *  Переносятся все папки и файлы, кроме служебных данных Obsidian
 *  (правило isSyncedPath). Журнал штампов хранится в fileStamps плагина
 *  и сохраняется вместе с настройками через saveAll(). */
export class SyncService {
  private plugin: PcrmPlugin;
  private intervalTimer: number | null = null;
  private debounceTimer: number | null = null;
  private busy = false;

  constructor(plugin: PcrmPlugin) {
    this.plugin = plugin;
  }

  // ---------- Жизненный цикл ----------

  dispose(): void {
    if (this.intervalTimer !== null) {
      window.clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  /** Отложенный обмен: серия событий хранилища даёт один обмен. */
  scheduleSync(delayMs = 2000): void {
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow(false);
    }, delayMs);
  }

  /** Периодический обмен по интервалу из настроек. Смена интервала
   *  применяется после перезапуска Obsidian. */
  startSyncTimer(): void {
    if (this.intervalTimer !== null) window.clearInterval(this.intervalTimer);
    this.intervalTimer = window.setInterval(() => {
      const s = this.plugin.settings;
      if (s.syncEnabled && s.syncUrl.trim()) void this.syncNow(false);
    }, Math.max(1, this.plugin.settings.syncIntervalMinutes) * 60 * 1000);
  }

  /** Синхронизируются все папки и файлы хранилища. Исключены скрытые
   *  файлы (данные Obsidian, .git) и журнал штампов самого плагина. */
  isSyncedPath(path: string): boolean {
    const p = path.toLowerCase();
    if (p.split('/').some((seg) => seg.startsWith('.'))) return false;
    if (p === '.obsidian/plugins/pcrm/data.json') return false;
    return true;
  }

  /** Полный обмен при следующем запуске: журнал очищается, все файлы
   *  сравниваются заново, при равном размере обмен не выполняется. */
  async resetSyncJournal(): Promise<void> {
    this.plugin.fileStamps = {};
    await this.plugin.saveAll();
  }

  // ---------- Проверка соединения ----------

  async testConnection(): Promise<void> {
    const url = this.pathUrl('');
    try {
      await requestUrl({
        url,
        method: 'PROPFIND',
        headers: { Depth: '0', 'Content-Type': 'application/xml', ...this.authHeader() },
        body: PROPFIND_BODY,
      });
      new Notice(t('Синхронизация выполнена'));
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 404) {
        // корневой папки нет: создаём и считаем проверку успешной
        try {
          await requestUrl({ url, method: 'MKCOL', headers: this.authHeader() });
          new Notice(t('Синхронизация выполнена'));
        } catch {
          new Notice(t('Сервер недоступен'));
        }
        return;
      }
      if (status === 401 || status === 403) new Notice(t('Проверьте адрес и токен'));
      else new Notice(t('Сервер недоступен'));
    }
  }

  // ---------- Обмен ----------

  async syncNow(manual: boolean): Promise<void> {
    const s = this.plugin.settings;
    if (!s.syncEnabled && !manual) return;
    if (!s.syncUrl.trim()) {
      if (manual) new Notice(t('Проверьте адрес и токен'));
      return;
    }
    if (this.busy) return;
    this.busy = true;
    // события от наших же записей не должны порождать новый обмен
    this.plugin.markInternal(15000);
    try {
      const counts = await this.syncAll();
      this.plugin.lastSyncAt = Date.now();
      await this.plugin.saveAll();
      const total =
        counts.uploaded + counts.downloaded + counts.deletedLocal + counts.deletedRemote;
      console.log(
        `[pCRM] обмен: выгружено ${counts.uploaded}, скачано ${counts.downloaded}, ` +
          `удалено локально ${counts.deletedLocal}, удалено на сервере ${counts.deletedRemote}`,
      );
      if (manual) new Notice(total > 0 ? t('Синхронизация выполнена') : t('Нет изменений'));
    } catch (e) {
      console.error('[pCRM] синхронизация не удалась:', e);
      if (manual) new Notice(t('Синхронизация не удалась'));
    } finally {
      this.busy = false;
    }
  }

  /** Один обмен: сравнение хранилища и сервера по журналу штампов.
   *  Конфликт одновременных правок решается в пользу более свежей версии. */
  private async syncAll(): Promise<SyncCounts> {
    const s = this.plugin.settings;
    const vault = this.plugin.app.vault;
    const journal = this.plugin.fileStamps;
    const counts: SyncCounts = { uploaded: 0, downloaded: 0, deletedLocal: 0, deletedRemote: 0 };

    const localFiles = vault.getFiles().filter((f) => this.isSyncedPath(f.path));
    const remote = await this.listRemote();
    const remoteMap = new Map(remote.filter((r) => !r.dir).map((r) => [r.path, r]));
    const localMap = new Map(localFiles.map((f) => [f.path, f]));

    // локальные файлы → сервер
    for (const f of localFiles) {
      const stamp = journal[f.path] ?? null;
      const r = remoteMap.get(f.path) ?? null;
      if (!r) {
        if (stamp && s.syncTwoWayDelete) {
          // файла на сервере нет — удалили там, удаляем и здесь
          await this.deleteLocal(f.path);
          counts.deletedLocal++;
          delete journal[f.path];
        } else {
          await this.upload(f);
          counts.uploaded++;
          journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
        }
        continue;
      }
      const localChanged = stamp ? Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON : true;
      const remoteChanged = stamp ? r.mtime > stamp.mtime + MTIME_EPSILON : true;
      if (!localChanged && !remoteChanged) continue;
      if (!localChanged && remoteChanged) {
        await this.download(f.path, r);
        counts.downloaded++;
      } else if (localChanged && !remoteChanged) {
        await this.upload(f);
        counts.uploaded++;
      } else if (f.stat.size === r.size) {
        // содержимое совпадает — просто фиксируем штамп
        journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
      } else if (f.stat.mtime >= r.mtime) {
        await this.upload(f);
        counts.uploaded++;
      } else {
        await this.download(f.path, r);
        counts.downloaded++;
      }
    }

    // сервер → хранилище: то, чего здесь нет
    for (const r of remote) {
      if (r.dir) continue;
      if (localMap.has(r.path)) continue;
      const stamp = journal[r.path] ?? null;
      if (stamp && s.syncTwoWayDelete) {
        // файл удалён локально — удаляем и на сервере
        await this.deleteRemote(r.path);
        counts.deletedRemote++;
        delete journal[r.path];
      } else {
        await this.download(r.path, r);
        counts.downloaded++;
      }
    }

    return counts;
  }

  /** Выгружает файл на сервер и обновляет журнал. */
  private async upload(f: TFile): Promise<void> {
    const data = await this.plugin.app.vault.readBinary(f);
    await requestUrl({
      url: this.pathUrl(f.path),
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', ...this.authHeader() },
      body: data,
    });
  }

  /** Скачивает файл с сервера, создаёт недостающие папки, обновляет журнал. */
  private async download(path: string, r: RemoteEntry): Promise<void> {
    const vault = this.plugin.app.vault;
    const resp = await requestUrl({
      url: this.pathUrl(path),
      method: 'GET',
      headers: this.authHeader(),
    });
    const data = resp.arrayBuffer;
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir) await this.plugin.ensureFolder(dir);
    const existing = vault.getAbstractFileByPath(path);
    let file: TFile;
    if (existing instanceof TFile) {
      await vault.modifyBinary(existing, data);
      file = existing;
    } else {
      file = await vault.createBinary(path, data);
    }
    this.plugin.fileStamps[path] = { mtime: file.stat.mtime, size: file.stat.size };
    void r;
  }

  private async deleteLocal(path: string): Promise<void> {
    const item = this.plugin.app.vault.getAbstractFileByPath(path);
    if (item instanceof TFile) await this.plugin.app.vault.delete(item);
  }

  private async deleteRemote(path: string): Promise<void> {
    try {
      await requestUrl({ url: this.pathUrl(path), method: 'DELETE', headers: this.authHeader() });
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status !== 404) throw e; // файл уже удалён кем-то — не ошибка
    }
  }

  // ---------- WebDAV: обход и разбор ----------

  /** Рекурсивный обход корневой папки сервера. */
  private async listRemote(): Promise<RemoteEntry[]> {
    const out: RemoteEntry[] = [];
    const walk = async (dir: string): Promise<void> => {
      const entries = await this.propfind(dir);
      for (const e of entries) {
        if (e.dir) {
          if (!e.path.split('/').some((seg) => seg.startsWith('.'))) await walk(e.path);
        } else {
          out.push(e);
        }
      }
    };
    await walk('');
    return out;
  }

  /** PROPFIND Depth 1 по папке; при 404 папка создаётся и считается пустой. */
  private async propfind(relDir: string): Promise<RemoteEntry[]> {
    const url = this.pathUrl(relDir);
    let text = '';
    try {
      const resp = await requestUrl({
        url,
        method: 'PROPFIND',
        headers: { Depth: '1', 'Content-Type': 'application/xml', ...this.authHeader() },
        body: PROPFIND_BODY,
      });
      text = resp.text;
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 404) {
        try {
          await requestUrl({ url, method: 'MKCOL', headers: this.authHeader() });
        } catch {
          // некритично: возможно, папку создал параллельный обмен
        }
        return [];
      }
      throw e;
    }
    return this.parsePropfind(text, relDir);
  }

  private parsePropfind(xml: string, relDir: string): RemoteEntry[] {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const responses = Array.from(doc.getElementsByTagNameNS('DAV:', 'response'));
    const folder = decodeURIComponent(this.plugin.settings.syncFolder.trim())
      .replace(/^\/+|\/+$/g, '')
      .toLowerCase();
    const out: RemoteEntry[] = [];
    for (const resp of responses) {
      const href = decodeURIComponent(
        (resp.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent ?? '').trim(),
      );
      const pathOnly = href.startsWith('http') ? new URL(href).pathname : href;
      let p = pathOnly.replace(/^\/+/, '');
      const isDir = resp.getElementsByTagNameNS('DAV:', 'collection').length > 0;
      const mtime =
        Date.parse(
          (resp.getElementsByTagNameNS('DAV:', 'getlastmodified')[0]?.textContent ?? '').trim(),
        ) || 0;
      const size =
        Number(
          (resp.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent ?? '').trim(),
        ) || 0;
      if (isDir && p.endsWith('/')) p = p.slice(0, -1);
      if (folder && p.toLowerCase() === folder) continue; // сама корневая папка
      if (folder && p.toLowerCase().startsWith(folder + '/')) {
        p = p.slice(folder.length + 1);
      }
      if (!p || p === relDir) continue;
      out.push({ path: p, dir: isDir, mtime, size });
    }
    return out;
  }

  // ---------- WebDAV: адреса и авторизация ----------

  private folderUrl(): string {
    const base = this.plugin.settings.syncUrl.trim().replace(/\/+$/, '');
    const folder = this.plugin.settings.syncFolder.trim().replace(/^\/+|\/+$/g, '');
    return folder ? `${base}/${encodeURIComponent(folder)}` : base;
  }

  private pathUrl(relPath: string): string {
    const base = this.folderUrl();
    const encoded = relPath
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return encoded ? `${base}/${encoded}` : base;
  }

  private authHeader(): Record<string, string> {
    const { syncUser, syncPassword } = this.plugin.settings;
    if (!syncUser && !syncPassword) return {};
    const bytes = new TextEncoder().encode(`${syncUser}:${syncPassword}`);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return { Authorization: `Basic ${btoa(bin)}` };
  }
}
