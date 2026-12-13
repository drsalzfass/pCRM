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

interface SyncResult {
  counts: SyncCounts;
  errors: string[];
  /** Папки сервера, пропущенные из-за лимита обхода. */
  skippedDirs: number;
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

/** Предохранитель обхода: сколько папок сервера максимум берём за один обмен. */
const MAX_DIRS = 2000;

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
  /** Идёт фоновый (не ручной) обмен — уведомления ведём иначе. */
  private bgActive = false;
  /** Кеш папок, созданных на сервере за текущий обмен. */
  private dirCache = new Set<string>();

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
    const bg = !manual;
    this.bgActive = bg;
    this.dirCache.clear();
    // события от наших же записей не должны порождать новый обмен
    this.plugin.markInternal(15000);
    if (manual) this.progressNotice = new Notice(t('Синхронизирую…'), 0);
    try {
      const result = await this.syncAll(mode);
      this.plugin.lastSyncAt = Date.now();
      await this.plugin.saveAll();
      const counts = result.counts;
      const total =
        counts.uploaded + counts.downloaded + counts.deletedLocal + counts.deletedRemote;
      console.log(
        `[pCRM] обмен (${mode}): выгружено ${counts.uploaded}, скачано ${counts.downloaded}, ` +
          `удалено локально ${counts.deletedLocal}, удалено на сервере ${counts.deletedRemote}`,
      );
      this.lastErrorNotice = '';
      if (result.errors.length > 0) {
        // обмен прошёл частично: ошибки показываем списком, полная картина — в консоли
        console.error('[pCRM] ошибки обмена:', result.errors);
        const shown = result.errors.slice(0, 5).join('\n');
        const tail = result.errors.length > 5 ? `\n… (+${result.errors.length - 5})` : '';
        new Notice(`${t('Синхронизация завершена с ошибками')}\n${shown}${tail}`);
      } else if (manual) {
        new Notice(total > 0 ? t('Синхронизация выполнена') : t('Нет изменений'));
      } else if (total > 0) {
        // фоновый обмен с изменениями: итог только по ненулевым счётчикам
        new Notice(`${t('Фоновая синхронизация завершена')}:\n${this.bgSummary(counts)}`);
      }
      if (result.skippedDirs > 0) {
        // лимит обхода — не ошибка обмена, но файлы выпали из сравнения:
        // пользователь должен об этом знать
        console.warn(`[pCRM] достигнут лимит обхода папок: пропущено ${result.skippedDirs}`);
        new Notice(
          t('Достигнут лимит обхода папок (%1): пропущено %2. Часть файлов не перенесена')
            .replace('%1', String(MAX_DIRS))
            .replace('%2', String(result.skippedDirs)),
        );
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
      this.bgActive = false;
      if (this.progressNotice) {
        this.progressNotice.hide();
        this.progressNotice = null;
      }
    }
  }

