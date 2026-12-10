import {
  App,
  PluginSettingTab,
  Setting,
} from 'obsidian';
import { PLUGIN_VERSION } from '../constants';
import { t, setLanguage } from '../i18n';
import type PcrmPlugin from '../main';

// ---------- Настройки ----------

export interface PcrmSettings {
  language: string; // 'ru' | 'en'
  showHomeOnStart: boolean;
  useCalendar: boolean;

  folderPractice: string;
  folderEncyclopedia: string;
  folderJournal: string;
  folderNotes: string;
  folderBooks: string;
  folderLearning: string;
  folderProjects: string;
  folderFiles: string;

  templateClient: string;
  templateConsultation: string;
  templateDaily: string;

  syncEnabled: boolean;
  syncUrl: string;
  syncFolder: string;
  syncUser: string;
  syncPassword: string;
  syncIntervalMinutes: number;
}

export const DEFAULT_SETTINGS: PcrmSettings = {
  language: 'ru',
  showHomeOnStart: true,
  useCalendar: true,

  folderPractice: 'Практика',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
  folderNotes: 'Заметки',
  folderBooks: 'Книги',
  folderLearning: 'Обучение',
  folderProjects: 'Проекты',
  folderFiles: '_ФАЙЛЫ',

  templateClient: '_ШАБЛОНЫ/Клиент.md',
  templateConsultation: '_ШАБЛОНЫ/Консультация.md',
  templateDaily: '_ШАБЛОНЫ/Ежедневник.md',

  syncEnabled: false,
  syncUrl: '',
  syncFolder: 'ObsidianVault',
  syncUser: '',
  syncPassword: '',
  syncIntervalMinutes: 15,
};

// ---------- Шаблоны ----------

// ---------- Вкладка настроек ----------

