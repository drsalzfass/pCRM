import { Notice, requestUrl, TAbstractFile, TFile, TFolder } from 'obsidian';
import type PcrmPlugin from '../main';
import { t } from '../i18n';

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
  /** Файлы с разошедшимися версиями; проигравшая сохранена рядом. */
  conflicts: number;
}

interface SyncResult {
  counts: SyncCounts;
  errors: string[];
  /** Пути файлов с конфликтом версий. */
  conflictPaths: string[];
  /** Папки сервера, пропущенные из-за лимита обхода. */
  skippedDirs: number;
  /** Действующий лимит обхода папок. */
  limit: number;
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

/** Предохранитель обхода: стандартный и предельный предел папок за обмен.
 *  Значение настраивается (syncMaxDirs), но всегда зажимается в диапазон. */
const MAX_DIRS_DEFAULT = 2000;
const MAX_DIRS_FLOOR = 100;
const MAX_DIRS_CEILING = 100000;

/** Параллельные сетевые операции обмена: скромно, чтобы не душить сервер. */
const SYNC_CONCURRENCY = 4;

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
  /** Кеш последнего полного обхода сервера: обмены в пределах TTL не ходят
   *  по серверу целиком; кеш обновляется выгрузками и удалениями. */
  private remoteCache: Map<string, RemoteEntry> | null = null;
  private remoteCacheAt = 0;
  private static readonly REMOTE_CACHE_TTL = 60000;

