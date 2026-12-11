import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type PcrmPlugin from '../main';
import { t, setLanguage } from '../i18n';

export interface PcrmSettings {
  language: 'ru' | 'en';
  showHomeOnStart: boolean;
  useCalendar: boolean;

  folderPractice: string;
  subfolderClients: string;
  subfolderConsultations: string;
  folderProjects: string;
  folderEncyclopedia: string;
  folderJournal: string;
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

  syncEnabled: boolean;
  syncProvider: 'nextcloud' | 'yadisk' | 'other';
  syncServer: string;
  syncUrl: string;
  syncUser: string;
  syncPassword: string;
  syncFolder: string;
  syncIntervalMinutes: number;
  syncStartDelaySeconds: number;
  syncTwoWayDelete: boolean;

  hideServiceFolders: boolean;
  showServiceFolderButton: boolean;
}

export const DEFAULT_SETTINGS: PcrmSettings = {
  language: 'ru',
  showHomeOnStart: true,
  useCalendar: true,

  folderPractice: 'Практика',
  subfolderClients: 'Клиенты',
  subfolderConsultations: 'Консультации',
  folderProjects: 'Проекты',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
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

  syncEnabled: false,
  syncProvider: 'nextcloud',
  syncServer: '',
  syncUrl: '',
  syncUser: '',
  syncPassword: '',
  syncFolder: 'pCRM',
  syncIntervalMinutes: 3,
  syncStartDelaySeconds: 10,
  syncTwoWayDelete: true,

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
> {
  if (lang === 'en') {
    return {
      folderPractice: 'Practice',
      subfolderClients: 'Clients',
      subfolderConsultations: 'Consultations',
      folderProjects: 'Projects',
      folderEncyclopedia: 'Encyclopedia',
      folderJournal: 'Journal',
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
    };
  }
  return {
    folderPractice: 'Практика',
    subfolderClients: 'Клиенты',
    subfolderConsultations: 'Консультации',
    folderProjects: 'Проекты',
    folderEncyclopedia: 'Энциклопедия',
    folderJournal: 'Ежедневник',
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
    const s = this.plugin.settings;

    // ---------- Общие ----------
    new Setting(containerEl).setName(t('Общие')).setHeading();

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
            };
            const oldLang = s.language;
            s.language = next;
            setLanguage(next);
            Object.assign(s, languageFolderNames(next));
            void this.plugin.saveAll();
            void this.plugin.renameLanguageFolders(fromNames);
            this.plugin.refreshServiceFolders();
            this.display();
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

    new Setting(containerEl)
      .setName(t('Календарь'))
      .setDesc(t('Показывать иконку календаря в ленте и открывать панель'))
      .addToggle((tg) =>
        tg.setValue(s.useCalendar).onChange((v) => {
          s.useCalendar = v;
          void this.plugin.saveAll();
          this.plugin.refreshCalendarUi();
        }),
      );

    // ---------- Папки ----------
    new Setting(containerEl).setName(t('Папки')).setHeading();

    // Четвёртый элемент — признак подпапки: строка сдвигается и
    // подчёркивается линией, чтобы было видно, к какой папке она относится.
    const folderFields: Array<[keyof PcrmSettings, string, string, boolean?]> = [
      ['folderPractice', 'Практика', 'Основная папка клиентов и консультаций'],
      ['subfolderClients', 'Клиенты', 'Подпапка папки «Практика»', true],
      ['subfolderConsultations', 'Консультации', 'Подпапка папки «Практика»', true],
      ['folderProjects', 'Проекты', 'Рабочие проекты'],
      ['folderEncyclopedia', 'Энциклопедия', 'Справочные заметки'],
      ['folderJournal', 'Ежедневник', 'Заметки дня по датам'],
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

    // ---------- Шаблоны ----------
    new Setting(containerEl).setName(t('Шаблоны')).setHeading();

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
      .setName(t('Перезаписать шаблоны встроенными'))
      .setDesc(t('Заменяет файлы шаблонов актуальными встроенными версиями'))
      .addButton((btn) =>
        btn.setButtonText(t('Записать')).onClick(() => {
          void this.plugin.createTemplateFiles();
        }),
      );

    // ---------- Синхронизация ----------
    new Setting(containerEl).setName(t('Синхронизация')).setHeading();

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
            this.display();
          }),
      );

    if ((s.syncProvider ?? 'nextcloud') === 'nextcloud') {
      new Setting(containerEl)
        .setName(t('Адрес сервера Nextcloud'))
        .setDesc(t('Адрес облака без пути к WebDAV'))
        .addText((tx) =>
          tx.setValue(s.syncServer).onChange((v) => {
            s.syncServer = v;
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

    new Setting(containerEl)
      .setName(t('Интервал фоновой синхронизации, минут'))
      .setDesc(t('От 1 до 5 минут; значения зажимаются в этот диапазон'))
      .addText((tx) =>
        tx.setValue(String(s.syncIntervalMinutes)).onChange((v) => {
          const n = Math.min(Math.max(Math.round(Number(v) || 3), 1), 5);
          s.syncIntervalMinutes = n;
          tx.setValue(String(n));
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Задержка первого запуска, секунд'))
      .setDesc(t('От 3 до 60 секунд после старта Obsidian'))
      .addText((tx) =>
        tx.setValue(String(s.syncStartDelaySeconds)).onChange((v) => {
          const n = Math.min(Math.max(Math.round(Number(v) || 10), 3), 60);
          s.syncStartDelaySeconds = n;
          tx.setValue(String(n));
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
