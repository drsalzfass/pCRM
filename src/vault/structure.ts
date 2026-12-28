/** Домен «Хранилище»: рабочая структура папок, встроенные шаблоны и переименование
 *  при смене языка интерфейса. Вынесено из main.ts без изменения логики. */
import { App, Notice, TFile, TFolder } from 'obsidian';
import { t } from '../i18n';
import { languageFolderNames } from '../ui/views/settings';
import type { PcrmSettings } from '../ui/views/settings';
import { Stamp } from '../sync/service';
import {
  BOOK_TEMPLATE,
  CLIENT_TEMPLATE,
  CONSULTATION_TEMPLATE,
  DAILY_TEMPLATE,
  ENCYCLOPEDIA_TEMPLATE,
  PURCHASE_TEMPLATE,
  REFLECTION_TEMPLATE,
} from './templates';

export interface StructureHost {
  app: App;
  settings: PcrmSettings;
  sub(kind: 'clients' | 'consultations' | 'reflection' | 'lectures' | 'seminars' | 'trainings'): string;
  /** Журнал штампов синхронизации; мутации объекта видны плагину. */
  fileStamps: Record<string, Stamp>;
  scheduleSync(delayMs?: number): void;
  /** Перерисовать иконки проводника (после переименования папок). */
  refreshFolderIcons(): void;
}

export class StructureModule {
  constructor(private host: StructureHost) {}

  /** Создаёт рабочую структуру папок по текущим настройкам.
   *  Вызывается только кнопкой «Создать структуру», не при загрузке. */
  /** Создаёт рабочую структуру папок по текущим настройкам.
   *  Вызывается только кнопкой «Создать структуру», не при загрузке. */
  async ensureStructure(): Promise<void> {
    const s = this.host.settings;
    const folders = [
      s.folderPractice,
      `${s.folderPractice}/${this.host.sub('clients')}`,
      `${s.folderPractice}/${this.host.sub('consultations')}`,
      `${s.folderPractice}/${this.host.sub('reflection')}`,
      s.folderProjects,
      s.folderEncyclopedia,
      s.folderJournal,
      s.folderPurchases,
      s.folderNotes,
      s.folderBooks,
      `${s.folderLearning}/${this.host.sub('lectures')}`,
      `${s.folderLearning}/${this.host.sub('seminars')}`,
      `${s.folderLearning}/${this.host.sub('trainings')}`,
      s.folderFiles,
      t('_ШАБЛОНЫ'),
    ].filter((d) => d.trim().length > 0);
    for (const folder of folders) {
      try {
        await this.ensureFolder(folder);
      } catch (e) {
        console.error(`[pCRM] не удалось создать папку ${folder}:`, e);
      }
    }
  }

  /** Кнопка «Создать структуру»: папки по текущим настройкам + уведомление. */
  async createStructure(): Promise<void> {
    await this.ensureStructure();
    new Notice(t('Структура создана'));
    this.host.scheduleSync();
  }

