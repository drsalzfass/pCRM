import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type PcrmPlugin from '../../main';
import { openSettingsSection, type SettingsSection } from './settings_window';
import { t, setLanguage } from '../../i18n';
import { ConfirmModal, EncryptionPasswordModal } from '../modals';

/** Настройки шифрования данных при синхронизации. */
export interface EncryptionSettings {
  enabled: boolean;
  /** Итерации PBKDF2. */
  iterations: number;
  /** Локальная соль (base64): верификатор пароля и соль конвертов этого устройства. */
  vSalt: string;
  /** Метка «пароль тот же» — зашифрованная константа; на сервер не пишется. */
  verifier: string | null;
  /** Поколение шифрования: растёт при включении и смене пароля. */
  epoch: number;
  /** Отложенная перезаливка: 'encrypt' — зашифровать всё, 'plain' — снять шифрование. */
  pending: '' | 'encrypt' | 'plain';
  /** Запоминать выведенный ключ в профиле Obsidian (не спрашивать пароль повторно). */
  rememberKey: boolean;
}

export function emptyEncryption(): EncryptionSettings {
  return { enabled: false, iterations: 600000, vSalt: '', verifier: null, epoch: 0, pending: '', rememberKey: true };
}

export interface PcrmSettings {
  language: 'ru' | 'en';
  showHomeOnStart: boolean;
  useCalendar: boolean;
  showFolderIcons: boolean;
  showFolderCounts: boolean;
  showTags: boolean;
  showPurchaseInfo: boolean;

  folderPractice: string;
  subfolderClients: string;
  subfolderConsultations: string;
  subfolderReflection: string;
  folderProjects: string;
  folderEncyclopedia: string;
  folderJournal: string;
  folderPurchases: string;
  folderNotes: string;
  folderBooks: string;
  folderLearning: string;
  subfolderLectures: string;
  subfolderSeminars: string;
  subfolderTrainings: string;
  folderFiles: string;

  templateClient: string;
  templateConsultation: string;
  templateDaily: string;
  templatePurchases: string;
  templateReflection: string;
  templateEncyclopedia: string;
  templateBook: string;
  /** Подпапка встреч по цитатам внутри папки книг. */
  folderBookQuotes: string;
  /** Источник поиска книг. */
  librarySource: 'both' | 'all' | 'openlibrary' | 'calibre' | 'google' | 'litres';
  /** Адрес Calibre-Web для OPDS. */
  libraryUrl: string;
  /** Логин Calibre-Web. */
  libraryUser: string;
  /** Пароль Calibre-Web. */
  libraryPassword: string;
  /** Скачивать обложки найденных книг. */
  libraryDownloadCovers: boolean;
  /** Скачивать файлы книг в служебную папку. */
  libraryDownloadFiles: boolean;

  consultationCost: number;
  consultationDuration: number;

  /** Порог «давно не были на связи», дней. */
  analyticsStaleDays: number;
  /** Лимит сессий в день для предупреждения о перегрузке. */
  analyticsLoadLimit: number;

  syncEnabled: boolean;
  syncProvider: 'nextcloud' | 'yadisk' | 'other';
  syncServer: string;
  syncUrl: string;
  syncUser: string;
  syncPassword: string;
  syncFolder: string;
  syncIntervalMinutes: number;
  syncStartDelaySeconds: number;
  syncMaxDirs: number;
  syncTwoWayDelete: boolean;

  /** Шифрование содержимого при обмене с сервером. */
  encryption: EncryptionSettings;

  hideServiceFolders: boolean;
  showServiceFolderButton: boolean;
}

export const DEFAULT_SETTINGS: PcrmSettings = {
  language: 'ru',
  showHomeOnStart: true,
  useCalendar: true,
  showFolderIcons: true,
  showFolderCounts: true,
  showTags: true,
  showPurchaseInfo: true,

  folderPractice: 'Практика',
  subfolderClients: 'Клиенты',
  subfolderConsultations: 'Консультации',
  subfolderReflection: 'Рефлексия',
  folderProjects: 'Проекты',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
  folderPurchases: 'Покупки',
  folderNotes: 'Заметки',
  folderBooks: 'Книги',
  folderBookQuotes: 'Встречи по цитатам',
  folderLearning: 'Обучение',
  subfolderLectures: 'Лекции',
  subfolderSeminars: 'Семинары',
  subfolderTrainings: 'Тренинги',
  folderFiles: '_ФАЙЛЫ',

  templateClient: '_ШАБЛОНЫ/Клиент.md',
  templateConsultation: '_ШАБЛОНЫ/Консультация.md',
  templateDaily: '_ШАБЛОНЫ/Ежедневник.md',
  templatePurchases: '_ШАБЛОНЫ/Покупки.md',
  templateReflection: '_ШАБЛОНЫ/Рефлексия.md',
  templateEncyclopedia: '_ШАБЛОНЫ/Энциклопедия.md',
  templateBook: '_ШАБЛОНЫ/Книга.md',
  librarySource: 'all',
  libraryUrl: '',
  libraryUser: '',
  libraryPassword: '',
  libraryDownloadCovers: true,
  libraryDownloadFiles: true,

  consultationCost: 3000,
  consultationDuration: 50,

  analyticsStaleDays: 30,
  analyticsLoadLimit: 5,

  syncEnabled: false,
  syncProvider: 'nextcloud',
  syncServer: '',
  syncUrl: '',
  syncUser: '',
  syncPassword: '',
  syncFolder: 'ObsidianVault',
  syncIntervalMinutes: 3,
  syncStartDelaySeconds: 10,
  syncMaxDirs: 2000,
  syncTwoWayDelete: false,

  encryption: emptyEncryption(),

  hideServiceFolders: false,
  showServiceFolderButton: true,
};