  /** Действующий лимит обхода: из настроек, всегда в допустимом диапазоне. */
  private maxDirs(): number {
    const n = Math.round(Number(this.plugin.settings.syncMaxDirs));
    if (!Number.isFinite(n) || n < MAX_DIRS_FLOOR) return MAX_DIRS_DEFAULT;
    return Math.min(n, MAX_DIRS_CEILING);
  }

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
      const hint = t(this.readyHint());
      this.plugin.syncStatus = { ok: false, message: hint };
      new Notice(hint);
      return;
    }
    const url = this.pathUrl('');
    // результат остаётся в настройках как постоянная строка статуса
    const okMsg = (m: string): void => {
      this.plugin.syncStatus = { ok: true, message: t(m) };
      new Notice(t(m));
    };
    const failMsg = (m: string): void => {
      this.plugin.syncStatus = { ok: false, message: t(m) };
      new Notice(t(m));
    };
    if (url.toLowerCase().startsWith('http://')) {
      new Notice(t('Адрес без https: пароль передаётся открытым текстом'));
    }
    try {
      await requestUrl({
        url,
        method: 'PROPFIND',
        headers: { Depth: '0', 'Content-Type': 'application/xml', ...this.authHeader() },
        body: PROPFIND_BODY,
      });
      okMsg('Соединение установлено');
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 404) {
        // корневой папки нет: создаём и считаем проверку успешной
        try {
          await requestUrl({ url, method: 'MKCOL', headers: this.authHeader() });
          okMsg('Соединение установлено; папка на сервере создана');
        } catch (e2) {
          // 405 от MKCOL означает «метод не поддерживается», обычно папка уже существует
          const st = (e2 as { status?: number })?.status ?? 0;
          if (st === 405) okMsg('Соединение установлено; папка уже существует');
          else failMsg('Сервер недоступен');
        }
        return;
      }
      if (status === 405) failMsg('Похоже, это не WebDAV-адрес');
      else if (status === 401 || status === 403) failMsg('Проверьте адрес и токен');
      else failMsg('Сервер недоступен');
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
      if (this.plugin.settings.encryption?.enabled && (await this.plugin.crypto.needsPassword())) {
        const unlocked = await this.plugin.crypto.ensureKeyForSync();
        if (!unlocked) {
          new Notice(t('Синхронизация отменена: не введён пароль шифрования'));
          return;
        }
      }
      const result = await this.syncAll(mode);
      this.plugin.lastSyncAt = Date.now();
      const encPending = this.plugin.settings.encryption;
      if (encPending && encPending.pending && result.errors.length === 0) encPending.pending = '';
      await this.plugin.saveAll();
      const counts = result.counts;
      const total =
        counts.uploaded + counts.downloaded + counts.deletedLocal + counts.deletedRemote +
        counts.conflicts;
      console.error(
        `[pCRM] обмен (${mode}): выгружено ${counts.uploaded}, скачано ${counts.downloaded}, ` +
          `удалено локально ${counts.deletedLocal}, удалено на сервере ${counts.deletedRemote}, ` +
          `конфликтов ${counts.conflicts}`,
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
      if (result.conflictPaths.length > 0) {
        // конфликт — не сбой, но пользователь должен знать, где копии
        const shown = result.conflictPaths.slice(0, 5).join('\n');
        const tail = result.conflictPaths.length > 5 ? `\n… (+${result.conflictPaths.length - 5})` : '';
        new Notice(`${t('Конфликт версий — проигравшая копия сохранена')}:\n${shown}${tail}`);
      }
      if (result.skippedDirs > 0) {
        // лимит обхода — не ошибка обмена, но файлы выпали из сравнения:
        // пользователь должен об этом знать
        console.warn(`[pCRM] достигнут лимит обхода папок: пропущено ${result.skippedDirs}`);
        new Notice(
          t('Достигнут лимит обхода папок (%1): пропущено %2. Часть файлов не перенесена')
            .replace('%1', String(result.limit))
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
  private bgSummary(counts: SyncCounts): string {
    const parts: string[] = [];
    if (counts.uploaded) parts.push(`${t('Выгружено')}: ${counts.uploaded}`);
    if (counts.downloaded) parts.push(`${t('Скачано')}: ${counts.downloaded}`);
    if (counts.deletedLocal) parts.push(`${t('Удалено локально')}: ${counts.deletedLocal}`);
    if (counts.deletedRemote) parts.push(`${t('Удалено на сервере')}: ${counts.deletedRemote}`);
    if (counts.conflicts) parts.push(`${t('Конфликтов')}: ${counts.conflicts}`);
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
   *  Конфликт одновременных правок решается в пользу более свежей версии,
   *  проигравшая копия сохраняется рядом. Решения принимаются по списку,
   *  исполнение идёт с ограниченным параллелизмом. Сбой на одном файле
   *  не прерывает обмен: ошибки собираются в итог. */
  private async syncAll(mode: 'both' | 'down' | 'up' = 'both'): Promise<SyncResult> {
    const s = this.plugin.settings;
    const vault = this.plugin.app.vault;
    const journal = this.plugin.fileStamps;
    const counts: SyncCounts = {
      uploaded: 0,
      downloaded: 0,
      deletedLocal: 0,
      deletedRemote: 0,
      conflicts: 0,
    };
    const errors: string[] = [];
    const conflictPaths: string[] = [];

    const localFiles = vault.getFiles().filter((f) => this.isSyncedPath(f.path));
    const scan = await this.listRemote();
    errors.push(...scan.errors);
    const remoteMap = new Map(scan.files.map((r) => [r.path, r]));
    const localMap = new Map(localFiles.map((f) => [f.path, f]));
    // частичный сбой обхода скрывает файлы из списка: при такой карте
    // «отсутствие на сервере» ничего не доказывает — удаления запрещены
    const canDelete = s.syncTwoWayDelete && scan.errors.length === 0;

    // отложенная перезаливка после включения/выключения/смены шифрования
    const pendingForce = (s.encryption?.pending ?? '') !== '';
    if (pendingForce && mode === 'down') mode = 'up';
    // первая привязка устройства: пароль подтверждается расшифровкой файла с сервера
    if (this.plugin.crypto.needsValidation()) {
      const probe = scan.files.find((r) => !r.dir) ?? null;
      if (probe) {
        const ok = await this.plugin.crypto.validateKey(await this.fetchRaw(probe.path));
        if (!ok) {
          new Notice(t('Неверный пароль шифрования — обмен прерван'));
          return {
            counts,
            errors: [t('Неверный пароль шифрования')],
            conflictPaths: [],
            skippedDirs: scan.skippedDirs,
            limit: scan.limit,
          };
        }
      } else {
        await this.plugin.crypto.validateKey(new ArrayBuffer(0));
      }
    }

    // решения собираются в списки, исполнение идёт параллельно
    const transfers: Array<() => Promise<void>> = [];
    const deletions: Array<() => Promise<void>> = [];
    const deletedLocal = new Set<string>();
    const deletedRemote = new Set<string>();

    // локальные файлы → сервер
    for (const f of localFiles) {
      // открытый файл не участвует в решениях обмена: правки в процессе не
      // уезжают половинными, а удалённая копия не затирает редактор
      if (this.plugin.openFiles.isOpen(f.path)) continue;
      const stamp = journal[f.path] ?? null;
      const r = remoteMap.get(f.path) ?? null;
      if (!r) {
        if (mode === 'down') continue;
        if (mode === 'both' && stamp && canDelete) {
          // файла на сервере нет — удалили там; свежие локальные правки защищены
          const localChanged = Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON;
          if (localChanged) {
            transfers.push(this.uploadTask(f, counts, errors));
          } else {
            deletions.push(this.deleteLocalTask(f.path, journal, deletedLocal, counts, errors));
          }
        } else {
          transfers.push(this.uploadTask(f, counts, errors));
        }
        continue;
      }
      if (pendingForce) {
        transfers.push(this.uploadTask(f, counts, errors));
        continue;
      }
      const localChanged = stamp ? Math.abs(f.stat.mtime - stamp.mtime) > MTIME_EPSILON : true;
      const remoteChanged = stamp ? r.mtime > stamp.mtime + MTIME_EPSILON : true;
      if (!localChanged && !remoteChanged) continue;
      if (mode === 'up') {
        // выгрузка: локальные файлы перезаписывают сервер
        transfers.push(this.uploadTask(f, counts, errors));
      } else if (mode === 'down') {
        // загрузка: сервер перезаписывает локальные файлы
        transfers.push(this.downloadTask(f.path, counts, errors));
      } else if (!localChanged && remoteChanged) {
        transfers.push(this.downloadTask(f.path, counts, errors));
      } else if (localChanged && !remoteChanged) {
        transfers.push(this.uploadTask(f, counts, errors));
      } else if (this.sizeMayMatch(f.stat.size, r.size)) {
        // размеры допускают совпадение: сверяем байты, прежде чем объявлять конфликт
        transfers.push(() =>
          this.runTask(async () => {
            try {
              const remoteData = await this.fetchRemote(f.path);
              const localData = await vault.readBinary(f);
              if (bytesEqual(new Uint8Array(remoteData), new Uint8Array(localData))) {
                journal[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
                return;
              }
              await this.resolveConflict(f, r, remoteData, conflictPaths, counts, errors);
            } catch (e) {
              errors.push(`${f.path}: ${this.errText(e)}`);
            }
          }, f.path, errors),
        );
      } else {
        // обе стороны изменили содержимое: побеждает более свежая версия,
        // проигравшая сохраняется рядом как конфликтная копия
        transfers.push(() =>
          this.runTask(async () => {
            try {
              const remoteData = await this.fetchRemote(f.path).catch(() => null);
              await this.resolveConflict(f, r, remoteData, conflictPaths, counts, errors);
            } catch (e) {
              errors.push(`${f.path}: ${this.errText(e)}`);
            }
          }, f.path, errors),
        );
      }
    }

    // сервер → хранилище: то, чего здесь нет
    for (const r of scan.files) {
      if (r.dir) continue;
      if (localMap.has(r.path)) continue;
      if (mode === 'up') continue;
      const stamp = journal[r.path] ?? null;
      if (mode === 'down') {
        // односторонняя загрузка: сервер — источник истины
        transfers.push(this.downloadTask(r.path, counts, errors));
      } else if (canDelete && stamp) {
        // файл удалён локально; копия на сервере, обновлённая после
        // последнего обмена, скачивается вместо удаления
        const serverFresh = r.mtime > stamp.mtime + MTIME_EPSILON;
        if (serverFresh) {
          transfers.push(this.downloadTask(r.path, counts, errors));
        } else {
          deletions.push(this.deleteRemoteTask(r.path, journal, deletedRemote, counts, errors));
        }
      } else {
        transfers.push(this.downloadTask(r.path, counts, errors));
      }
    }

    // исполнение: сперва удаления, затем передачи; после удалений убираются
    // опустевшие папки — локально всегда, на сервере по снимку обхода
    await this.runLimited(deletions, SYNC_CONCURRENCY);
    await this.pruneLocalEmptyDirs(deletedLocal);
    await this.pruneRemoteEmptyDirs(deletedRemote, scan.files, errors);
    await this.runLimited(transfers, SYNC_CONCURRENCY);

    return { counts, errors, conflictPaths, skippedDirs: scan.skippedDirs, limit: scan.limit };
  }

  // ---------- Действия с файлами ----------

  /** Выгружает файл на сервер: сначала создаёт родительские папки
   *  (PUT в несуществующую папку серверы отвергают с 409), затем обновляет
   *  журнал штампов. */
  private async upload(f: TFile): Promise<void> {
    this.reportProgress('Выгружаю: %1', f.path);
    const raw = await this.plugin.app.vault.readBinary(f);
    // шифрование на границе обмена: локальный файл остаётся открытым;
    // без ключа метод бросит ошибку — открытым текстом уйти не может
    const data = await this.plugin.crypto.encodeForUpload(raw);
    await this.ensureRemoteDir(f.path);
    await requestUrl({
      url: this.pathUrl(f.path),
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', ...this.authHeader() },
      body: data,
    });
    this.plugin.fileStamps[f.path] = { mtime: f.stat.mtime, size: f.stat.size };
    if (this.remoteCache) {
      this.remoteCache.set(f.path, {
        path: f.path,
        dir: false,
        mtime: f.stat.mtime,
        size: f.stat.size,
      });
    }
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
  private async download(path: string): Promise<void> {
    this.reportProgress('Скачиваю: %1', path);
    const data = await this.fetchRemote(path);
    const file = await this.writeLocalBinary(path, data);
    this.plugin.fileStamps[path] = { mtime: file.stat.mtime, size: file.stat.size };
  }

  /** Сырое содержимое файла с сервера, без расшифровки. */
  private async fetchRaw(path: string): Promise<ArrayBuffer> {
    const resp = await requestUrl({
      url: this.pathUrl(path),
      method: 'GET',
      headers: this.authHeader(),
    });
    return resp.arrayBuffer;
  }

  /** Содержимое файла с сервера: расшифровка, если это конверт. */
  private async fetchRemote(path: string): Promise<ArrayBuffer> {
    return this.plugin.crypto.decodeFetched(await this.fetchRaw(path));
  }

  /** Быстрая отсечка по размерам перед сверкой байтов. */
  private sizeMayMatch(plainSize: number, remoteSize: number): boolean {
    if (this.plugin.settings.encryption?.enabled) {
      return remoteSize >= this.plugin.crypto.minEncryptedSize(plainSize);
    }
    return plainSize === remoteSize;
  }

  /** Конфликт: побеждает более свежая версия, проигравшая сохраняется рядом. */
  private async resolveConflict(
    f: TFile,
    r: RemoteEntry,
    remoteData: ArrayBuffer | null,
    conflictPaths: string[],
    counts: SyncCounts,
    errors: string[],
  ): Promise<void> {
    counts.conflicts++;
    conflictPaths.push(f.path);
    if (f.stat.mtime >= r.mtime) {
      if (remoteData) await this.writeConflictFile(f.path, remoteData);
      await this.upload(f);
      counts.uploaded++;
    } else {
      const vault = this.plugin.app.vault;
      await this.writeConflictFile(f.path, await vault.readBinary(f));
      if (remoteData) {
        const file = await this.writeLocalBinary(f.path, remoteData);
        this.plugin.fileStamps[f.path] = { mtime: file.stat.mtime, size: file.stat.size };
      } else {
        await this.download(f.path);
      }
      counts.downloaded++;
    }
  }

  /** Записывает содержимое в локальный файл, создавая папку при необходимости. */
  private async writeLocalBinary(path: string, data: ArrayBuffer): Promise<TFile> {
    const vault = this.plugin.app.vault;
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir) await this.plugin.ensureFolder(dir);
    const existing = vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await vault.modifyBinary(existing, data);
      return existing;
    }
    return vault.createBinary(path, data);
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
      this.remoteCache?.delete(path);
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status !== 404) throw e; // файл уже удалён кем-то — не ошибка
      this.remoteCache?.delete(path);
    }
  }

  // ---------- Исполнение обмена ----------

  /** Обёртка действия: ошибка одного файла попадает в список ошибок обмена. */
  private async runTask(fn: () => Promise<void>, path: string, errors: string[]): Promise<void> {
    try {
      await fn();
    } catch (e) {
      errors.push(`${path}: ${this.errText(e)}`);
    }
  }

  /** Исполняет действия с ограниченным параллелизмом: сетевые запросы идут
   *  очередями по несколько штук, но не строго по одному. */
  private async runLimited(tasks: Array<() => Promise<void>>, limit: number): Promise<void> {
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < tasks.length) {
        const task = tasks[next++];
        await task();
      }
    };
    const workers: Promise<void>[] = [];
    const n = Math.min(limit, tasks.length);
    for (let i = 0; i < n; i++) workers.push(worker());
    await Promise.all(workers);
  }

  private uploadTask(f: TFile, counts: SyncCounts, errors: string[]): () => Promise<void> {
    return () =>
      this.runTask(async () => {
        await this.upload(f);
        counts.uploaded++;
      }, f.path, errors);
  }

  private downloadTask(path: string, counts: SyncCounts, errors: string[]): () => Promise<void> {
    return () =>
      this.runTask(async () => {
        await this.download(path);
        counts.downloaded++;
      }, path, errors);
  }

  private deleteLocalTask(
    path: string,
    journal: Record<string, Stamp>,
    deleted: Set<string>,
    counts: SyncCounts,
    errors: string[],
  ): () => Promise<void> {
    return () =>
      this.runTask(async () => {
        await this.deleteLocal(path);
        deleted.add(path);
        delete journal[path];
        counts.deletedLocal++;
      }, path, errors);
  }

  private deleteRemoteTask(
    path: string,
    journal: Record<string, Stamp>,
    deleted: Set<string>,
    counts: SyncCounts,
    errors: string[],
  ): () => Promise<void> {
    return () =>
      this.runTask(async () => {
        await this.deleteRemote(path);
        deleted.add(path);
        delete journal[path];
        counts.deletedRemote++;
      }, path, errors);
  }

  // ---------- Конфликтные копии ----------

  /** Имя конфликтной копии: <папка>/<имя>-conflict-ГГГГММДД-ЧЧММСС.<расш>;
   *  при совпадении имён добавляется номер. */
  private conflictPath(path: string): string {
    const slash = path.lastIndexOf('/');
    const dir = slash >= 0 ? path.slice(0, slash + 1) : '';
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    const d = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const stamp =
      `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
      `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const vault = this.plugin.app.vault;
    let candidate = `${dir}${base}-conflict-${stamp}${ext}`;
    let n = 2;
    while (vault.getAbstractFileByPath(candidate)) {
      candidate = `${dir}${base}-conflict-${stamp}-${n}${ext}`;
      n++;
    }
    return candidate;
  }

  /** Сохраняет проигравшую в конфликте версию рядом с оригиналом. */
  private async writeConflictFile(path: string, data: ArrayBuffer): Promise<void> {
    const newPath = this.conflictPath(path);
    const dir = newPath.includes('/') ? newPath.slice(0, newPath.lastIndexOf('/')) : '';
    if (dir) await this.plugin.ensureFolder(dir);
    await this.plugin.app.vault.createBinary(newPath, data);
  }

  // ---------- Пустые папки ----------

  /** Имена рабочей структуры: такие папки (совпадение по любому сегменту
   *  пути) пустыми не удаляются — их создаёт кнопка «Создать структуру». */
  private configuredFolderNames(): Set<string> {
    const s = this.plugin.settings;
    const names = [
      s.folderPractice,
      s.subfolderClients,
      s.subfolderConsultations,
      s.folderProjects,
      s.folderEncyclopedia,
      s.folderJournal,
      s.folderPurchases,
      s.folderNotes,
      s.folderBooks,
      s.folderLearning,
      s.subfolderLectures,
      s.subfolderSeminars,
      s.subfolderTrainings,
      s.folderFiles,
      s.templateClient.split('/')[0],
      s.templateConsultation.split('/')[0],
      s.templateDaily.split('/')[0],
      s.templatePurchases.split('/')[0],
    ];
    return new Set(
      names.map((n) => (n ?? '').trim().replace(/\/+$/g, '').toLowerCase()).filter(Boolean),
    );
  }

  /** Убирает локальные папки, опустевшие после удаления файлов, вверх
   *  до рабочих корней структуры. */
  private async pruneLocalEmptyDirs(deleted: Set<string>): Promise<void> {
    const vault = this.plugin.app.vault;
    const configured = this.configuredFolderNames();
    const done = new Set<string>();
    for (const path of deleted) {
      let dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      while (dir && !done.has(dir)) {
        done.add(dir);
        const base = dir.split('/').pop() as string;
        if (configured.has(base.toLowerCase())) break;
        const item = vault.getAbstractFileByPath(dir);
        if (!(item instanceof TFolder)) break;
        if (item.children.length > 0) break;
        try {
          await vault.delete(item);
        } catch (e) {
          console.error(`[pCRM] не удалось удалить пустую папку ${dir}:`, e);
          break;
        }
        dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
      }
    }
  }

  /** Убирает на сервере папки, опустевшие после удаления файлов. Папка
   *  удаляется, только если по снимку обхода в ней не осталось живых файлов;
   *  корни рабочей структуры и корень обмена не трогаются. */
  private async pruneRemoteEmptyDirs(
    deleted: Set<string>,
    scanFiles: RemoteEntry[],
    errors: string[],
  ): Promise<void> {
    const configured = this.configuredFolderNames();
    const done = new Set<string>();
    for (const path of deleted) {
      let dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      while (dir && !done.has(dir)) {
        done.add(dir);
        const base = dir.split('/').pop() as string;
        if (configured.has(base.toLowerCase())) break;
        const live = scanFiles.some(
          (r) => !r.dir && r.path.startsWith(`${dir}/`) && !deleted.has(r.path),
        );
        if (live) break;
        try {
          await requestUrl({ url: this.pathUrl(dir), method: 'DELETE', headers: this.authHeader() });
          deleted.add(dir); // предки этой папки тоже могут опустеть
        } catch (e) {
          const status = (e as { status?: number })?.status ?? 0;
          if (status !== 404 && status !== 405) errors.push(`${dir}: ${this.errText(e)}`);
          break;
        }
        dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
      }
    }
  }

  // ---------- WebDAV: обход и разбор ----------

  /** Список файлов сервера: из кеша, пока он свеж, либо полный обход
   *  очередью папок с защитой от петель и лимитом. Сбой на одной ветке
   *  не прерывает обход — ошибка попадает в итоговое уведомление. */
  private async listRemote(): Promise<{ files: RemoteEntry[]; errors: string[]; skippedDirs: number; limit: number }> {
    const limit = this.maxDirs();
    if (this.remoteCache && Date.now() - this.remoteCacheAt <= SyncService.REMOTE_CACHE_TTL) {
      const cached = Array.from(this.remoteCache.values());
      console.error(`[pCRM] обход сервера: из кеша, файлов ${cached.length}`);
      return { files: cached, errors: [], skippedDirs: 0, limit };
    }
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
            if (visited.size < limit) {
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
    console.error(
      `[pCRM] обход сервера: папок ${visited.size}, файлов ${files.length}` +
        (skippedDirs > 0 ? `, пропущено по лимиту ${limit}: ${skippedDirs}` : ''),
    );
    if (errors.length === 0) {
      // полный чистый обход можно кешировать до следующего TTL
      this.remoteCache = new Map(files.map((f) => [f.path, f]));
      this.remoteCacheAt = Date.now();
    }
    return { files, errors, skippedDirs, limit };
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
