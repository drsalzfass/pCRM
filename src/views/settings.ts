import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type PcrmPlugin from '../main';
import { openSettingsSection, type SettingsSection } from './settings_window';
import { t, setLanguage } from '../i18n';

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

  consultationCost: number;
  consultationDuration: number;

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
  folderProjects: 'Проекты',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
  folderPurchases: 'Покупки',
  folderNotes: 'Заметки',
  folderBooks: 'Книги',
  folderLearning: 'Обучение',
  subfolderLectures: 'Лекции',
  subfolderSeminars: 'Семинары',
  subfolderTrainings: 'Тренинги',
  folderFiles: '_ФАЙЛЫ',

  templateClient: '_ШАБЛОНЫ/Клиент.md',
  templateConsultation: '_ШАБЛОНЫ/Консультация.md',
  templateDaily: '_ШАБЛОНЫ/Ежедневник.md',
  templatePurchases: '_ШАБЛОНЫ/Покупки.md',

  consultationCost: 3000,
  consultationDuration: 50,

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
  | 'folderProjects'
  | 'folderEncyclopedia'
  | 'folderJournal'
  | 'folderPurchases'
  | 'folderNotes'
  | 'folderBooks'
  | 'folderLearning'
  | 'subfolderLectures'
  | 'subfolderSeminars'
  | 'subfolderTrainings'
  | 'folderFiles'
  | 'templateClient'
  | 'templateConsultation'
  | 'templateDaily'
  | 'templatePurchases'
