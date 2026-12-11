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

/** Декодирует путь посегментно: кириллица в href приходит процент-кодом
 *  (а иногда уже раскодированной) — посегментное декодирование безопасно
 *  в обоих случаях. */
function decodeSegments(path: string): string {
  return path
    .split('/')
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    })
    .join('/');
}

/** Синхронизация хранилища с WebDAV-сервером.
 *  Переносятся все папки и файлы, кроме служебных данных Obsidian
 *  (правило isSyncedPath). Журнал штампов хранится в fileStamps плагина
 *  и сохраняется вместе с настройками через saveAll(). */
export class SyncService {
  private plugin: PcrmPlugin;
  private intervalTimer: number | null = null;
  private debounceTimer: number | null = null;
  private busy = false;
  private lastErrorNotice = '';
  private progressNotice: Notice | null = null;
  /** Папки, проверенные/созданные на сервере за текущий обмен (кеш MKCOL). */
  private remoteDirs = new Set<string>();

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
      if (s.syncEnabled && this.ready()) void this.syncNow(false);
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
    if (!this.ready()) {
      new Notice(t(this.readyHint()));
      return;
    }
    const url = this.pathUrl('');
    try {
      await requestUrl({
        url,
        method: 'PROPFIND',
        headers: { Depth: '0', 'Content-Type': 'application/xml', ...this.authHeader() },
        body: PROPFIND_BODY,
      });
      new Notice(t('Соединение установлено'));
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 404) {
        // корневой папки нет: создаём и считаем проверку успешной
        try {
          await requestUrl({ url, method: 'MKCOL', headers: this.authHeader() });
          new Notice(t('Соединение установлено; папка на сервере создана'));
        } catch (e2) {
          // 405 от MKCOL означает «метод не поддерживается», обычно папка уже существует
          const st = (e2 as { status?: number })?.status ?? 0;
          new Notice(st === 405 ? t('Соединение установлено; папка уже существует') : t('Сервер недоступен'));
        }
        return;
      }
      if (status === 405) new Notice(t('Похоже, это не WebDAV-адрес'));
      else if (status === 401 || status === 403) new Notice(t('Проверьте адрес и токен'));
      else new Notice(t('Сервер недоступен'));
    }
  }

  // ---------- Обмен ----------

  async syncNow(manual: boolean, mode: 'both' | 'down' | 'up' = 'both'): Promise<void> {
    const s = this.plugin.settings;
    if (!s.syncEnabled && !manual) return;
    if (!this.ready()) {
      if (manual) new Notice(t(this.readyHint()));
      return;
    }
    if (this.busy) {
      if (manual) new Notice(t('Синхронизация уже выполняется'));
      return;
    }
    this.busy = true;
    // события от наших же записей не должны порождать новый обмен
    this.plugin.markInternal(15000);
    if (manual) this.progressNotice = new Notice(t('Синхронизирую…'), 0);
    try {
      const { counts, errors } = await this.syncAll(mode);
      this.plugin.lastSyncAt = Date.now();
      await this.plugin.saveAll();
      const total =
        counts.uploaded + counts.downloaded + counts.deletedLocal + counts.deletedRemote;
      console.log(
        `[pCRM] обмен (${mode}): выгружено ${counts.uploaded}, скачано ${counts.downloaded}, ` +
          `удалено локально ${counts.deletedLocal}, удалено на сервере ${counts.deletedRemote}` +
          (errors.length ? `, с ошибками: ${errors.length}` : ''),
      );
      this.lastErrorNotice = '';
      if (manual) {
        if (errors.length > 0) {
          // сбой на отдельных файлах не отменяет перенос остальных:
          // показываем до трёх путей и общий счётчик
          const tail = errors.length > 3 ? ` — ${t('И ещё: %1').replace('%1', String(errors.length - 3))}` : '';
          new Notice(
            `${t('Синхронизация завершена с ошибками')}\n${errors.slice(0, 3).join('\n')}${tail}`,
            10000,
          );
        } else {
          new Notice(total > 0 ? t('Синхронизация выполнена') : t('Нет изменений'));
        }
      }
    } catch (e) {
      console.error('[pCRM] синхронизация не удалась:', e);
      const status = (e as { status?: number })?.status ?? 0;
      const msg = `${t('Синхронизация не удалась')}: ${this.statusHint(status)}`;
      if (manual) {
        this.lastErrorNotice = '';
        new Notice(msg);
      } else if (this.lastErrorNotice !== msg) {
        // автосинк повторяется каждые несколько минут: одну и ту же ошибку показываем один раз
        this.lastErrorNotice = msg;
        new Notice(msg);
      }
    } finally {
      this.busy = false;
      if (this.progressNotice) {
        this.progressNotice.hide();
        this.progressNotice = null;
      }
    }
  }

  /** Односторонний обмен: сервер → хранилище. */
  async syncFromServer(): Promise<void> {
    await this.syncNow(true, 'down');
  }

  /** Односторонний обмен: хранилище → сервер. */
  async syncToServer(): Promise<void> {
    await this.syncNow(true, 'up');
  }

  /** Один обмен: сравнение хранилища и сервера по журналу штампов.
   *  Конфликт одновременных правок решается в пользу более свежей версии.
   *  Сбой на отдельном файле не прерывает обмен: ошибки собираются и
   *  показываются в итоговом уведомлении. */
  private async syncAll(
    mode: 'both' | 'down' | 'up' = 'both',
  ): Promise<{ counts: SyncCounts; errors: string[] }> {
    const s = this.plugin.settings;
    const vault = this.plugin.app.vault;
    const journal = this.plugin.fileStamps;
    const counts: SyncCounts = { uploaded: 0, downloaded: 0, deletedLocal: 0, deletedRemote: 0 };
    const errors: string[] = [];
    this.remoteDirs.clear();

    const localFiles = vault.getFiles().filter((f) => this.isSyncedPath(f.path));
    const remote = await this.listRemote();
    const remoteMap = new Map(remote.filter((r) => !r.dir).map((r) => [r.path, r]));
    const localMap = new Map(localFiles.map((f) => [f.path, f]));

    /** Один файл обрабатывается независимо: сбой на нём не прерывает обмен. */
    const guarded = async (path: string, fn: () => Promise<void>): Promise<void> => {
      try {
        await fn();
      } catch (e) {
        const status = (e as { status?: number })?.status ?? 0;
        errors.push(status ? `${path} (${status})` : path);
        console.error(`[pCRM] файл не перенесён: ${path}`, e);
      }
    };

    // локальные файлы → сервер
    for (const f of localFiles) {
      const stamp = journal[f.path] ?? null;
      const r = remoteMap.get(f.path) ?? null;
      if (!r) {
        if (mode === 'down') continue;
        if (stamp && s.syncTwoWayDelete) {
          // файла на сервере нет — возможно, удалили там; свежие локальные правки защищены
          const localChanged = Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON;
          if (localChanged) {
            await guarded(f.path, async () => {
              await this.upload(f);
              counts.uploaded++;
              journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
            });
          } else {
            // листинг файла не показал, но он может быть на сервере:
            // перепроверяем напрямую, чтобы не потерять копию
            if (await this.remoteFileExists(f.path)) {
              await guarded(f.path, async () => {
                if (await this.download(f.path, { path: f.path, dir: false, mtime: 0, size: 0 }))
                  counts.downloaded++;
              });
            } else {
              await guarded(f.path, async () => {
                await this.deleteLocal(f.path);
                counts.deletedLocal++;
                delete journal[f.path];
              });
            }
          }
        } else {
          await guarded(f.path, async () => {
            await this.upload(f);
            counts.uploaded++;
            journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
          });
        }
        continue;
      }
      const localChanged = stamp ? Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON : true;
      const remoteChanged = stamp ? r.mtime > stamp.mtime + MTIME_EPSILON : true;
      if (!localChanged && !remoteChanged) continue;
      if (mode === 'up') {
        // выгрузка: локальные файлы перезаписывают сервер
        await guarded(f.path, async () => {
          await this.upload(f);
          counts.uploaded++;
          journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
        });
      } else if (mode === 'down') {
        // загрузка: сервер перезаписывает локальные файлы
        await guarded(f.path, async () => {
          if (await this.download(f.path, r)) counts.downloaded++;
        });
      } else if (!localChanged && remoteChanged) {
        await guarded(f.path, async () => {
          if (await this.download(f.path, r)) counts.downloaded++;
        });
      } else if (localChanged && !remoteChanged) {
        await guarded(f.path, async () => {
          await this.upload(f);
          counts.uploaded++;
          journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
        });
      } else if (f.stat.size === r.size) {
        // содержимое совпадает — просто фиксируем штамп
        journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
      } else if (f.stat.mtime >= r.mtime) {
        await guarded(f.path, async () => {
          await this.upload(f);
          counts.uploaded++;
          journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
        });
      } else {
        await guarded(f.path, async () => {
          if (await this.download(f.path, r)) counts.downloaded++;
        });
      }
    }

    // сервер → хранилище: то, чего здесь нет
    for (const r of remote) {
      if (r.dir) continue;
      if (localMap.has(r.path)) continue;
      if (mode === 'up') continue;
      const stamp = journal[r.path] ?? null;
      if (mode === 'down') {
        // загрузка: всё, что есть на сервере, приезжает вниз
        await guarded(r.path, async () => {
          if (await this.download(r.path, r)) counts.downloaded++;
        });
        continue;
      }
      if (stamp && s.syncTwoWayDelete) {
        if (r.mtime > stamp.mtime + MTIME_EPSILON) {
          // серверная копия изменилась после последнего обмена — сохраняем, не удаляем
          await guarded(r.path, async () => {
            if (await this.download(r.path, r)) counts.downloaded++;
          });
        } else {
          await guarded(r.path, async () => {
            await this.deleteRemote(r.path);
            counts.deletedRemote++;
            delete journal[r.path];
          });
        }
      } else {
        await guarded(r.path, async () => {
          if (await this.download(r.path, r)) counts.downloaded++;
        });
      }
    }

    return { counts, errors };
  }

  /** Выгружает файл на сервер и обновляет журнал. */
  private async upload(f: TFile): Promise<void> {
    this.reportProgress('Выгружаю: %1', f.path);
    // PUT в несуществующую папку даёт 409 — перед выгрузкой создаём
    // недостающие родительские папки, чтобы структура переносилась
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    await this.ensureRemoteDir(dir);
    const data = await this.plugin.app.vault.readBinary(f);
    await requestUrl({
      url: this.pathUrl(f.path),
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', ...this.authHeader() },
      body: data,
    });
  }

  /** Скачивает файл с сервера, создаёт недостающие папки, обновляет журнал. */
  private async download(path: string, r: RemoteEntry): Promise<boolean> {
    this.reportProgress('Скачиваю: %1', path);
    const vault = this.plugin.app.vault;
    let resp: Awaited<ReturnType<typeof requestUrl>> | null = null;
    try {
      resp = await requestUrl({
        url: this.pathUrl(path),
        method: 'GET',
        headers: this.authHeader(),
      });
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 404) return false; // файл исчез между обходом и скачиванием
      throw e;
    }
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
    return true;
  }

  private async deleteLocal(path: string): Promise<void> {
    this.reportProgress('Удаляю: %1', path);
    const item = this.plugin.app.vault.getAbstractFileByPath(path);
    if (item instanceof TFile) await this.plugin.app.vault.delete(item);
  }

  private async deleteRemote(path: string): Promise<void> {
    this.reportProgress('Удаляю: %1', path);
    try {
      await requestUrl({ url: this.pathUrl(path), method: 'DELETE', headers: this.authHeader() });
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status !== 404) throw e; // файл уже удалён кем-то — не ошибка
    }
  }

  /** Создаёт цепочку недостающих родительских папок на сервере (MKCOL по
   *  уровням). 405 — папка уже существует, 301 — перенаправление на папку
   *  со слешем: оба ответа не считаются ошибкой. */
  private async ensureRemoteDir(relDir: string): Promise<void> {
    if (!relDir) return;
    const parts = relDir.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (this.remoteDirs.has(cur)) continue;
      try {
        await requestUrl({ url: this.pathUrl(cur), method: 'MKCOL', headers: this.authHeader() });
      } catch (e) {
        const status = (e as { status?: number })?.status ?? 0;
        if (status !== 405 && status !== 301) throw e;
      }
      this.remoteDirs.add(cur);
    }
  }

  /** Проверка напрямую, что файл есть на сервере: листинг может быть
   *  неполным, а удаление локальной копии необратимо. */
  private async remoteFileExists(path: string): Promise<boolean> {
    try {
      await requestUrl({ url: this.pathUrl(path), method: 'HEAD', headers: this.authHeader() });
      return true;
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 404) return false;
      // сервер не отвечает — перестраховка: файл считается существующим
      return true;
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
      if (status === 404) return []; // папки нет — считать пустой, создавать не нужно
      throw e;
    }
    return this.parsePropfind(text, relDir);
  }

  /** Имя корневой папки синхронизации: декодированное, без слешей, нижний регистр. */
  private syncFolderRel(): string {
    return decodeSegments(this.plugin.settings.syncFolder.trim())
      .replace(/^\/+|\/+$/g, '')
      .toLowerCase();
  }

  private parsePropfind(xml: string, relDir: string): RemoteEntry[] {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const responses = Array.from(doc.getElementsByTagNameNS('DAV:', 'response'));
    const out: RemoteEntry[] = [];

    // Серверная база (путь до корня синхронизации) вычисляется от адреса
    // запрошенной папки: href у разных сервисов приходит от корня сервера
    // (Nextcloud — /remote.php/dav/files/имя/…, у Яндекс Диска свой префикс),
    // поэтому совпадение по имени папки из настроек ненадёжно и давало 404.
    const requested = new URL(this.pathUrl(relDir)).pathname.replace(/\/+$/, '');
    const suffix = relDir ? '/' + decodeSegments(relDir) : '';
    const serverBase = requested.endsWith(suffix)
      ? requested.slice(0, requested.length - suffix.length)
      : requested;
    const folder = this.syncFolderRel();

    for (const resp of responses) {
      const href = (resp.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent ?? '').trim();
      if (!href) continue;
      const isDir =
        resp.getElementsByTagNameNS('DAV:', 'collection').length > 0 || href.endsWith('/');
      const mtime =
        Date.parse(
          (resp.getElementsByTagNameNS('DAV:', 'getlastmodified')[0]?.textContent ?? '').trim(),
        ) || 0;
      const size =
        Number(
          (resp.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent ?? '').trim(),
        ) || 0;
      const serverPath = decodeSegments(
        /^https?:\/\//i.test(href) ? new URL(href).pathname : href,
      ).replace(/\/+$/, '');
      // относительный путь: отрезаем серверную базу
      let p = serverPath.startsWith(serverBase)
        ? serverPath.slice(serverBase.length).replace(/^\/+/, '')
        : serverPath.replace(/^\/+/, '');
      if (folder && p.toLowerCase() === folder) continue; // сама корневая папка
      if (folder && p.toLowerCase().startsWith(folder + '/')) p = p.slice(folder.length + 1);
      if (!p || p === relDir) continue;
      out.push({ path: p, dir: isDir, mtime, size });
    }
    return out;
  }

  // ---------- WebDAV: адреса и авторизация ----------

  /** Базовый WebDAV-адрес по выбранному сервису. */
  private baseUrl(): string {
    const s = this.plugin.settings;
    if (s.syncProvider === 'yadisk') return 'https://webdav.yandex.ru';
    if (s.syncProvider === 'nextcloud') {
      const server = s.syncServer.trim().replace(/\/+$/, '');
      const user = encodeURIComponent(s.syncUser.trim());
      return user ? `${server}/remote.php/dav/files/${user}` : server;
    }
    return s.syncUrl.trim().replace(/\/+$/, '');
  }

  /** Синхронизация возможна, если для выбранного сервиса хватает данных. */
  ready(): boolean {
    const s = this.plugin.settings;
    if (s.syncProvider === 'yadisk') return s.syncPassword.trim().length > 0;
    if (s.syncProvider === 'nextcloud')
      return s.syncServer.trim().length > 0 && s.syncUser.trim().length > 0;
    return s.syncUrl.trim().length > 0;
  }

  /** Подсказка о том, чего не хватает выбранному сервису. */
  readyHint(): string {
    const s = this.plugin.settings;
    if (s.syncProvider === 'yadisk') return 'Заполните пароль приложения';
    if (s.syncProvider === 'nextcloud') return 'Заполните адрес сервера и имя пользователя';
    return 'Заполните адрес сервера';
  }

  /** Человекочитаемая расшифровка кода ответа сервера. */
  private statusHint(status: number): string {
    if (status === 405) return t('Похоже, это не WebDAV-адрес');
    if (status === 401 || status === 403) return t('Проверьте адрес и токен');
    if (status >= 500) return t('Ошибка сервера');
    if (status === 0) return t('Сервер недоступен');
    return t('Сервер недоступен');
  }

  /** Показывает прогресс текущего обмена, если окно создано. */
  private reportProgress(template: string, arg = ''): void {
    if (this.progressNotice) {
      this.progressNotice.setMessage(t(template).replace('%1', arg));
    }
  }

  private folderUrl(): string {
    const base = this.baseUrl();
    const folder = this.plugin.settings.syncFolder.trim().replace(/^\/+|\/+$/g, '');
    if (!folder) return base;
    // кодируем по сегментам: «Приложения/pCRM» не должно превращаться в «%2F»
    const encoded = folder
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${base}/${encoded}`;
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