  /** Краткая сводка фонового обмена: только ненулевые счётчики. */
  private bgSummary(counts: {
    uploaded: number;
    downloaded: number;
    deletedLocal: number;
    deletedRemote: number;
  }): string {
    const parts: string[] = [];
    if (counts.uploaded) parts.push(`${t('Выгружено')}: ${counts.uploaded}`);
    if (counts.downloaded) parts.push(`${t('Скачано')}: ${counts.downloaded}`);
    if (counts.deletedLocal) parts.push(`${t('Удалено локально')}: ${counts.deletedLocal}`);
    if (counts.deletedRemote) parts.push(`${t('Удалено на сервере')}: ${counts.deletedRemote}`);
    return parts.join(', ');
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
   *  Сбой на одном файле не прерывает обмен: ошибки собираются в итог. */
  private async syncAll(mode: 'both' | 'down' | 'up' = 'both'): Promise<SyncResult> {
    const s = this.plugin.settings;
    const vault = this.plugin.app.vault;
    const journal = this.plugin.fileStamps;
    const counts: SyncCounts = { uploaded: 0, downloaded: 0, deletedLocal: 0, deletedRemote: 0 };
    const errors: string[] = [];

    const localFiles = vault.getFiles().filter((f) => this.isSyncedPath(f.path));
    const scan = await this.listRemote();
    errors.push(...scan.errors);
    const remoteMap = new Map(scan.files.map((r) => [r.path, r]));
    const localMap = new Map(localFiles.map((f) => [f.path, f]));

    // локальные файлы → сервер
    for (const f of localFiles) {
      try {
        const stamp = journal[f.path] ?? null;
        const r = remoteMap.get(f.path) ?? null;
        if (!r) {
          if (mode === 'down') continue;
          if (mode === 'both' && stamp && s.syncTwoWayDelete) {
            // файла на сервере нет — удалили там; свежие локальные правки защищены
            const localChanged = Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON;
            if (localChanged) {
              await this.upload(f);
              counts.uploaded++;
            } else {
              await this.deleteLocal(f.path);
              counts.deletedLocal++;
              delete journal[f.path];
            }
          } else {
            await this.upload(f);
            counts.uploaded++;
          }
          continue;
        }
        const localChanged = stamp ? Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON : true;
        const remoteChanged = stamp ? r.mtime > stamp.mtime + MTIME_EPSILON : true;
        if (!localChanged && !remoteChanged) continue;
        if (mode === 'up') {
          // выгрузка: локальные файлы перезаписывают сервер
          await this.upload(f);
          counts.uploaded++;
        } else if (mode === 'down') {
          // загрузка: сервер перезаписывает локальные файлы
          await this.download(f.path, r);
          counts.downloaded++;
        } else if (!localChanged && remoteChanged) {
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
      } catch (e) {
        errors.push(`${f.path}: ${this.errText(e)}`);
      }
    }

    // сервер → хранилище: то, чего здесь нет
    for (const r of scan.files) {
      if (r.dir) continue;
      if (localMap.has(r.path)) continue;
      if (mode === 'up') continue;
      try {
        const stamp = journal[r.path] ?? null;
        if (mode === 'down') {
          // односторонняя загрузка: сервер — источник истины
          await this.download(r.path, r);
          counts.downloaded++;
        } else if (stamp && s.syncTwoWayDelete) {
          // файл удалён локально; копия на сервере, обновлённая после
          // последнего обмена, скачивается вместо удаления
          const serverFresh = r.mtime > stamp.mtime + MTIME_EPSILON;
          if (serverFresh) {
            await this.download(r.path, r);
            counts.downloaded++;
          } else {
            await this.deleteRemote(r.path);
            counts.deletedRemote++;
            delete journal[r.path];
          }
        } else {
          await this.download(r.path, r);
          counts.downloaded++;
        }
      } catch (e) {
        errors.push(`${r.path}: ${this.errText(e)}`);
      }
    }

    return { counts, errors, skippedDirs: scan.skippedDirs };
  }

  // ---------- Действия с файлами ----------

  /** Выгружает файл на сервер: сначала создаёт родительские папки
   *  (PUT в несуществующую папку серверы отвергают с 409), затем обновляет
   *  журнал штампов. */
  private async upload(f: TFile): Promise<void> {
    this.reportProgress('Выгружаю: %1', f.path);
    const data = await this.plugin.app.vault.readBinary(f);
    await this.ensureRemoteDir(f.path);
    await requestUrl({
      url: this.pathUrl(f.path),
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', ...this.authHeader() },
      body: data,
    });
    this.plugin.fileStamps[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
  }

  /** Создаёт все недостающие родительские папки файла на сервере: MKCOL
   *  создаёт по одному уровню за раз. 405 означает «папка уже существует»,
   *  301 — сервер сам поправил адрес. Кеш живёт в рамках одного обмена. */
  private async ensureRemoteDir(relPath: string): Promise<void> {
    const parts = relPath.split('/').filter(Boolean).slice(0, -1);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (this.dirCache.has(cur)) continue;
      try {
        await requestUrl({ url: this.pathUrl(cur), method: 'MKCOL', headers: this.authHeader() });
      } catch (e) {
        const status = (e as { status?: number })?.status ?? 0;
        if (status !== 405 && status !== 301) throw e;
      }
      this.dirCache.add(cur);
    }
  }

  /** Скачивает файл с сервера: создаёт локальные папки (без них запись
   *  невозможна) и обновляет журнал штампов. */
  private async download(path: string, r: RemoteEntry): Promise<void> {
    this.reportProgress('Скачиваю: %1', path);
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

  // ---------- WebDAV: обход и разбор ----------

  /** Рекурсивный обход папки синхронизации: очередь папок вместо глубокой
   *  рекурсии, защита от петель и лимит. Сбой на одной ветке не прерывает
   *  обход — ошибка попадает в итоговое уведомление. */
  private async listRemote(): Promise<{ files: RemoteEntry[]; errors: string[]; skippedDirs: number }> {
    const files: RemoteEntry[] = [];
    const errors: string[] = [];
    let skippedDirs = 0;
    const queue: string[] = [''];
    const visited = new Set<string>(['']);
    while (queue.length > 0) {
      const dir = queue.shift() as string;
      let entries: RemoteEntry[];
      try {
        entries = await this.propfind(dir);
      } catch (e) {
        if (dir === '') throw e; // корень недоступен — обмен невозможен
        errors.push(`${t('Папка недоступна: %1').replace('%1', dir)}: ${this.errText(e)}`);
        continue;
      }
      for (const e of entries) {
        if (e.dir) {
          if (!visited.has(e.path)) {
            if (visited.size < MAX_DIRS) {
              visited.add(e.path);
              queue.push(e.path);
            } else {
              skippedDirs++;
            }
          }
        } else {
          files.push(e);
        }
      }
    }
    console.log(
      `[pCRM] обход сервера: папок ${visited.size}, файлов ${files.length}` +
        (skippedDirs > 0 ? `, пропущено по лимиту ${skippedDirs}` : ''),
    );
    return { files, errors, skippedDirs };
  }

  /** PROPFIND Depth 1 по папке. 404 для корня означает «папки ещё нет» —
   *  она создаётся и считается пустой. 404 вложенной папки просто
   *  пропускается: фантомные папки больше не создаются. */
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
        if (relDir !== '') return [];
        try {
          await requestUrl({ url, method: 'MKCOL', headers: this.authHeader() });
        } catch {
          // некритично: возможно, папку создал параллельный обмен
        }
        return [];
      }
      throw e;
    }
    return this.parsePropfind(text, relDir, url);
  }