> {
  if (lang === 'en') {
    return {
      folderPractice: 'Practice',
      subfolderClients: 'Clients',
      subfolderConsultations: 'Consultations',
      folderProjects: 'Projects',
      folderEncyclopedia: 'Encyclopedia',
      folderJournal: 'Journal',
      folderPurchases: 'Purchases',
      folderNotes: 'Notes',
      folderBooks: 'Books',
      folderLearning: 'Learning',
      subfolderLectures: 'Lectures',
      subfolderSeminars: 'Seminars',
      subfolderTrainings: 'Trainings',
      folderFiles: '_FILES',
      templateClient: '_TEMPLATES/Client.md',
      templateConsultation: '_TEMPLATES/Consultation.md',
      templateDaily: '_TEMPLATES/Journal.md',
      templatePurchases: '_TEMPLATES/Purchases.md',
    };
  }
  return {
    folderPractice: 'Практика',
    subfolderClients: 'Клиенты',
    subfolderConsultations: 'Консультации',
    folderProjects: 'Проекты',
    folderEncyclopedia: 'Энциклопедия',
    folderJournal: 'Ежедневник',
    folderPurchases: 'Покупки',
    folderNotes: 'Заметки',
    folderBooks: 'Книги',
    folderLearning: 'Обучение',
    subfolderLectures: 'Лекции',
    subfolderSeminars: 'Семинары',
    subfolderTrainings: 'Тренинги',
    folderFiles: '_ФАЙЛЫ',
    templateClient: '_ШАБЛОНЫ/Клиент.md',
    templateConsultation: '_ШАБЛОНЫ/Консультация.md',
    templateDaily: '_ШАБЛОНЫ/Ежедневник.md',
    templatePurchases: '_ШАБЛОНЫ/Покупки.md',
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

    // ---------- Общие ----------

    new Setting(containerEl)
      .setName(t('Язык интерфейса'))
      .setDesc(t('Русский или английский'))
      .addDropdown((dd) =>
        dd
          .addOption('ru', t('Русский'))
          .addOption('en', t('Английский'))
          .setValue(s.language)
          .onChange((v) => {
            const next: 'ru' | 'en' = v === 'en' ? 'en' : 'ru';
            if (next === s.language) return;
            // снимок фактических имён ДО перезаписи: по нему ищем папки на диске
            const fromNames = {
              folderPractice: s.folderPractice,
              subfolderClients: s.subfolderClients,
              subfolderConsultations: s.subfolderConsultations,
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
            };
            const oldLang = s.language;
            s.language = next;
            setLanguage(next);
            Object.assign(s, languageFolderNames(next));
            void this.plugin.saveAll();
            void this.plugin.renameLanguageFolders(fromNames);
            this.plugin.refreshServiceFolders();
            this.display(); rerender();
          }),
      );

    new Setting(containerEl)
      .setName(t('Открывать главную страницу при запуске'))
      .setDesc(t('Главная страница открывается сразу после старте Obsidian'))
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

    // ---------- Консультации ----------

    const costWrap = containerEl.createEl('div', { cls: 'pcrm-slider-wrap' });
    const costValue = costWrap.createEl('span', {
      cls: 'pcrm-slider-value',
      text: `${String(s.consultationCost).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} \u20BD`,
    });
    new Setting(costWrap)
      .setName(t('Базовая цена консультации'))
      .setDesc(t('От 0 до 10 000 \u20BD с шагом 100 \u20BD'))
      .addSlider((sl) =>
        sl.setLimits(0, 10000, 100)
          .setValue(s.consultationCost)
          .setDynamicTooltip()
          .onChange((v) => {
            s.consultationCost = v;
            costValue.setText(`${String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} \u20BD`);
            void this.plugin.saveAll();
          }),
      );

    const durWrap = containerEl.createEl('div', { cls: 'pcrm-slider-wrap' });
    const durValue = durWrap.createEl('span', {
      cls: 'pcrm-slider-value',
      text: `${s.consultationDuration} ${t('мин')}`,
    });
    new Setting(durWrap)
      .setName(t('Время консультации'))
      .setDesc(t('От 15 до 180 минут с шагом 5 минут'))
      .addSlider((sl) =>
        sl.setLimits(15, 180, 5)
          .setValue(s.consultationDuration)
          .setDynamicTooltip()
          .onChange((v) => {
            s.consultationDuration = v;
            durValue.setText(`${v} ${t('мин')}`);
            void this.plugin.saveAll();
          }),
      );

  }

  private renderFolders(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;

    // ---------- Папки ----------

    // Четвёртый элемент — признак подпапки: строка сдвигается и
    // подчёркивается линией, чтобы было видно, к какой папке она относится.
    const folderFields: Array<[keyof PcrmSettings, string, string, boolean?]> = [
      ['folderPractice', 'Практика', 'Основная папка клиентов и консультаций'],
      ['subfolderClients', 'Клиенты', 'Подпапка папки «Практика»', true],
      ['subfolderConsultations', 'Консультации', 'Подпапка папки «Практика»', true],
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
      const setting = new Setting(containerEl).setName(t(label)).setDesc(t(desc));
      if (isSub) setting.setClass('pcrm-sub-setting');
      setting.addText((tx) => {
        tx.setValue(String(s[key])).onChange((v) => {
          (s as unknown as Record<string, unknown>)[key] = v;
          void this.plugin.saveAll();
        });
        tx.inputEl.addEventListener('blur', () => this.plugin.refreshFolderIcons());
      });
    }

    new Setting(containerEl)
      .setName(t('Создать структуру'))
      .setDesc(t('Создаёт все папки и файлы шаблонов по текущим настройкам'))
      .addButton((btn) =>
        btn.setButtonText(t('Создать')).onClick(() => {
          void this.plugin.createStructure();
        }),
      );

    new Setting(containerEl)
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

    // ---------- Шаблоны ----------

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
      .setName(t('Перезаписать шаблоны встроенными'))
      .setDesc(t('Заменяет файлы шаблонов актуальными встроенными версиями'))
      .addButton((btn) =>
        btn.setButtonText(t('Записать')).onClick(() => {
          void this.plugin.createTemplateFiles();
        }),
      );

  }

  private renderSync(containerEl: HTMLElement, rerender: () => void): void {
    const s = this.plugin.settings;

    // ---------- Синхронизация ----------

    new Setting(containerEl)
      .setName(t('Синхронизация включена'))
      .setDesc(t('Обмен файлами с сервером по расписанию и по событиям'))
      .addToggle((tg) =>
        tg.setValue(s.syncEnabled).onChange((v) => {
          s.syncEnabled = v;
          void this.plugin.saveAll();
          if (v) this.plugin.startSyncTimer();
        }),
      );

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

    new Setting(containerEl)
      .setName(t('Пароль приложения'))
      .setDesc(t('Пароль или токен доступа к WebDAV'))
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

    const intervalWrap = containerEl.createEl('div', { cls: 'pcrm-slider-wrap' });
    const intervalValue = intervalWrap.createEl('span', {
      cls: 'pcrm-slider-value',
      text: `${s.syncIntervalMinutes} ${t('мин')}`,
    });
    new Setting(intervalWrap)
      .setName(t('Интервал фоновой синхронизации, минут'))
      .setDesc(t('От 1 до 5 минут'))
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
      .setDesc(t('От 3 до 60 секунд после старта Obsidian'))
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

    new Setting(containerEl)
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

    new Setting(containerEl)
      .setName(t('Синхронизировать удаления'))
      .setDesc(t('Удаление на одной стороне приводит к удалению на другой; свежие правки защищены'))
      .addToggle((tg) =>
        tg.setValue(s.syncTwoWayDelete).onChange((v) => {
          s.syncTwoWayDelete = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Проверить соединение'))
      .setDesc(t('Выполняет тестовый запрос к серверу'))
      .addButton((btn) =>
        btn.setButtonText(t('Проверить')).onClick(() => {
          void this.plugin.testConnection();
        }),
      );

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
      .setDesc(t('Односторонний обмен: сервер перезаписывает локальные файлы'))
      .addButton((btn) =>
        btn.setButtonText(t('Загрузить')).onClick(() => {
          void this.plugin.syncFromServer();
        }),
      );

    new Setting(containerEl)
      .setName(t('Выгрузить на сервер'))
      .setDesc(t('Односторонний обмен: локальные файлы перезаписывают сервер'))
      .addButton((btn) =>
        btn.setButtonText(t('Выгрузить')).onClick(() => {
          void this.plugin.syncToServer();
        }),
      );

    new Setting(containerEl)
      .setName(t('Сбросить журнал синхронизации'))
      .setDesc(t('Полный обмен при следующем запуске: сравнение по содержимому'))
      .addButton((btn) =>
        btn.setButtonText(t('Сбросить')).onClick(() => {
          void this.plugin.resetSyncJournal().then(() => {
            new Notice(t('Журнал сброшен'));
          });
        }),
      );
  }

}