/** Стандартные имена папок и шаблонов для выбранного языка.
 *  Применяются при переключении языка — значения настроек перезаписываются. */
export function languageFolderNames(
  lang: 'ru' | 'en',
): Pick<
  PcrmSettings,
  | 'folderPractice'
  | 'subfolderClients'
  | 'subfolderConsultations'
  | 'subfolderReflection'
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
  | 'templateReflection'
  | 'templateBook'
  | 'templateEncyclopedia'
> {
  if (lang === 'en') {
    return {
      folderPractice: 'Practice',
      subfolderClients: 'Clients',
      subfolderConsultations: 'Consultations',
      subfolderReflection: 'Reflection',
      folderProjects: 'Projects',
      folderEncyclopedia: 'Encyclopedia',
      folderJournal: 'Journal',
      folderPurchases: 'Purchases',
      folderNotes: 'Notes',
      folderBooks: 'Books',
      folderBookQuotes: 'Quote meetings',
      folderLearning: 'Learning',
      subfolderLectures: 'Lectures',
      subfolderSeminars: 'Seminars',
      subfolderTrainings: 'Trainings',
      folderFiles: '_FILES',
      templateClient: '_TEMPLATES/Client.md',
      templateConsultation: '_TEMPLATES/Consultation.md',
      templateDaily: '_TEMPLATES/Journal.md',
      templatePurchases: '_TEMPLATES/Purchases.md',
      templateReflection: '_TEMPLATES/Reflection.md',
      templateEncyclopedia: '_TEMPLATES/Encyclopedia.md',
      templateBook: '_TEMPLATES/Book.md',
    };
  }
  return {
    folderPractice: 'Практика',
    subfolderClients: 'Клиенты',
    subfolderConsultations: 'Консультации',
    subfolderReflection: 'Рефлексия',
    folderProjects: 'Проекты',
    folderEncyclopedia: 'Энциклопедия',
    folderJournal: 'Ежедневник',
    folderPurchases: 'Покупки',
    folderNotes: 'Заметки',
    folderBooks: 'Книги',
    folderBookQuotes: 'Встречи по цитатам',
    folderLearning: 'Обучение',
    subfolderLectures: 'Лекции',
    subfolderSeminars: 'Семинары',
    subfolderTrainings: 'Тренинги',
    folderFiles: '_ФАЙЛЫ',
    templateClient: '_ШАБЛОНЫ/Клиент.md',
    templateConsultation: '_ШАБЛОНЫ/Консультация.md',
    templateDaily: '_ШАБЛОНЫ/Ежедневник.md',
    templatePurchases: '_ШАБЛОНЫ/Покупки.md',
    templateReflection: '_ШАБЛОНЫ/Рефлексия.md',
    templateEncyclopedia: '_ШАБЛОНЫ/Энциклопедия.md',
    templateBook: '_ШАБЛОНЫ/Книга.md',
  };
}


export class PcrmSettingTab extends PluginSettingTab {
  plugin: PcrmPlugin;

  constructor(app: App, plugin: PcrmPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const sections: SettingsSection[] = [
      {
        id: 'general',
        title: t('Общие настройки'),
        desc: t('Язык интерфейса и поведение плагина'),
        render: (el, rerender) => this.renderGeneral(el, rerender),
      },
      {
        id: 'calendar',
        title: t('Календарь и проводник'),
        desc: t('Отображение календаря, иконок папок, счётчиков и тегов'),
        render: (el, rerender) => this.renderCalendar(el, rerender),
      },
      {
        id: 'consultations',
        title: t('Настройка консультаций'),
        desc: t('Базовая цена и время консультации'),
        render: (el, rerender) => this.renderConsultations(el, rerender),
      },
      {
        id: 'folders',
        title: t('Настройка папок'),
        desc: t('Пути к клиентским папкам и служебным разделам'),
        render: (el, rerender) => this.renderFolders(el, rerender),
      },
      {
        id: 'templates',
        title: t('Настройка шаблонов'),
        desc: t('Шаблоны клиента, консультации и ежедневника'),
        render: (el, rerender) => this.renderTemplates(el, rerender),
      },
      {
        id: 'library',
        title: t('Настройка библиотеки'),
        desc: t('Поиск книг, источники и загрузка обложек'),
        render: (el, rerender) => this.renderLibrary(el, rerender),
      },
      {
        id: 'sync',
        title: t('Настройка синхронизации'),
        desc: t('Подключение к серверу и параметры синхронизации'),
        render: (el, rerender) => this.renderSync(el, rerender),
      },
    ];

    for (const sec of sections) {
      const item = containerEl.createEl('div', { cls: 'pcrm-settings-item' });
      item.createEl('div', { cls: 'pcrm-settings-item-title', text: sec.title });
      item.createEl('div', { cls: 'pcrm-settings-item-desc', text: sec.desc });
      const btn = item.createEl('button', { cls: 'pcrm-settings-item-open', text: t('Открыть') });
      btn.addEventListener('click', () => {
        openSettingsSection(this.app, sec, () => this.display());
      });
    }
  }