export class PcrmSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: PcrmPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();

    // --- Язык ---
    new Setting(containerEl)
      .setName(t('Язык интерфейса'))
      .addDropdown((dd) => {
        dd.addOption('ru', t('Русский'));
        dd.addOption('en', t('English'));
        dd.setValue(s.language === 'en' ? 'en' : 'ru');
        dd.onChange((v) => {
          s.language = v;
          setLanguage(v === 'en' ? 'en' : 'ru');
          void this.plugin.saveAll();
          this.display(); // перерисовать вкладку на выбранном языке
        });
      });

    // --- Главная страница ---
    new Setting(containerEl).setName(t('Главная страница')).setHeading();
    new Setting(containerEl)
      .setName(t('Показывать главную страницу при запуске'))
      .addToggle((tg) =>
        tg.setValue(s.showHomeOnStart).onChange((v) => {
          s.showHomeOnStart = v;
          void this.plugin.saveAll();
        }),
      );
    new Setting(containerEl)
      .setName(t('Использовать календарь'))
      .setDesc(t('Боковая панель с месяцем и консультациями'))
      .addToggle((tg) =>
        tg.setValue(s.useCalendar).onChange((v) => {
          s.useCalendar = v;
          void this.plugin.saveAll();
          this.plugin.refreshCalendarUi();
        }),
      );

    // --- Папки ---
    new Setting(containerEl).setName(t('Папки')).setHeading();
    this.folderRow(containerEl, 'Практика', 'Клиенты и консультации',
      () => s.folderPractice, (v) => {
        s.folderPractice = v.trim() || 'Практика';
        this.plugin.refreshFolderIcons();
      });
    this.folderRow(containerEl, 'Энциклопедия', 'Справочные материалы',
      () => s.folderEncyclopedia, (v) => {
        s.folderEncyclopedia = v.trim() || 'Энциклопедия';
        this.plugin.refreshFolderIcons();
      });
    this.folderRow(containerEl, 'Ежедневник', 'Заметки по дням',
      () => s.folderJournal, (v) => {
        s.folderJournal = v.trim() || 'Ежедневник';
        this.plugin.refreshFolderIcons();
      });
    this.folderRow(containerEl, 'Заметки', 'Свободные заметки',
      () => s.folderNotes, (v) => {
        s.folderNotes = v.trim() || 'Заметки';
        this.plugin.refreshFolderIcons();
      });
    this.folderRow(containerEl, 'Книги', 'Конспекты и выписки',
      () => s.folderBooks, (v) => {
        s.folderBooks = v.trim() || 'Книги';
        this.plugin.refreshFolderIcons();
      });
    this.folderRow(containerEl, 'Обучение', 'Лекции, семинары и тренинги',
      () => s.folderLearning, (v) => {
        s.folderLearning = v.trim() || 'Обучение';
        this.plugin.refreshFolderIcons();
      });
    this.folderRow(containerEl, 'Проекты', 'Проекты и рабочие задачи',
      () => s.folderProjects, (v) => {
        s.folderProjects = v.trim() || 'Проекты';
        this.plugin.refreshFolderIcons();
      });
    // _ФАЙЛЫ из настроек убрана: имя фиксируется в умолчаниях,
    // папка по-прежнему создаётся и участвует в синхронизации.

    // --- Шаблоны ---
    new Setting(containerEl).setName(t('Шаблоны')).setHeading();
    new Setting(containerEl)
      .setName(t('Создать шаблоны'))
      .setDesc(t('Записывает шаблоны «Клиент», «Консультация» и «Ежедневник» заново'))
      .addButton((b) =>
        b.setButtonText(t('Создать')).onClick(() => void this.plugin.createTemplateFiles()),
      );
    this.textRow(containerEl, 'Шаблон клиента', () => s.templateClient, (v) => {
      s.templateClient = v.trim() || '_ШАБЛОНЫ/Клиент.md';
    });
    this.textRow(containerEl, 'Шаблон консультации', () => s.templateConsultation, (v) => {
      s.templateConsultation = v.trim() || '_ШАБЛОНЫ/Консультация.md';
    });
    this.textRow(containerEl, 'Шаблон ежедневника', () => s.templateDaily, (v) => {
      s.templateDaily = v.trim() || '_ШАБЛОНЫ/Ежедневник.md';
    });

    // --- Синхронизация ---
    new Setting(containerEl).setName(t('Синхронизация')).setHeading();
    new Setting(containerEl)
      .setName(t('Включить синхронизацию'))
      .setDesc(t('Синхронизация рабочих папок через WebDAV'))
      .addToggle((tg) =>
        tg.setValue(s.syncEnabled).onChange((v) => {
          s.syncEnabled = v;
          void this.plugin.saveAll();
          this.plugin.startSyncTimer();
          if (v) this.plugin.scheduleSync(1000);
        }),
      );
    this.textRow(containerEl, 'Адрес сервера', () => s.syncUrl, (v) => {
      s.syncUrl = v.trim();
    }, 'https://nextcloud.example.com');
    this.textRow(containerEl, 'Папка на сервере', () => s.syncFolder, (v) => {
      s.syncFolder = v.trim().replace(/^\/+|\/+$/g, '');
    }, 'ObsidianVault');
    this.textRow(containerEl, 'Логин', () => s.syncUser, (v) => {
      s.syncUser = v.trim();
    });
    new Setting(containerEl)
      .setName(t('Пароль'))
      .addText((tx) => {
        tx.inputEl.type = 'password';
        tx.setValue(s.syncPassword).onChange((v) => {
          s.syncPassword = v;
        });
      });
    new Setting(containerEl)
      .setName(t('Интервал синхронизации, мин'))
      .addText((tx) => {
        tx.inputEl.type = 'number';
        tx.setValue(String(s.syncIntervalMinutes)).onChange((v) => {
          const n = parseInt(v, 10);
          if (!Number.isNaN(n) && n >= 1) {
            s.syncIntervalMinutes = n;
            this.plugin.startSyncTimer();
          }
        });
      });
    new Setting(containerEl)
      .setName(t('Проверить соединение'))
      .addButton((b) =>
        b.setButtonText(t('Проверить')).onClick(() => void this.plugin.testConnection()),
      );
    new Setting(containerEl)
      .setName(t('Синхронизировать сейчас'))
      .setDesc(t('Выгрузить и загрузить изменения немедленно'))
      .addButton((b) =>
        b.setButtonText(t('Синхронизировать')).onClick(() => void this.plugin.syncNow(true)),
      );
    new Setting(containerEl)
      .setName(t('Сбросить журнал обмена'))
      .setDesc(t('Забыть отметки о состоянии файлов; следующая синхронизация сравнит всё заново'))
      .addButton((b) =>
        b.setButtonText(t('Сбросить')).onClick(() => void this.plugin.resetSyncJournal()),
      );

    // --- О плагине ---
    new Setting(containerEl).setName(t('О плагине')).setHeading();
    const info = containerEl.createDiv({ cls: 'pcrm-about' });
    info.createSpan({ text: `${t('Версия плагина')}: ${PLUGIN_VERSION}` });
  }

  /** Строка настроек с текстовым полем. */
  private textRow(
    containerEl: HTMLElement,
    name: string,
    get: () => string,
    set: (v: string) => void,
    placeholder = '',
  ): void {
    new Setting(containerEl).setName(t(name)).addText((tx) => {
      if (placeholder) tx.setPlaceholder(placeholder);
      tx.setValue(get()).onChange(set);
    });
  }

  /** Строка настроек для папки: имя, описание, поле, проверка занятости. */
  private folderRow(
    containerEl: HTMLElement,
    name: string,
    desc: string,
    get: () => string,
    set: (v: string) => void,
  ): void {
    new Setting(containerEl)
      .setName(t(name))
      .setDesc(t(desc))
      .addText((tx) => {
        tx.setValue(get()).onChange((v) => {
          const val = v.trim();
          tx.inputEl.toggleClass(
            'pcrm-input-error',
            FOLDER_ROW_TAKEN.has(val) && val !== get(),
          );
          set(v);
        });
      });
  }
}

export const FOLDER_ROW_TAKEN = new Set(['_ШАБЛОНЫ', '_ФАЙЛЫ']);
