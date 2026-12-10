import { App, PluginSettingTab, Setting } from 'obsidian';
import type PcrmPlugin from '../main';
import { t } from '../i18n';

export interface PcrmSettings {
  language: 'ru' | 'en';
  showHomeOnStart: boolean;
  useCalendar: boolean;

  folderPractice: string;
  folderProjects: string;
  folderEncyclopedia: string;
  folderJournal: string;
  folderNotes: string;
  folderBooks: string;
  folderLearning: string;
  folderFiles: string;

  templateClient: string;
  templateConsultation: string;
  templateDaily: string;

  syncEnabled: boolean;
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
  folderProjects: 'Проекты',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
  folderNotes: 'Заметки',
  folderBooks: 'Книги',
  folderLearning: 'Обучение',
  folderFiles: '_ФАЙЛЫ',

  templateClient: '_ШАБЛОНЫ/Клиент.md',
  templateConsultation: '_ШАБЛОНЫ/Консультация.md',
  templateDaily: '_ШАБЛОНЫ/День.md',

  syncEnabled: false,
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
    containerEl.createEl('h2', { text: t('Общие') });

    new Setting(containerEl)
      .setName(t('Язык интерфейса'))
      .setDesc(t('Русский или английский'))
      .addDropdown((dd) =>
        dd
          .addOption('ru', t('Русский'))
          .addOption('en', t('Английский'))
          .setValue(s.language)
          .onChange((v) => {
            s.language = v === 'en' ? 'en' : 'ru';
            void this.plugin.saveAll();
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
    containerEl.createEl('h2', { text: t('Папки') });

    const folderFields: Array<[keyof PcrmSettings, string, string]> = [
      ['folderPractice', 'Практика', 'Основная папка клиентов и консультаций'],
      ['folderProjects', 'Проекты', 'Рабочие проекты'],
      ['folderEncyclopedia', 'Энциклопедия', 'Справочные заметки'],
      ['folderJournal', 'Ежедневник', 'Заметки дня по датам'],
      ['folderNotes', 'Заметки', 'Свободные заметки'],
      ['folderBooks', 'Книги', 'Конспекты и выписки'],
      ['folderLearning', 'Обучение', 'Лекции, семинары и тренинги'],
      ['folderFiles', '_ФАЙЛЫ', 'Служебная папка вложений'],
    ];
    for (const [key, label, desc] of folderFields) {
      new Setting(containerEl)
        .setName(t(label))
        .setDesc(t(desc))
        .addText((tx) => {
          tx.setValue(String(s[key])).onChange((v) => {
            (s as unknown as Record<string, unknown>)[key] = v;
            void this.plugin.saveAll();
          });
          tx.inputEl.addEventListener('blur', () => this.plugin.refreshFolderIcons());
        });
    }

    new Setting(containerEl)
      .setName(t('Служебные папки в проводнике'))
      .setDesc(t('Скрывает и показывает папки _ШАБЛОНЫ и _ФАЙЛЫ в проводнике'))
      .addToggle((tg) =>
        tg.setValue(s.hideServiceFolders).onChange((v) => {
          s.hideServiceFolders = v;
          void this.plugin.saveAll();
          this.plugin.refreshServiceFolders();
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
    containerEl.createEl('h2', { text: t('Шаблоны') });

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
      .setName(t('Шаблон дня'))
      .setDesc(t('Путь к файлу шаблона заметки дня'))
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
    containerEl.createEl('h2', { text: t('Синхронизация') });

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
      .setName(t('Адрес сервера'))
      .setDesc(t('WebDAV-адрес без пути к папке-контейнеру'))
      .addText((tx) =>
        tx.setValue(s.syncUrl).onChange((v) => {
          s.syncUrl = v;
          void this.plugin.saveAll();
        }),
      );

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
      .setDesc(t('Удаление на одной стороне приводит к удалению на другой'))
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
      .setName(t('Сбросить журнал синхронизации'))
      .setDesc(t('Полный обмен при следующем запуске: сравнение по содержимому'))
      .addButton((btn) =>
        btn.setButtonText(t('Сбросить')).onClick(() => {
          void this.plugin.resetSyncJournal();
        }),
      );
  }
}