  private renderGeneral(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;

    // ---------- Язык ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Язык') });

    new Setting(containerEl)
      .setName(t('Язык интерфейса'))
      .setDesc(t('Русский или английский'))
      .addDropdown((dd) => {
        const applyLanguage = (next: 'ru' | 'en'): void => {
          // снимок фактических имён ДО перезаписи: по нему ищем папки на диске
          const fromNames = {
            folderPractice: s.folderPractice,
            subfolderClients: s.subfolderClients,
            subfolderConsultations: s.subfolderConsultations,
            subfolderReflection: s.subfolderReflection,
            folderProjects: s.folderProjects,
            folderEncyclopedia: s.folderEncyclopedia,
            folderJournal: s.folderJournal,
            folderPurchases: s.folderPurchases,
            folderNotes: s.folderNotes,
            folderBooks: s.folderBooks,
            folderLearning: s.folderLearning,
            subfolderLectures: s.subfolderLectures,
            subfolderSeminars: s.subfolderSeminars,
            subfolderTrainings: s.subfolderTrainings,
            folderFiles: s.folderFiles,
            templateClient: s.templateClient,
            templateConsultation: s.templateConsultation,
            templateDaily: s.templateDaily,
            templatePurchases: s.templatePurchases,
            templateReflection: s.templateReflection,
            templateEncyclopedia: s.templateEncyclopedia,
            templateBook: s.templateBook,
            folderBookQuotes: s.folderBookQuotes,
          };
          s.language = next;
          setLanguage(next);
          Object.assign(s, languageFolderNames(next));
          void this.plugin.saveAll();
          void this.plugin.renameLanguageFolders(fromNames);
          this.plugin.refreshServiceFolders();
          this.display(); rerender();
        };
        dd
          .addOption('ru', t('Русский'))
          .addOption('en', t('Английский'))
          .setValue(s.language)
          .onChange((v) => {
            const next: 'ru' | 'en' = v === 'en' ? 'en' : 'ru';
            if (next === s.language) return;
            // превью: какие папки и шаблоны переименует смена языка
            const to = languageFolderNames(next);
            const pairs: string[] = [];
            const pushPair = (o: string, n: string): void => {
              if (o && n && o.toLowerCase() !== n.toLowerCase()) pairs.push(`${o} → ${n}`);
            };
            pushPair(s.folderPractice, to.folderPractice);
            pushPair(s.subfolderClients, to.subfolderClients);
            pushPair(s.subfolderConsultations, to.subfolderConsultations);
            pushPair(s.subfolderReflection, to.subfolderReflection);
            pushPair(s.folderProjects, to.folderProjects);
            pushPair(s.folderEncyclopedia, to.folderEncyclopedia);
            pushPair(s.folderJournal, to.folderJournal);
            pushPair(s.folderPurchases, to.folderPurchases);
            pushPair(s.folderNotes, to.folderNotes);
            pushPair(s.folderBooks, to.folderBooks);
            pushPair(s.folderBookQuotes, to.folderBookQuotes);
            pushPair(s.folderLearning, to.folderLearning);
            pushPair(s.subfolderLectures, to.subfolderLectures);
            pushPair(s.subfolderSeminars, to.subfolderSeminars);
            pushPair(s.subfolderTrainings, to.subfolderTrainings);
            pushPair(s.folderFiles, to.folderFiles);
            pushPair(s.templateClient, to.templateClient);
            pushPair(s.templateConsultation, to.templateConsultation);
            pushPair(s.templateDaily, to.templateDaily);
            pushPair(s.templatePurchases, to.templatePurchases);
            pushPair(s.templateReflection, to.templateReflection);
            pushPair(s.templateBook, to.templateBook);
            pushPair(s.templateEncyclopedia, to.templateEncyclopedia);
            if (pairs.length === 0) {
              applyLanguage(next);
              return;
            }
            const shown = pairs.slice(0, 8).join('\n');
            const tail = pairs.length > 8 ? `\n… (+${pairs.length - 8})` : '';
            new ConfirmModal(
              this.app,
              t('Переименовать папки?'),
              `${t('Папки и шаблоны будут переименованы:')}\n${shown}${tail}\n\n${t('Ссылки в заметках обновятся.')}`,
              () => applyLanguage(next),
              t('Переименовать'),
            ).open();
            // пока не подтверждено — показываем прежний язык
            dd.setValue(s.language);
          });
      });

    // ---------- Запуск ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Запуск') });

    new Setting(containerEl)
      .setName(t('Открывать главную страницу при запуске'))
      .setDesc(t('Главная страница открывается сразу после старта Obsidian'))
      .addToggle((tg) =>
        tg.setValue(s.showHomeOnStart).onChange((v) => {
          s.showHomeOnStart = v;
          void this.plugin.saveAll();
        }),
      );

  }