  /** Достаёт блоки response из ответа сервера регулярным выражением:
   *  «почти-XML» от разных серверов строгий парсер молча даёт пусто. */
  private responseBlocks(xml: string): string[] {
    return Array.from(
      xml.matchAll(/<(?:[\w.-]+:)?response\b[\s\S]*?<\/(?:[\w.-]+:)?response>/g),
    ).map((m) => m[0]);
  }

  /** Значение тега внутри блока ответа: первый уровень вложенности. */
  private tagValue(block: string, tag: string): string {
    const m = new RegExp(`<(?:[\\w.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/`, 'i').exec(block);
    return m ? m[1] : '';
  }

  /** Разбирает ответ PROPFIND. Путь каждого элемента строится от адреса
   *  запрошенной папки и дополняется путём самой папки — так путь всегда
   *  остаётся полным на любой глубине и для любого сервиса. Разбор не
   *  бросает исключений: повреждённая запись пропускается. */
  private parsePropfind(xml: string, relDir: string, requestedUrl: string): RemoteEntry[] {
    const out: RemoteEntry[] = [];
    const blocks = this.responseBlocks(xml);
    const reqPath = this.decSegments(this.urlPath(requestedUrl)).replace(/\/+$/, '');
    for (const block of blocks) {
      try {
        let href = this.tagValue(block, 'href').trim();
        if (!href) continue;
        if (/^https?:\/\//i.test(href)) {
          try {
            href = new URL(href).pathname;
          } catch {
            // берём как есть
          }
        }
        if (!href.startsWith('/')) href = `${reqPath}/${href}`;
        const hasCollection = /<[^>]*collection[\s/>]/i.test(block) && /resourcetype/i.test(block);
        const isDir = hasCollection || href.endsWith('/');
        const mtime = Date.parse(this.tagValue(block, 'getlastmodified').trim()) || 0;
        const size = Number(this.tagValue(block, 'getcontentlength').trim()) || 0;

        const p = this.decSegments(href).replace(/\/+$/, '');
        if (p === reqPath) continue; // сама запрошенная папка
        let rel: string;
        if (p.startsWith(reqPath + '/')) {
          // путь внутри запрошенной папки: дополняем путём самой папки
          rel = relDir ? `${relDir}/${p.slice(reqPath.length + 1)}` : p.slice(reqPath.length + 1);
        } else {
          // запасной вариант: путь после корневой папки синхронизации
          const folder = this.plugin.settings.syncFolder.trim().replace(/^\/+|\/+$/g, '');
          const idx = p.toLowerCase().indexOf(`/${folder.toLowerCase()}/`);
          if (idx < 0) continue; // не внутри синхронизации
          rel = p.slice(idx + folder.length + 2);
        }
        if (!rel) continue;
        if (rel.split('/').some((seg) => seg.startsWith('.'))) continue;
        out.push({ path: rel, dir: isDir, mtime, size });
      } catch {
        // повреждённая запись не должна рушить весь обход
      }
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
    return t('Сервер недоступен');
  }

  /** Адрес корневой папки синхронизации. Имя папки кодируется по сегментам:
   *  «Приложения/pCRM» не должно превращаться в «Приложения%2FpCRM». */
  private folderUrl(): string {
    const base = this.baseUrl();
    const folder = this.plugin.settings.syncFolder.trim().replace(/^\/+|\/+$/g, '');
    return folder ? `${base}/${this.encSegments(folder)}` : base;
  }

  /** Адрес файла или папки внутри корня синхронизации. */
  private pathUrl(relPath: string): string {
    const base = this.folderUrl();
    const encoded = this.encSegments(relPath);
    return encoded ? `${base}/${encoded}` : base;
  }

  private encSegments(path: string): string {
    return path
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  /** Посегментное декодирование: сегмент с повреждённым «%» не рушит путь. */
  private decSegments(path: string): string {
    return path
      .replace(/%2f/gi, '/')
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

  private urlPath(url: string): string {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  }

  private authHeader(): Record<string, string> {
    const { syncUser, syncPassword } = this.plugin.settings;
    if (!syncUser && !syncPassword) return {};
    const bytes = new TextEncoder().encode(`${syncUser}:${syncPassword}`);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return { Authorization: `Basic ${btoa(bin)}` };
  }

  /** Краткое описание ошибки для списка в уведомлении. */
  private errText(e: unknown): string {
    const err = e as { status?: number; message?: string };
    if (err?.status) return String(err.status);
    return err?.message || 'unknown error';
  }

  /** Обновляет окно прогресса живым текстом, если оно создано. */
  private reportProgress(template: string, arg = ''): void {
    if (this.bgActive && !this.progressNotice) {
      // фоновый обмен: окно создаём лениво, при первом реальном изменении —
      // пустой обмен проходит без уведомлений
      this.progressNotice = new Notice(t('Фоновая синхронизация…'), 0);
    }
    if (this.progressNotice) {
      this.progressNotice.setMessage(t(template).replace('%1', arg));
    }
  }
}