  /** Создаёт папку со всеми промежуточными уровнями. */
  async ensureFolder(path: string): Promise<void> {
    const parts = path.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      const existing = this.host.app.vault.getAbstractFileByPath(cur);
      if (existing instanceof TFolder) continue;
      try {
        await this.host.app.vault.createFolder(cur);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!msg.includes('already exists')) {
          console.error(`[pCRM] не удалось создать папку ${cur}:`, e);
          throw e;
        }
      }
    }
  }

  // ---------- Переименование при смене языка ----------

  /** Полный список переименований при смене языка. Порядок важен:
   *  1) верхние папки — пути подпапок строятся от уже переименованных
   *  родителей, иначе родительская папка нового имени ещё не существует
   *  и fileManager.renameFile откажет;
   *  2) подпапки;
   *  3) папка шаблонов;
   *  4) файлы шаблонов — внутри уже существующей папки шаблонов.
   *  fromNames — фактические имена папок до смены языка (из настроек). */
  private languageRenamePairs(
    fromNames: Pick<
      PcrmSettings,
      | 'folderPractice'
      | 'subfolderClients'
      | 'subfolderConsultations'
      | 'folderProjects'
      | 'folderEncyclopedia'
      | 'folderJournal'
      | 'folderPurchases'
      | 'folderNotes'
      | 'folderBooks'
      | 'folderBookQuotes'
      | 'folderLearning'
      | 'subfolderLectures'
      | 'subfolderSeminars'
      | 'subfolderTrainings'
      | 'folderFiles'
      | 'templateClient'
      | 'templateConsultation'
      | 'templateDaily'
      | 'templatePurchases'
      | 'subfolderReflection'
      | 'templateReflection'
      | 'templateBook'
      | 'templateEncyclopedia'
    >,
  ): Array<[string, string]> {
    const to = languageFolderNames(this.host.settings.language);
    const pairs: Array<[string, string]> = [];
    const push = (o: string, n: string): void => {
      if (o && n && o.toLowerCase() !== n.toLowerCase()) pairs.push([o, n]);
    };

    // 1. верхние папки
    push(fromNames.folderPractice, to.folderPractice);
    push(fromNames.folderProjects, to.folderProjects);
    push(fromNames.folderEncyclopedia, to.folderEncyclopedia);
    push(fromNames.folderJournal, to.folderJournal);
    push(fromNames.folderPurchases, to.folderPurchases);
    push(fromNames.folderNotes, to.folderNotes);
    push(fromNames.folderBooks, to.folderBooks);
    push(fromNames.folderLearning, to.folderLearning);
    push(fromNames.folderFiles, to.folderFiles);
    // встречи по цитатам — внутри «Книг»
    push(
      `${to.folderBooks}/${fromNames.folderBookQuotes}`,
      `${to.folderBooks}/${to.folderBookQuotes}`,
    );

    // 2. подпапки — родители уже с новыми именами
    push(
      `${to.folderPractice}/${fromNames.subfolderClients}`,
      `${to.folderPractice}/${to.subfolderClients}`,
    );
    push(
      `${to.folderPractice}/${fromNames.subfolderConsultations}`,
      `${to.folderPractice}/${to.subfolderConsultations}`,
    );
    push(
      `${to.folderPractice}/${fromNames.subfolderReflection}`,
      `${to.folderPractice}/${to.subfolderReflection}`,
    );
    push(
      `${to.folderLearning}/${fromNames.subfolderLectures}`,
      `${to.folderLearning}/${to.subfolderLectures}`,
    );
    push(
      `${to.folderLearning}/${fromNames.subfolderSeminars}`,
      `${to.folderLearning}/${to.subfolderSeminars}`,
    );
    push(
      `${to.folderLearning}/${fromNames.subfolderTrainings}`,
      `${to.folderLearning}/${to.subfolderTrainings}`,
    );

    // 3. папка шаблонов
    const oldTplDir = fromNames.templateClient.split('/')[0] ?? '';
    const newTplDir = to.templateClient.split('/')[0] ?? '';
    push(oldTplDir, newTplDir);

    // 4. файлы шаблонов — внутри уже переименованной папки
    for (const [o, n] of [
      [fromNames.templateClient, to.templateClient],
      [fromNames.templateConsultation, to.templateConsultation],
      [fromNames.templateDaily, to.templateDaily],
      [fromNames.templatePurchases, to.templatePurchases],
      [fromNames.templateReflection, to.templateReflection],
      [fromNames.templateBook, to.templateBook],
      [fromNames.templateEncyclopedia, to.templateEncyclopedia],
    ] as Array<[string, string]>) {
      const ob = o.split('/').pop() ?? '';
      const nb = n.split('/').pop() ?? '';
      if (ob.toLowerCase() !== nb.toLowerCase()) push(`${newTplDir}/${ob}`, `${newTplDir}/${nb}`);
    }
    return pairs;
  }

  /** Переименовывает существующие папки и шаблоны со старого языка на новый.
   *  fileManager.renameFile обновляет ссылки в заметках. Папка переименовывается
   *  только если старая есть на диске, а новой ещё нет — конфликты не трогаем. */
  async renameLanguageFolders(
    fromNames: Pick<
      PcrmSettings,
      | 'folderPractice'
      | 'subfolderClients'
      | 'subfolderConsultations'
      | 'folderProjects'
      | 'folderEncyclopedia'
      | 'folderJournal'
      | 'folderPurchases'
      | 'folderNotes'
      | 'folderBooks'
      | 'folderBookQuotes'
      | 'folderLearning'
      | 'subfolderLectures'
      | 'subfolderSeminars'
      | 'subfolderTrainings'
      | 'folderFiles'
      | 'templateClient'
      | 'templateConsultation'
      | 'templateDaily'
      | 'templatePurchases'
      | 'subfolderReflection'
      | 'templateReflection'
      | 'templateBook'
      | 'templateEncyclopedia'
    >,
  ): Promise<void> {
    let renamed = 0;
    for (const [oldPath, newPath] of this.languageRenamePairs(fromNames)) {
      const existing = this.host.app.vault.getAbstractFileByPath(oldPath);
      if (!(existing instanceof TFolder) && !(existing instanceof TFile)) continue;
      if (this.host.app.vault.getAbstractFileByPath(newPath)) continue;
      try {
        await this.host.app.fileManager.renameFile(existing, newPath);
        renamed++;
        // журнал штампов: путь сменился — переносим запись, чтобы файл
        // не считался «новым» и не перезаливался на сервер заново
        if (this.host.fileStamps[oldPath]) {
          this.host.fileStamps[newPath] = this.host.fileStamps[oldPath];
          delete this.host.fileStamps[oldPath];
        }
      } catch (e) {
        console.error(`[pCRM] не удалось переименовать ${oldPath}:`, e);
      }
    }
    this.host.refreshFolderIcons();
    if (renamed > 0) this.host.scheduleSync();
  }

  /** Перезаписывает шаблоны «Клиент», «Консультация», «Ежедневник»
   *  «Рефлексия» и «Энциклопедия» встроенными версиями. */
  async createTemplateFiles(): Promise<void> {
    const targets: Array<[string, string]> = [
      [this.host.settings.templateClient, CLIENT_TEMPLATE],
      [this.host.settings.templateConsultation, CONSULTATION_TEMPLATE],
      [this.host.settings.templateDaily, DAILY_TEMPLATE],
      [this.host.settings.templatePurchases, PURCHASE_TEMPLATE],
      [this.host.settings.templateReflection, REFLECTION_TEMPLATE],
      [this.host.settings.templateBook, BOOK_TEMPLATE],
      [this.host.settings.templateEncyclopedia, ENCYCLOPEDIA_TEMPLATE],
    ];
    let written = 0;
    for (const [path, content] of targets) {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      try {
        await this.ensureFolder(dir);
        const existing = this.host.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) {
          await this.host.app.vault.modify(existing, content);
        } else {
          await this.host.app.vault.create(path, content);
        }
        written++;
      } catch (e) {
        console.error(`[pCRM] не удалось записать шаблон ${path}:`, e);
      }
    }
    new Notice(t('Шаблоны записаны: %1').replace('%1', String(written)));
    this.host.scheduleSync();
  }
}