  private renderCalendar(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;
    void rerender;

    // ---------- Календарь ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Календарь') });

    new Setting(containerEl)
      .setName(t('Отображение календаря'))
      .setDesc(t('Показывать иконку календаря в ленте и открывать панель'))
      .addToggle((tg) =>
        tg.setValue(s.useCalendar).onChange((v) => {
          s.useCalendar = v;
          void this.plugin.saveAll();
          this.plugin.refreshCalendarUi();
        }),
      );

    // ---------- Проводник ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Проводник') });

    new Setting(containerEl)
      .setName(t('Отображать иконки'))
      .setDesc(t('Показывать иконки служебных папок в проводнике'))
      .addToggle((tg) =>
        tg.setValue(s.showFolderIcons).onChange((v) => {
          s.showFolderIcons = v;
          void this.plugin.saveAll();
          this.plugin.refreshFolderIcons();
        }),
      );

    new Setting(containerEl)
      .setName(t('Отображать количество файлов'))
      .setDesc(t('Показывать число файлов справа от имени каждой папки'))
      .addToggle((tg) =>
        tg.setValue(s.showFolderCounts).onChange((v) => {
          s.showFolderCounts = v;
          void this.plugin.saveAll();
          this.plugin.refreshFolderIcons();
        }),
      );

    new Setting(containerEl)
      .setName(t('Отображать теги'))
      .setDesc(t('Показывать виртуальную папку тегов в проводнике'))
      .addToggle((tg) =>
        tg.setValue(s.showTags).onChange((v) => {
          s.showTags = v;
          void this.plugin.saveAll();
          this.plugin.refreshFolderIcons();
        }),
      );

    new Setting(containerEl)
      .setName(t('Показывать покупки в подписи календаря'))
      .setDesc(t('Строка «Покупки: X из Y» в подписи выбранного дня'))
      .addToggle((tg) =>
        tg.setValue(s.showPurchaseInfo).onChange((v) => {
          s.showPurchaseInfo = v;
          void this.plugin.saveAll();
          this.plugin.refreshCalendarUi();
        }),
      );
  }

  private renderConsultations(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;
    void rerender;

    // ---------- Значения по умолчанию ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Значения по умолчанию') });

    new Setting(containerEl)
      .setName(t('Базовая цена консультации'))
      .setDesc(t('В рублях, целое число от 0 до 10 000'))
      .addText((tx) =>
        tx.setValue(String(s.consultationCost)).onChange((v) => {
          const n = Math.round(Number(v));
          if (!Number.isFinite(n)) return;
          s.consultationCost = Math.min(10000, Math.max(0, n));
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Время консультации'))
      .setDesc(t('Минуты, от 15 до 180'))
      .addText((tx) =>
        tx.setValue(String(s.consultationDuration)).onChange((v) => {
          const n = Math.round(Number(v));
          if (!Number.isFinite(n)) return;
          s.consultationDuration = Math.min(180, Math.max(15, n));
          void this.plugin.saveAll();
        }),
      );

    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Настройка аналитики') });

    new Setting(containerEl)
      .setName(t('Порог «давно не были на связи», дней'))
      .setDesc(t('Через сколько дней после последней консультации клиент попадает в срез «давно не были».'))
      .addText((tx) =>
        tx.setValue(String(s.analyticsStaleDays)).onChange((v) => {
          const n = Math.round(Number(v));
          if (!Number.isFinite(n)) return;
          s.analyticsStaleDays = Math.min(365, Math.max(1, n));
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Лимит сессий в день'))
      .setDesc(t('Дни, где сессий больше этого числа, попадают в предупреждение о перегрузке.'))
      .addText((tx) =>
        tx.setValue(String(s.analyticsLoadLimit)).onChange((v) => {
          const n = Math.round(Number(v));
          if (!Number.isFinite(n)) return;
          s.analyticsLoadLimit = Math.min(20, Math.max(1, n));
          void this.plugin.saveAll();
        }),
      );

  }

  private renderFolders(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;
    void rerender;

    // ---------- Имена папок (сворачиваемый блок) ----------
    const folders = containerEl.createEl('details', { cls: 'pcrm-advanced' });
    folders.createEl('summary', { text: t('Имена папок') });
    const foldersBody = folders.createEl('div');

    foldersBody.createEl('div', {
      cls: 'pcrm-settings-note',
      text: t('Имена используются при создании структуры (кнопка «Создать структуру» ниже). Существующие папки на диске не переименовываются'),
    });

    const folderFields: Array<[keyof PcrmSettings, string, string, boolean?]> = [
      ['folderPractice', 'Практика', 'Основная папка клиентов и консультаций'],
      ['subfolderClients', 'Клиенты', 'Подпапка папки «Практика»', true],
      ['subfolderConsultations', 'Консультации', 'Подпапка папки «Практика»', true],
      ['subfolderReflection', 'Рефлексия', 'Подпапка папки «Практика»', true],
      ['folderProjects', 'Проекты', 'Рабочие проекты'],
      ['folderEncyclopedia', 'Энциклопедия', 'Справочные заметки'],
      ['folderJournal', 'Ежедневник', 'Заметки дня по датам'],
      ['folderPurchases', 'Покупки', 'Заметки покупок по датам'],
      ['folderNotes', 'Заметки', 'Свободные заметки'],
      ['folderBooks', 'Книги', 'Конспекты и выписки'],
      ['folderLearning', 'Обучение', 'Лекции, семинары и тренинги'],
      ['subfolderLectures', 'Лекции', 'Подпапка папки «Обучение»', true],
      ['subfolderSeminars', 'Семинары', 'Подпапка папки «Обучение»', true],
      ['subfolderTrainings', 'Тренинги', 'Подпапка папки «Обучение»', true],
      ['folderFiles', '_ФАЙЛЫ', 'Служебная папка вложений'],
    ];
    for (const [key, label, desc, isSub] of folderFields) {
      const setting = new Setting(foldersBody).setName(t(label)).setDesc(t(desc));
      if (isSub) setting.setClass('pcrm-sub-setting');
      setting.addText((tx) => {
        tx.setValue(String(s[key])).onChange((v) => {
          (s as unknown as Record<string, unknown>)[key] = v;
          void this.plugin.saveAll();
        });
        tx.inputEl.addEventListener('blur', () => this.plugin.refreshFolderIcons());
      });
    }

    // ---------- Действия (сворачиваемый блок) ----------
    const actions = containerEl.createEl('details', { cls: 'pcrm-advanced' });
    actions.createEl('summary', { text: t('Действия') });
    const actionsBody = actions.createEl('div');

    new Setting(actionsBody)
      .setName(t('Создать структуру'))
      .setDesc(t('Создаёт все папки и файлы шаблонов по текущим настройкам'))
      .addButton((btn) =>
        btn.setButtonText(t('Создать')).onClick(() => {
          void this.plugin.createStructure();
        }),
      );

    // ---------- Проводник (сворачиваемый блок) ----------
    const explorer = containerEl.createEl('details', { cls: 'pcrm-advanced' });
    explorer.createEl('summary', { text: t('Проводник') });
    const explorerBody = explorer.createEl('div');

    new Setting(explorerBody)
      .setName(t('Иконка скрытия служебных папок в проводнике'))
      .setDesc(t('Показывает иконку-кнопку в верхней панели файлового менеджера'))
      .addToggle((tg) =>
        tg.setValue(s.showServiceFolderButton).onChange((v) => {
          s.showServiceFolderButton = v;
          void this.plugin.saveAll();
          this.plugin.refreshServiceFolders();
        }),
      );

  }

  private renderTemplates(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;
    void rerender;

    // ---------- Пути к шаблонам ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Пути к шаблонам') });

    new Setting(containerEl)
      .setName(t('Шаблон клиента'))
      .setDesc(t('Путь к файлу шаблона заметки клиента'))
      .addText((tx) =>
        tx.setValue(s.templateClient).onChange((v) => {
          s.templateClient = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Шаблон консультации'))
      .setDesc(t('Путь к файлу шаблона консультации'))
      .addText((tx) =>
        tx.setValue(s.templateConsultation).onChange((v) => {
          s.templateConsultation = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Шаблон ежедневника'))
      .setDesc(t('Путь к файлу шаблона ежедневника'))
      .addText((tx) =>
        tx.setValue(s.templateDaily).onChange((v) => {
          s.templateDaily = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Шаблон покупок'))
      .setDesc(t('Путь к файлу шаблона покупок'))
      .addText((tx) =>
        tx.setValue(s.templatePurchases).onChange((v) => {
          s.templatePurchases = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Шаблон рефлексии'))
      .setDesc(t('Путь к файлу шаблона рефлексии'))
      .addText((tx) =>
        tx.setValue(s.templateReflection).onChange((v) => {
          s.templateReflection = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Шаблон энциклопедии'))
      .setDesc(t('Путь к файлу шаблона энциклопедии'))
      .addText((tx) =>
        tx.setValue(s.templateEncyclopedia).onChange((v) => {
          s.templateEncyclopedia = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Шаблон книги'))
      .setDesc(t('Путь к файлу шаблона книги'))
      .addText((tx) =>
        tx.setValue(s.templateBook).onChange((v) => {
          s.templateBook = v;
          void this.plugin.saveAll();
        }),
      );

    // ---------- Действия ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Действия') });

    new Setting(containerEl)
      .setName(t('Перезаписать шаблоны встроенными'))
      .setDesc(t('Заменяет файлы шаблонов встроенными версиями; ваши правки в шаблонах будут потеряны'))
      .addButton((btn) =>
        btn.setButtonText(t('Записать')).onClick(() => {
          new ConfirmModal(
            this.app,
            t('Перезаписать шаблоны?'),
            t('Файлы шаблонов будут заменены встроенными версиями; ваши правки в них будут потеряны'),
            () => {
              void this.plugin.createTemplateFiles();
            },
            t('Заменить'),
          ).open();
        }),
      );

  }

  private renderLibrary(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;

    new Setting(containerEl)
      .setName(t('Источник книг'))
      .setDesc(t('Где искать книги'))
      .addDropdown((dd) => {
        dd.addOption('all', t('Все источники'));
        dd.addOption('openlibrary', t('Open Library'));
        dd.addOption('calibre', t('Calibre-Web (OPDS)'));
        dd.addOption('google', t('Google Books'));
        dd.addOption('litres', t('ЛитРес'));
        dd.setValue(s.librarySource);
        dd.onChange((v) => {
          s.librarySource = v as PcrmSettings['librarySource'];
          void this.plugin.saveAll();
        });
      });

    new Setting(containerEl)
      .setName(t('Адрес библиотеки'))
      .setDesc(t('URL Calibre-Web для OPDS-поиска'))
      .addText((tx) =>
        tx.setValue(s.libraryUrl).onChange((v) => {
          s.libraryUrl = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Логин'))
      .setDesc(t('Учётная запись Calibre-Web (если требуется)'))
      .addText((tx) =>
        tx.setValue(s.libraryUser).onChange((v) => {
          s.libraryUser = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Пароль'))
      .setDesc(t('Пароль учётной записи Calibre-Web'))
      .addText((tx) => {
        tx.inputEl.type = 'password';
        return tx.setValue(s.libraryPassword).onChange((v) => {
          s.libraryPassword = v;
          void this.plugin.saveAll();
        });
      });

    new Setting(containerEl)
      .setName(t('Импорт из Goodreads'))
      .setDesc(t('Создать заметки книг из CSV-выгрузки'))
      .addButton((bt) =>
        bt.setButtonText(t('Импортировать')).onClick(() => {
          this.plugin.openBookImport();
        }),
      );

    new Setting(containerEl)
      .setName(t('Полка'))
      .setDesc(t('Сетка обложек с фильтрами по статусу, автору и тегам'))
      .addButton((bt) =>
        bt.setButtonText(t('Открыть полку')).onClick(() => {
          this.plugin.openBookShelf();
        }),
      );

    new Setting(containerEl)
      .setName(t('Синхронизация с Calibre-Web'))
      .setDesc(t('Забрать серии и теги, отметить прочитанное на сервере'))
      .addButton((bt) =>
        bt.setButtonText(t('Запустить синхронизацию')).onClick(() => {
          void this.plugin.runCalibreSync();
        }),
      );

    new Setting(containerEl)
      .setName(t('Скачивать обложки'))
      .setDesc(t('Сохранять обложку книги в папку обложек'))
      .addToggle((tg) =>
        tg.setValue(s.libraryDownloadCovers).onChange((v) => {
          s.libraryDownloadCovers = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Скачивать файлы книг'))
      .setDesc(t('Сохранять файл книги в служебную папку файлов'))
      .addToggle((tg) =>
        tg.setValue(s.libraryDownloadFiles).onChange((v) => {
          s.libraryDownloadFiles = v;
          void this.plugin.saveAll();
        }),
      );

  }

  private renderSync(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;

    // ---------- Синхронизация ----------

    // статус: результат последней проверки соединения и время последнего обмена
    const statusLines: string[] = [];
    const st = this.plugin.syncStatus;
    if (st) statusLines.push(`${st.ok ? '✓' : '⚠'} ${st.message}`);
    else statusLines.push(t('Соединение не проверялось'));
    if (this.plugin.lastSyncAt > 0) {
      const d = new Date(this.plugin.lastSyncAt);
      const p = (n: number): string => String(n).padStart(2, '0');
      statusLines.push(
        `${t('Последний обмен')}: ${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`,
      );
    } else {
      statusLines.push(t('Обменов ещё не было'));
    }
    containerEl.createEl('div', { cls: 'pcrm-sync-status', text: statusLines.join('\n') });

    new Setting(containerEl)
      .setName(t('Включить синхронизацию'))
      .setDesc(t('Обмен файлами с сервером по расписанию и по событиям'))
      .addToggle((tg) =>
        tg.setValue(s.syncEnabled).onChange((v) => {
          s.syncEnabled = v;
          void this.plugin.saveAll();
          if (v) this.plugin.startSyncTimer();
        }),
      );

    // ---------- Подключение ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Подключение') });

    new Setting(containerEl)
      .setName(t('Сервис'))
      .setDesc(t('Адрес WebDAV подставляется автоматически'))
      .addDropdown((dd) =>
        dd
          .addOption('nextcloud', 'Nextcloud')
          .addOption('yadisk', t('Яндекс Диск'))
          .addOption('other', t('Другой (вручную)'))
          .setValue(s.syncProvider ?? 'nextcloud')
          .onChange((v) => {
            s.syncProvider = v === 'yadisk' || v === 'other' ? v : 'nextcloud';
            void this.plugin.saveAll();
            rerender();
          }),
      );

    if ((s.syncProvider ?? 'nextcloud') === 'nextcloud') {
      new Setting(containerEl)
        .setName(t('Адрес сервера Nextcloud'))
        .setDesc(t('Адрес облака без пути к WebDAV'))
        .addText((tx) =>
          tx.setValue(s.syncServer).onChange((v) => {
            s.syncServer = v;
            if (v.trim().toLowerCase().startsWith('http://')) {
              new Notice(t('Адрес без https: пароль передаётся открытым текстом'));
            }
            void this.plugin.saveAll();
          }),
        );
    } else if (s.syncProvider === 'other') {
      new Setting(containerEl)
        .setName(t('Адрес сервера'))
        .setDesc(t('WebDAV-адрес целиком, без пути к папке-контейнеру'))
        .addText((tx) =>
          tx.setValue(s.syncUrl).onChange((v) => {
            s.syncUrl = v;
            if (v.trim().toLowerCase().startsWith('http://')) {
              new Notice(t('Адрес без https: пароль передаётся открытым текстом'));
            }
            void this.plugin.saveAll();
          }),
        );
    }

    new Setting(containerEl)
      .setName(t('Пользователь'))
      .setDesc(t('Имя пользователя WebDAV'))
      .addText((tx) =>
        tx.setValue(s.syncUser).onChange((v) => {
          s.syncUser = v;
          void this.plugin.saveAll();
        }),
      );

    // подсказка пароля зависит от выбранного сервиса
    const passwordDesc =
      (s.syncProvider ?? 'nextcloud') === 'nextcloud'
        ? t('Пароль приложения Nextcloud: Настройки → Безопасность → Пароли приложений')
        : s.syncProvider === 'yadisk'
          ? t('Пароль приложения Яндекс ID: Безопасность → Пароли приложений → WebDAV')
          : t('Пароль или токен доступа к WebDAV');
    new Setting(containerEl)
      .setName(t('Пароль приложения'))
      .setDesc(passwordDesc)
      .addText((tx) => {
        tx.setValue(s.syncPassword).onChange((v) => {
          s.syncPassword = v;
          void this.plugin.saveAll();
        });
        tx.inputEl.setAttribute('type', 'password');
      });

    new Setting(containerEl)
      .setName(t('Папка на сервере'))
      .setDesc(t('Имя папки-контейнера на сервере; при смене журнал сбрасывается'))
      .addText((tx) =>
        tx.setValue(s.syncFolder).onChange((v) => {
          const next = v.trim();
          if (next === s.syncFolder) return;
          s.syncFolder = next;
          void this.plugin.resetSyncJournal();
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Проверить соединение'))
      .setDesc(t('Выполняет тестовый запрос к серверу'))
      .addButton((btn) =>
        btn.setButtonText(t('Проверить')).onClick(() => {
          void this.plugin.testConnection().then(() => rerender());
        }),
      );

    // ---------- Расписание ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Расписание') });

    const intervalWrap = containerEl.createEl('div', { cls: 'pcrm-slider-wrap' });
    const intervalValue = intervalWrap.createEl('span', {
      cls: 'pcrm-slider-value',
      text: `${s.syncIntervalMinutes} ${t('мин')}`,
    });
    new Setting(intervalWrap)
      .setName(t('Интервал фоновой синхронизации, минут'))
      .setDesc(t('Как часто проверять сервер'))
      .addSlider((sl) =>
        sl.setLimits(1, 5, 1)
          .setValue(s.syncIntervalMinutes)
          .setDynamicTooltip()
          .onChange((v) => {
            s.syncIntervalMinutes = v;
            intervalValue.setText(`${v} ${t('мин')}`);
            void this.plugin.saveAll();
          }),
      );

    const delayWrap = containerEl.createEl('div', { cls: 'pcrm-slider-wrap' });
    const delayValue = delayWrap.createEl('span', {
      cls: 'pcrm-slider-value',
      text: `${s.syncStartDelaySeconds} ${t('сек')}`,
    });
    new Setting(delayWrap)
      .setName(t('Задержка первого запуска, секунд'))
      .setDesc(t('Пауза после запуска Obsidian, чтобы обмен не мешал открытию'))
      .addSlider((sl) =>
        sl.setLimits(3, 60, 1)
          .setValue(s.syncStartDelaySeconds)
          .setDynamicTooltip()
          .onChange((v) => {
            s.syncStartDelaySeconds = v;
            delayValue.setText(`${v} ${t('сек')}`);
            void this.plugin.saveAll();
          }),
      );

    // ---------- Удаления ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Удаления') });

    new Setting(containerEl)
      .setName(t('Удалять файлы на другой стороне'))
      .setDesc(t('Удалите файл в хранилище — он удалится и на сервере (и наоборот); свежие правки после последнего обмена защищены'))
      .addToggle((tg) =>
        tg.setValue(s.syncTwoWayDelete).onChange((v) => {
          if (!v) {
            // выключение — без подтверждений
            s.syncTwoWayDelete = false;
            void this.plugin.saveAll();
            return;
          }
          tg.setValue(false);
          new ConfirmModal(
            this.app,
            t('Включить удаление на другой стороне?'),
            t('При следующем обмене файлы, удалённые на одной стороне, будут удалены и на другой. Убедитесь, что есть резервная копия'),
            () => {
              s.syncTwoWayDelete = true;
              void this.plugin.saveAll();
            },
            t('Включить'),
          ).open();
        }),
      );

    // ---------- Шифрование ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Шифрование') });

    new Setting(containerEl)
      .setName(t('Шифровать данные при синхронизации'))
      .setDesc(t('Файлы на сервере хранятся зашифрованными (AES-256-GCM). Пароль не восстанавливается: без него данные на сервере недоступны. На каждом устройстве введите тот же пароль'))
      .addToggle((tg) =>
        tg.setValue(s.encryption.enabled).onChange((v) => {
          if (v === s.encryption.enabled) return;
          if (v) {
            tg.setValue(false);
            new EncryptionPasswordModal(
              this.app,
              (pw) => {
                if (pw === null) return;
                void this.plugin.crypto.enable(pw).then(() => {
                  new Notice(t('Шифрование включено: файлы перезальются на сервер при следующем обмене'));
                  rerender();
                });
              },
              { title: t('Задайте пароль шифрования'), confirm: true },
            ).open();
          } else {
            new ConfirmModal(
              this.app,
              t('Отключить шифрование?'),
              t('При следующем обмене все файлы перезальются на сервер в открытом виде'),
              () => {
                void this.plugin.crypto.disable().then(rerender);
              },
              t('Отключить'),
            ).open();
          }
        }),
      );

    if (s.encryption.enabled) {
      new Setting(containerEl)
        .setName(t('Не запрашивать пароль повторно'))
        .setDesc(t('Выведенный ключ шифрования сохраняется в профиле Obsidian этого устройства: пароль спрашивается один раз. Сам пароль нигде не хранится'))
        .addToggle((tg) =>
          tg.setValue(s.encryption.rememberKey).onChange((v) => {
            s.encryption.rememberKey = v;
            if (!v) this.plugin.crypto.forgetStoredKeys();
            void this.plugin.saveAll();
          }),
        );

      new Setting(containerEl)
        .setName(t('Забыть ключ на этом устройстве'))
        .setDesc(t('Удаляет сохранённый ключ из профиля: следующий обмен запросит пароль заново'))
        .addButton((btn) =>
          btn.setButtonText(t('Забыть')).onClick(() => {
            new ConfirmModal(
              this.app,
              t('Забыть сохранённый ключ?'),
              t('Следующий обмен запросит пароль шифрования заново'),
              () => {
                this.plugin.crypto.forgetStoredKeys();
                new Notice(t('Ключ удалён из профиля этого устройства'));
              },
              t('Забыть'),
            ).open();
          }),
        );

      new Setting(containerEl)
        .setName(t('Сменить пароль шифрования'))
        .setDesc(t('Файлы на сервере будут перезалиты новым паролем при следующем обмене; на других устройствах введите новый пароль'))
        .addButton((btn) =>
          btn.setButtonText(t('Сменить')).onClick(() => {
            new EncryptionPasswordModal(
              this.app,
              (pw) => {
                if (pw === null) return;
                void this.plugin.crypto.changePassword(pw).then(() => {
                  new Notice(t('Пароль сменён: файлы перезальются при следующем обмене'));
                  rerender();
                });
              },
              { title: t('Новый пароль шифрования'), confirm: true },
            ).open();
          }),
        );
      if (s.encryption.pending === 'encrypt') {
        containerEl.createEl('div', {
          cls: 'pcrm-sync-status',
          text: t('Следующий обмен перезальет файлы зашифрованными'),
        });
      } else if (s.encryption.pending === 'plain') {
        containerEl.createEl('div', {
          cls: 'pcrm-sync-status',
          text: t('Следующий обмен перезальет файлы в открытом виде'),
        });
      }
    }

    // ---------- Действия ----------
    containerEl.createEl('div', { cls: 'pcrm-settings-group-title', text: t('Действия') });

    new Setting(containerEl)
      .setName(t('Синхронизировать сейчас'))
      .setDesc(t('Запускает обмен немедленно, без ожидания интервала'))
      .addButton((btn) =>
        btn.setButtonText(t('Запустить')).onClick(() => {
          void this.plugin.syncNow(true);
        }),
      );

    new Setting(containerEl)
      .setName(t('Загрузить с сервера'))
      .setDesc(t('Заменяет локальные файлы версиями с сервера; правки, не выгруженные на сервер, будут потеряны'))
      .addButton((btn) =>
        btn.setButtonText(t('Загрузить')).onClick(() => {
          new ConfirmModal(
            this.app,
            t('Загрузить с сервера?'),
            t('Версии с сервера перезапишут локальные файлы; правки, не выгруженные на сервер, будут потеряны'),
            () => {
              void this.plugin.syncFromServer();
            },
            t('Загрузить'),
          ).open();
        }),
      );

    new Setting(containerEl)
      .setName(t('Выгрузить на сервер'))
      .setDesc(t('Заменяет файлы на сервере локальными версиями; изменения на сервере будут потеряны'))
      .addButton((btn) =>
        btn.setButtonText(t('Выгрузить')).onClick(() => {
          new ConfirmModal(
            this.app,
            t('Выгрузить на сервер?'),
            t('Локальные версии перезапишут файлы на сервере; изменения на сервере будут потеряны'),
            () => {
              void this.plugin.syncToServer();
            },
            t('Выгрузить'),
          ).open();
        }),
      );

    // ---------- Дополнительно ----------
    const adv = containerEl.createEl('details', { cls: 'pcrm-advanced' });
    adv.createEl('summary', { text: t('Дополнительно') });
    const advBody = adv.createEl('div');

    new Setting(advBody)
      .setName(t('Лимит папок синхронизации'))
      .setDesc(t('Предохранитель обхода сервера: сколько папок максимум берётся за один обмен. От 100 до 100000'))
      .addText((tx) =>
        tx.setValue(String(s.syncMaxDirs)).onChange((v) => {
          const n = Math.round(Number(v));
          if (!Number.isFinite(n)) return;
          s.syncMaxDirs = Math.min(100000, Math.max(100, n));
          void this.plugin.saveAll();
        }),
      );

    new Setting(advBody)
      .setName(t('Сбросить журнал синхронизации'))
      .setDesc(t('Первый обмен после сброса сравнит все файлы по содержимому; безопасно, но дольше'))
      .addButton((btn) =>
        btn.setButtonText(t('Сбросить')).onClick(() => {
          new ConfirmModal(
            this.app,
            t('Сбросить журнал синхронизации?'),
            t('Первый обмен после сброса сравнит все файлы по содержимому. Это безопасно, но может занять время'),
            () => {
              void this.plugin.resetSyncJournal().then(() => {
                new Notice(t('Журнал сброшен'));
              });
            },
            t('Сбросить'),
          ).open();
        }),
      );
  }

}
