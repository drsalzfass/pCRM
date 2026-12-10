import {
  App,
  FuzzySuggestModal,
  ItemView,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
  TFile,
  TFolder,
  WorkspaceLeaf,
  moment,
  requestUrl,
  setIcon,
} from 'obsidian';
import { t } from './i18n';

const PLUGIN_VERSION = '1.3.31';

const VIEW_TYPE_PCRM_HOME = 'pcrm-home-view';
const VIEW_TYPE_PCRM_CALENDAR = 'pcrm-calendar-view';

// ---------- Настройки ----------

interface PcrmSettings {
  showHomeOnStart: boolean;
  useCalendar: boolean;

  folderPractice: string;
  folderEncyclopedia: string;
  folderJournal: string;
  folderNotes: string;
  folderBooks: string;
  folderLearning: string;
  folderFiles: string;

  templateClient: string;
  templateConsultation: string;

  syncEnabled: boolean;
  syncUrl: string;
  syncUser: string;
  syncPassword: string;
  syncIntervalMinutes: number;
}

const DEFAULT_SETTINGS: PcrmSettings = {
  showHomeOnStart: true,
  useCalendar: true,

  folderPractice: 'Практика',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
  folderNotes: 'Заметки',
  folderBooks: 'Книги',
  folderLearning: 'Обучение',
  folderFiles: '_ФАЙЛЫ',

  templateClient: '_ШАБЛОНЫ/Клиент.md',
  templateConsultation: '_ШАБЛОНЫ/Консультация.md',

  syncEnabled: false,
  syncUrl: '',
  syncUser: '',
  syncPassword: '',
  syncIntervalMinutes: 15,
};

// ---------- Шаблоны ----------

const CLIENT_TEMPLATE = `---
тип: клиент
создан: {{дата}}
---

# {{заголовок}}

## Контакты

- телефон: 
- email: 
- мессенджер: 

## Запрос

## Статус

- статус: активный
`;

const CONSULTATION_TEMPLATE = `---
тип: консультация
дата: {{дата}}
время: {{время}}
клиент: "[[{{клиент}}]]"
длительность: 
оплачено: 
---

# {{дата}} — {{клиент}}

## Запрос и цель встречи

## Что происходило

## Наблюдения и гипотезы

## Домашнее задание

## Следующая встреча
`;

// ---------- Штампы синхронизации ----------
/** m — локальное время изменения при последней синхронизации,
 *  r — время файла на сервере при последней синхронизации. */
interface Stamp {
  m: number;
  r: number;
}

interface DavEntry {
  path: string;
  isDir: boolean;
  mtime: number;
}

interface DavResponse {
  status: number;
  text: string;
  arrayBuffer: ArrayBuffer;
}

// ---------- Модальные окна ----------

class NameModal extends Modal {
  private value = '';

  constructor(
    app: App,
    private titleText: string,
    private onSubmit: (name: string) => void | Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.titleText);
    new Setting(this.contentEl).addText((tx) => {
      tx.setPlaceholder(t('Имя клиента')).onChange((v) => {
        this.value = v.trim();
      });
      tx.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void this.submit();
      });
      tx.inputEl.focus();
    });
    new Setting(this.contentEl)
      .addButton((b) =>
        b.setButtonText(t('Создать')).setCta().onClick(() => void this.submit()),
      )
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
  }

  private async submit(): Promise<void> {
    if (!this.value) return;
    this.close();
    await this.onSubmit(this.value);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class ClientPickerModal extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private plugin: PcrmPlugin,
    private onPick: (file: TFile) => void,
  ) {
    super(app);
    this.setPlaceholder(t('Выберите клиента'));
  }

  getItems(): TFile[] {
    const dir = this.plugin.app.vault.getAbstractFileByPath(
      `${this.plugin.settings.folderPractice}/Клиенты`,
    );
    const out: TFile[] = [];
    if (dir instanceof TFolder) {
      for (const child of dir.children) {
        if (child instanceof TFile && child.extension === 'md') out.push(child);
      }
    }
    return out.sort((a, b) => a.basename.localeCompare(b.basename, 'ru'));
  }

  getItemText(file: TFile): string {
    return file.basename;
  }

  onChooseItem(file: TFile): void {
    this.onPick(file);
  }
}

// ---------- Главная страница ----------

class HomeView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: PcrmPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_PCRM_HOME;
  }

  getDisplayText(): string {
    return t('Главная');
  }

  getIcon(): string {
    return 'layout-dashboard';
  }

  async onOpen(): Promise<void> {
    await this.render();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  private async render(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('pcrm-home');

    const h = moment().hour();
    const greeting =
      h < 12 ? t('Доброе утро') : h < 18 ? t('Добрый день') : t('Добрый вечер');
    root.createDiv({ cls: 'pcrm-home-greeting', text: greeting });
    root.createDiv({
      cls: 'pcrm-home-sub',
      text: t('Частная практика — всё в одном месте'),
    });

    const actions = [
      {
        icon: 'file-plus',
        label: t('Новая консультация'),
        run: () => void this.plugin.createConsultation(),
      },
      {
        icon: 'users',
        label: t('Клиенты'),
        run: () =>
          new ClientPickerModal(this.app, this.plugin, (file) => {
            const leaf = this.app.workspace.getLeaf('tab');
            if (leaf) void leaf.openFile(file);
          }).open(),
      },
      {
        icon: 'calendar',
        label: t('Календарь'),
        run: () => {
          if (!this.plugin.settings.useCalendar) {
            new Notice(t('Календарь отключён в настройках'));
            return;
          }
          void this.plugin.activateCalendarView();
        },
      },
      {
        icon: 'notebook-pen',
        label: t('Ежедневник'),
        run: () => void this.plugin.openDailyNote(moment().format('YYYY-MM-DD')),
      },
      {
        icon: 'refresh-cw',
        label: t('Синхронизировать сейчас'),
        run: () => void this.plugin.syncNow(true),
      },
    ];

    const grid = root.createDiv({ cls: 'pcrm-home-actions' });
    for (const a of actions) {
      const el = grid.createDiv({ cls: 'pcrm-home-action' });
      setIcon(el.createSpan({ cls: 'pcrm-home-action-icon' }), a.icon);
      el.createSpan({ cls: 'pcrm-home-action-label', text: a.label });
      el.addEventListener('click', a.run);
    }

    // статистика
    const clientsDir = this.app.vault.getAbstractFileByPath(
      `${this.plugin.settings.folderPractice}/Клиенты`,
    );
    let clientCount = 0;
    if (clientsDir instanceof TFolder) {
      clientCount = clientsDir.children.filter((c) => c instanceof TFile).length;
    }
    const consDir = this.app.vault.getAbstractFileByPath(
      `${this.plugin.settings.folderPractice}/Консультации`,
    );
    const monthPrefix = moment().format('YYYY-MM');
    let consCount = 0;
    if (consDir instanceof TFolder) {
      consCount = consDir.children.filter(
        (c) => c instanceof TFile && c.basename.startsWith(monthPrefix),
      ).length;
    }
    const last = this.plugin.lastSyncAt
      ? moment(this.plugin.lastSyncAt).format('DD.MM HH:mm')
      : t('ещё не было');

    const stats = root.createDiv({ cls: 'pcrm-home-stats' });
    stats.createSpan().setText(`${t('Клиентов')}: ${clientCount}`);
    stats.createSpan().setText(`${t('Консультаций за месяц')}: ${consCount}`);
    stats.createSpan().setText(`${t('Последняя синхронизация')}: ${last}`);
  }
}

// ---------- Календарь ----------

interface CalendarItem {
  file: TFile;
  date: string;   // ГГГГ-ММ-ДД
  time: string;   // ЧЧ:ММ или ''
  client: string; // имя клиента или ''
}

class CalendarView extends ItemView {
  private year: number;
  private month: number; // 0–11

  constructor(leaf: WorkspaceLeaf, private plugin: PcrmPlugin) {
    super(leaf);
    const now = moment();
    this.year = now.year();
    this.month = now.month();
  }

  getViewType(): string {
    return VIEW_TYPE_PCRM_CALENDAR;
  }

  getDisplayText(): string {
    return t('Календарь');
  }

  getIcon(): string {
    return 'calendar';
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass('pcrm-calendar');
    await this.render();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  private shiftMonth(delta: number): void {
    const d = moment({ year: this.year, month: this.month, day: 1 }).add(delta, 'month');
    this.year = d.year();
    this.month = d.month();
    void this.render();
  }

  /** Консультации текущего месяца по дням.
   *  Дата берётся из имени файла («ГГГГ-ММ-ДД ЧЧ-ММ …»), при её отсутствии —
   *  из frontmatter «дата»; время и клиент — из frontmatter. */
  private async itemsByMonth(): Promise<Map<string, CalendarItem[]>> {
    const map = new Map<string, CalendarItem[]>();
    const folder = `${this.plugin.settings.folderPractice}/Консультации`;
    const prefix = folder + '/';
    const monthPrefix = `${this.year}-${String(this.month + 1).padStart(2, '0')}-`;
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.startsWith(prefix));

    for (const file of files) {
      let date = '';
      let time = '';
      const m = file.basename.match(/^(\d{4}-\d{2}-\d{2})(?: (\d{2})-(\d{2}))?/);
      if (m) {
        if (!m[1].startsWith(monthPrefix)) continue;
        date = m[1];
        time = m[2] ? `${m[2]}:${m[3]}` : '';
      }
      let client = '';
      try {
        const text = await this.app.vault.read(file);
        if (!date) {
          const dm = text.match(/^дата:\s*"?(\d{4}-\d{2}-\d{2})/m);
          if (!dm || !dm[1].startsWith(monthPrefix)) continue;
          date = dm[1];
        }
        const tm = text.match(/^время:\s*"?(\d{1,2}:\d{2})/m);
        if (tm) time = tm[1].padStart(5, '0');
        // клиент: [[Имя]] или клиент: "Имя"
        const cm =
          text.match(/^клиент:\s*\[\[([^\]]+)\]\]/im) ??
          text.match(/^клиент:\s*"?([^"\n[]+?)"?\s*$/im);
        if (cm) client = (cm[1] ?? '').trim();
      } catch (e) {
        console.warn('[pCRM] консультация не прочитана:', e);
        continue;
      }
      const list = map.get(date) ?? [];
      list.push({ file, date, time, client });
      map.set(date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        a.time !== b.time
          ? a.time < b.time
            ? -1
            : 1
          : a.file.basename < b.file.basename
            ? -1
            : 1,
      );
    }
    return map;
  }

  private async render(): Promise<void> {
    const root = this.contentEl;
    root.empty();

    // --- шапка: назад, месяц, вперёд, «Сегодня» ---
    const header = root.createDiv({ cls: 'pcrm-cal-header' });
    header
      .createEl('button', { cls: 'pcrm-cal-nav', text: '‹' })
      .addEventListener('click', () => this.shiftMonth(-1));
    header
      .createEl('span', { cls: 'pcrm-cal-title' })
      .setText(`${moment.months()[this.month]} ${this.year}`);
    header
      .createEl('button', { cls: 'pcrm-cal-nav', text: '›' })
      .addEventListener('click', () => this.shiftMonth(1));
    header
      .createEl('button', { cls: 'pcrm-cal-today', text: t('Сегодня') })
      .addEventListener('click', () => {
        const now = moment();
        this.year = now.year();
        this.month = now.month();
        void this.render();
      });

    const grid = root.createDiv({ cls: 'pcrm-cal-grid' });

    // дни недели, начиная с понедельника
    const wd = moment.weekdaysShort();
    for (const d of [1, 2, 3, 4, 5, 6, 0]) {
      grid.createDiv({ cls: 'pcrm-cal-weekday', text: wd[d] });
    }

    const first = moment({ year: this.year, month: this.month, day: 1 });
    const offset = (first.day() + 6) % 7; // отступ до 1-го числа (Пн — первый столбец)
    for (let i = 0; i < offset; i++) {
      grid.createDiv({ cls: 'pcrm-cal-day pcrm-cal-empty' });
    }

    const today = moment().format('YYYY-MM-DD');
    const byDay = await this.itemsByMonth();

    for (let d = 1; d <= first.daysInMonth(); d++) {
      const date = moment({ year: this.year, month: this.month, day: d }).format('YYYY-MM-DD');
      const cell = grid.createDiv({
        cls: 'pcrm-cal-day' + (date === today ? ' pcrm-cal-today-cell' : ''),
      });
      cell.createDiv({ cls: 'pcrm-cal-daynum', text: String(d) });
      for (const item of byDay.get(date) ?? []) {
        cell
          .createDiv({
            cls: 'pcrm-cal-item',
            text: (item.time ? item.time + ' ' : '') + item.client,
          })
          .addEventListener('click', (e) => {
            e.stopPropagation();
            const leaf = this.app.workspace.getLeaf('tab');
            if (leaf) void leaf.openFile(item.file);
          });
      }
      // клик по дню (мимо консультации) — заметка дня
      cell.addEventListener('click', () => void this.plugin.openDailyNote(date));
    }

    // добиваем последнюю строку пустыми ячейками
    const total = offset + first.daysInMonth();
    const tail = (7 - (total % 7)) % 7;
    for (let i = 0; i < tail; i++) {
      grid.createDiv({ cls: 'pcrm-cal-day pcrm-cal-empty' });
    }
  }
}

// ---------- Плагин ----------

export default class PcrmPlugin extends Plugin {
  settings: PcrmSettings;
  lastSyncAt = 0;

  private fileStamps: Record<string, Stamp> = {};
  private syncing = false;
  private syncQueued = false;
  private syncTimer: number | null = null;
  private syncPeriodicId: number | null = null;
  private internalUntil = 0;

  private explorerObserver: MutationObserver | null = null;
  private iconTimer: number | null = null;
  private calendarRibbonEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new PcrmSettingTab(this.app, this));

    this.registerView(VIEW_TYPE_PCRM_HOME, (leaf) => new HomeView(leaf, this));
    this.registerView(VIEW_TYPE_PCRM_CALENDAR, (leaf) => new CalendarView(leaf, this));

    // лента
    this.addRibbonIcon('layout-dashboard', t('Главная'), () => {
      void this.openHomePage();
    });
    this.addRibbonIcon('refresh-cw', t('Синхронизировать сейчас'), () => {
      void this.syncNow(true);
    });
    if (this.settings.useCalendar) {
      this.calendarRibbonEl = this.addRibbonIcon('calendar', t('Календарь'), () => {
        void this.activateCalendarView();
      });
    }

    // команды
    this.addCommand({
      id: 'open-home-page',
      name: t('Открыть главную страницу'),
      callback: () => void this.openHomePage(),
    });
    this.addCommand({
      id: 'new-consultation',
      name: t('Новая консультация'),
      callback: () => void this.createConsultation(),
    });
    this.addCommand({
      id: 'new-client',
      name: t('Новый клиент'),
      callback: () => void this.createNewClient(),
    });
    this.addCommand({
      id: 'sync-now',
      name: t('Синхронизировать сейчас'),
      callback: () => void this.syncNow(true),
    });
    this.addCommand({
      id: 'open-calendar',
      name: t('Открыть календарь'),
      callback: () => {
        if (!this.settings.useCalendar) {
          new Notice(t('Календарь отключён в настройках'));
          return;
        }
        void this.activateCalendarView();
      },
    });

    // наблюдатели хранилища → отложенная синхронизация
    this.registerEvent(this.app.vault.on('modify', (f) => this.onVaultChanged(f)));
    this.registerEvent(this.app.vault.on('create', (f) => this.onVaultChanged(f)));
    this.registerEvent(this.app.vault.on('delete', (f) => this.onVaultChanged(f)));
    this.registerEvent(
      this.app.vault.on('rename', (f, oldPath) => {
        if (this.isInternal()) return;
        if (this.isSyncedPath(oldPath) || (f instanceof TFile && this.isSyncedPath(f.path))) {
          this.scheduleSync();
        }
      }),
    );

    // перестройка иконок при смене раскладки (проводник пересоздаётся)
    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.scheduleIconDecorate()),
    );

    this.app.workspace.onLayoutReady(() => {
      void this.ensureStructure().then(() => {
        this.decorateExplorer();
        this.watchExplorer();
      });
      this.startSyncTimer();
      if (this.settings.syncEnabled && this.settings.syncUrl.trim()) {
        this.scheduleSync(15_000);
      }
      if (this.settings.showHomeOnStart) void this.openHomePage();
    });
  }

  onunload(): void {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_PCRM_HOME);
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_PCRM_CALENDAR);
    if (this.syncTimer !== null) {
      window.clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.syncPeriodicId !== null) {
      window.clearInterval(this.syncPeriodicId);
      this.syncPeriodicId = null;
    }
    if (this.iconTimer !== null) {
      window.clearTimeout(this.iconTimer);
      this.iconTimer = null;
    }
    this.explorerObserver?.disconnect();
    this.explorerObserver = null;
  }

  // ---------- Настройки ----------

  private async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as
      | { settings?: Partial<PcrmSettings>; fileStamps?: Record<string, Stamp>; lastSync?: number }
      | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data?.settings ?? {});
    this.fileStamps = data?.fileStamps ?? {};
    this.lastSyncAt = data?.lastSync ?? 0;
  }

  async saveAll(): Promise<void> {
    await this.saveData({
      settings: this.settings,
      fileStamps: this.fileStamps,
      lastSync: this.lastSyncAt,
    });
  }

  // ---------- Папки ----------

  /** Создаёт рабочую структуру папок. Публично вызывается из onload. */
  async ensureStructure(): Promise<void> {
    const s = this.settings;
    const folders = [
      s.folderPractice,
      `${s.folderPractice}/Клиенты`,
      `${s.folderPractice}/Консультации`,
      s.folderEncyclopedia,
      s.folderJournal,
      s.folderNotes,
      s.folderBooks,
      `${s.folderLearning}/Лекции`,
      `${s.folderLearning}/Семинары`,
      `${s.folderLearning}/Тренинги`,
      s.folderFiles,
      '_ШАБЛОНЫ',
    ].filter((d) => d.trim().length > 0);
    for (const folder of folders) {
      try {
        await this.ensureFolder(folder);
      } catch (e) {
        console.error(`[pCRM] не удалось создать папку ${folder}:`, e);
      }
    }
  }

  /** Создаёт папку со всеми промежуточными уровнями. */
  async ensureFolder(path: string): Promise<void> {
    const parts = path.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(cur);
      if (existing instanceof TFolder) continue;
      try {
        await this.app.vault.createFolder(cur);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!msg.includes('already exists')) {
          console.error(`[pCRM] не удалось создать папку ${cur}:`, e);
          throw e;
        }
      }
    }
  }

  // ---------- Иконки папок ----------

  /** Иконки папок в проводнике; вся графика — в styles.css.
   *  Служебные _ШАБЛОНЫ и _ФАЙЛЫ — без иконок.
   *  parent — привязка по полному пути (для подпапок),
   *  без parent — по имени папки на любом уровне. */
  private static readonly FOLDER_ICONS: Array<{
    get: (s: PcrmSettings) => string;
    cls: string; // CSS-класс вида pcrm-folder-icon-<cls>
    parent?: (s: PcrmSettings) => string;
  }> = [
    { get: (s) => s.folderPractice, cls: 'practice' },
    { get: (s) => s.folderEncyclopedia, cls: 'encyclopedia' },
    { get: (s) => s.folderJournal, cls: 'journal' },
    { get: (s) => s.folderNotes, cls: 'notes' },
    { get: (s) => s.folderBooks, cls: 'books' },
    { get: (s) => s.folderLearning, cls: 'learning' },
    { get: () => 'Лекции', cls: 'lectures', parent: (s) => s.folderLearning },
    { get: () => 'Семинары', cls: 'seminars', parent: (s) => s.folderLearning },
    { get: () => 'Тренинги', cls: 'trainings', parent: (s) => s.folderLearning },
    { get: () => 'Клиенты', cls: 'clients', parent: (s) => s.folderPractice },
    { get: () => 'Консультации', cls: 'consultations', parent: (s) => s.folderPractice },
  ];

  /** Расставляет иконки рабочих папок в проводнике. */
  private decorateExplorer(): void {
    const leaf = this.app.workspace.getLeavesOfType('file-explorer')[0];
    if (!leaf) return;
    const container = leaf.view.containerEl;
    const iconByPath = new Map<string, string>();
    for (const item of PcrmPlugin.FOLDER_ICONS) {
      const name = item.get(this.settings).trim();
      if (!name) continue;
      if (item.parent) {
        const parent = item.parent(this.settings).replace(/\/+$/g, '');
        if (parent) iconByPath.set(`${parent}/${name}`.toLowerCase(), item.cls);
      } else {
        // Имя без родителя: совпадение по последнему сегменту пути
        iconByPath.set('>' + name.toLowerCase(), item.cls);
      }
    }
    const titles = container.querySelectorAll<HTMLElement>('.nav-folder-title');
    titles.forEach((el) => {
      const path = (el.getAttribute('data-path') || '').toLowerCase();
      const base = '>' + (path.split('/').pop() || '');
      const cls = iconByPath.get(path) ?? iconByPath.get(base);
      let holder = el.querySelector<HTMLElement>(':scope > .pcrm-folder-icon');
      if (!cls) {
        if (holder) holder.remove(); // папка перестала быть рабочей
        return;
      }
      if (!holder) {
        holder = el.createSpan({ cls: 'pcrm-folder-icon' });
        el.prepend(holder);
      }
      // Вид иконки целиком задаёт CSS-класс; смена типа — замена класса
      const wantCls = `pcrm-folder-icon-${cls}`;
      if (holder.dataset.pcrmIcon !== wantCls) {
        holder.dataset.pcrmIcon = wantCls;
        holder.className = `pcrm-folder-icon ${wantCls}`;
      }
    });
  }

  private scheduleIconDecorate(): void {
    if (this.iconTimer !== null) window.clearTimeout(this.iconTimer);
    this.iconTimer = window.setTimeout(() => {
      this.iconTimer = null;
      this.decorateExplorer();
      this.watchExplorer();
    }, 150);
  }

  /** Наблюдает за проводником: новые/переименованные папки получают иконки. */
  private watchExplorer(): void {
    const leaf = this.app.workspace.getLeavesOfType('file-explorer')[0];
    if (!leaf) return;
    this.explorerObserver?.disconnect();
    const container = leaf.view.containerEl;
    this.explorerObserver = new MutationObserver(() => this.scheduleIconDecorate());
    this.explorerObserver.observe(container, { childList: true, subtree: true });
  }

  /** Переводит иконки заново — вызывается из настроек при смене имён папок. */
  refreshFolderIcons(): void {
    this.decorateExplorer();
  }

  // ---------- Календарь ----------

  /** Применяет переключатель календаря: показывает или убирает иконку ленты.
   *  Открытая панель календаря при выключении закрывается. */
  refreshCalendarUi(): void {
    if (this.settings.useCalendar) {
      if (!this.calendarRibbonEl) {
        this.calendarRibbonEl = this.addRibbonIcon('calendar', t('Календарь'), () => {
          void this.activateCalendarView();
        });
      }
    } else {
      if (this.calendarRibbonEl) {
        this.calendarRibbonEl.detach();
        this.calendarRibbonEl = null;
      }
      this.app.workspace.detachLeavesOfType(VIEW_TYPE_PCRM_CALENDAR);
    }
  }

  /** Открывает календарь в боковой панели или в новой вкладке. */
  async activateCalendarView(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_PCRM_CALENDAR)[0];
    if (!leaf) {
      leaf = ws.getRightLeaf(false) ?? ws.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_CALENDAR, active: true });
    }
    ws.revealLeaf(leaf);
  }

  // ---------- Главная страница ----------

  async openHomePage(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_PCRM_HOME)[0];
    if (!leaf) {
      leaf = ws.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_HOME, active: true });
    }
    ws.revealLeaf(leaf);
  }

  // ---------- Клиенты и консультации ----------

  /** Диалог создания клиента: имя → файл из шаблона. */
  async createNewClient(): Promise<void> {
    new NameModal(this.app, t('Новый клиент'), async (name) => {
      const dir = `${this.settings.folderPractice}/Клиенты`;
      const path = `${dir}/${name}.md`;
      if (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
        new Notice(t('Такой клиент уже существует'));
        return;
      }
      const tpl = this.app.vault.getAbstractFileByPath(this.settings.templateClient);
      let content = '';
      if (tpl instanceof TFile) {
        content = (await this.app.vault.read(tpl))
          .replace(/{{дата}}/g, moment().format('YYYY-MM-DD'))
          .replace(/{{заголовок}}/g, name);
      } else {
        content = `---\nтип: клиент\nсоздан: ${moment().format('YYYY-MM-DD')}\n---\n\n# ${name}\n`;
      }
      this.markInternal();
      await this.ensureFolder(dir);
      const file = await this.app.vault.create(path, content);
      const leaf = this.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(file);
      this.scheduleSync();
    }).open();
  }

  /** Выбор клиента → создание записи консультации на сейчас. */
  async createConsultation(): Promise<void> {
    const dir = `${this.settings.folderPractice}/Клиенты`;
    const folder = this.app.vault.getAbstractFileByPath(dir);
    const clients =
      folder instanceof TFolder
        ? folder.children.filter((c): c is TFile => c instanceof TFile && c.extension === 'md')
        : [];
    if (!clients.length) {
      new Notice(t('Сначала создайте клиента'));
      await this.createNewClient();
      return;
    }
    new ClientPickerModal(this.app, this, (client) => void this.writeConsultation(client)).open();
  }

  private async writeConsultation(client: TFile): Promise<void> {
    const now = moment();
    const date = now.format('YYYY-MM-DD');
    const time = now.format('HH:mm');
    const name = `${date} ${time.replace(':', '-')}`;
    const dir = `${this.settings.folderPractice}/Консультации`;
    let path = `${dir}/${name} ${client.basename}.md`;
    let n = 2;
    while (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
      path = `${dir}/${name}-${n} ${client.basename}.md`;
      n++;
    }
    const tpl = this.app.vault.getAbstractFileByPath(this.settings.templateConsultation);
    let content = '';
    if (tpl instanceof TFile) {
      content = (await this.app.vault.read(tpl))
        .replace(/{{дата}}/g, date)
        .replace(/{{время}}/g, time)
        .replace(/{{клиент}}/g, client.basename);
    } else {
      content = `---\nтип: консультация\nдата: ${date}\nвремя: ${time}\nклиент: "[[${client.basename}]]"\nдлительность: \nоплачено: \n---\n\n`;
    }
    this.markInternal();
    await this.ensureFolder(dir);
    const file = await this.app.vault.create(path, content);
    const leaf = this.app.workspace.getLeaf('tab');
    if (leaf) await leaf.openFile(file);
    new Notice(t('Создана консультация'));
    this.scheduleSync();
  }

  /** Открывает заметку дня в «Ежедневнике»; при отсутствии — создаёт с датой. */
  async openDailyNote(date: string): Promise<void> {
    const folder = this.settings.folderJournal;
    await this.ensureFolder(folder);
    const path = `${folder}/${date}.md`;
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      const heading = moment(date, 'YYYY-MM-DD').format('LL');
      try {
        this.markInternal();
        file = await this.app.vault.create(path, `# ${heading}\n\n`);
      } catch (e) {
        console.error(`[pCRM] не удалось создать заметку дня ${path}:`, e);
        return;
      }
    }
    const leaf = this.app.workspace.getLeaf('tab');
    if (leaf && file instanceof TFile) await leaf.openFile(file);
    this.scheduleSync();
  }

  // ---------- Шаблоны ----------

  /** Записывает файлы шаблонов «Клиент» и «Консультация», не перезаписывая. */
  async createTemplateFiles(): Promise<void> {
    this.markInternal();
    const targets: Array<[string, string]> = [
      [this.settings.templateClient, CLIENT_TEMPLATE],
      [this.settings.templateConsultation, CONSULTATION_TEMPLATE],
    ];
    let created = 0;
    let existing = 0;
    for (const [path, content] of targets) {
      if (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
        existing++;
        continue;
      }
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      try {
        if (dir) await this.ensureFolder(dir);
        await this.app.vault.create(path, content);
        created++;
      } catch (e) {
        console.error(`[pCRM] не удалось создать шаблон ${path}:`, e);
      }
    }
    if (created > 0) {
      new Notice(t('Создано шаблонов: %1').replace('%1', String(created)));
    } else if (existing === targets.length) {
      new Notice(t('Файлы шаблонов уже существуют'));
    }
    this.scheduleSync();
  }

  // ---------- Синхронизация ----------

  /** Корневые папки синхронизации. */
  private syncRoots(): string[] {
    return [
      this.settings.folderPractice,
      this.settings.folderEncyclopedia,
      this.settings.folderJournal,
      this.settings.folderNotes,
      this.settings.folderBooks,
      this.settings.folderLearning,
      this.settings.folderFiles,
    ]
      .map((d) => d.replace(/\/+$/g, ''))
      .filter((d) => d.length > 0);
  }

  /** Локальный путь (NFC) принадлежит одной из рабочих папок? */
  private isSyncedPath(path: string): boolean {
    const p = path.normalize('NFC');
    return this.syncRoots().some((root) => p === root || p.startsWith(root + '/'));
  }

  private toLocalPath(remotePath: string): string | null {
    const norm = remotePath.normalize('NFC');
    return this.isSyncedPath(norm) ? norm : null;
  }

  /** Помечает ближайшие события хранилища как внутренние (не запускать синхронизацию). */
  markInternal(ms = 5000): void {
    this.internalUntil = Math.max(this.internalUntil, Date.now() + ms);
  }

  private isInternal(): boolean {
    return Date.now() < this.internalUntil;
  }

  private onVaultChanged(file: TAbstractFile): void {
    if (this.isInternal()) return;
    if (!(file instanceof TFile)) return;
    if (!this.isSyncedPath(file.path)) return;
    this.scheduleSync();
  }

  /** Отложенный запуск синхронизации (защита от шквала событий). */
  scheduleSync(delayMs = 10_000): void {
    if (!this.settings.syncEnabled || !this.settings.syncUrl.trim()) return;
    if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      void this.syncNow(false);
    }, delayMs);
  }

  /** Периодический таймер; перезапускается из настроек. */
  startSyncTimer(): void {
    if (this.syncPeriodicId !== null) {
      window.clearInterval(this.syncPeriodicId);
      this.syncPeriodicId = null;
    }
    if (this.settings.syncEnabled && this.settings.syncUrl.trim()) {
      const min = Math.max(1, this.settings.syncIntervalMinutes);
      this.syncPeriodicId = window.setInterval(() => this.scheduleSync(0), min * 60_000);
    }
  }

  async syncNow(manual: boolean): Promise<void> {
    if (!this.settings.syncEnabled || !this.settings.syncUrl.trim()) {
      if (manual) new Notice(t('Синхронизация не настроена'));
      return;
    }
    if (this.syncing) {
      this.syncQueued = true;
      return;
    }
    this.syncing = true;
    try {
      const r = await this.runSync();
      this.lastSyncAt = Date.now();
      await this.saveAll();
      console.log(
        `[pCRM] синхронизация: выгружено ${r.up}, загружено ${r.down}, удалено ${r.del}`,
      );
      if (manual) {
        new Notice(
          t('Синхронизация завершена: выгружено %1, загружено %2, удалено %3')
            .replace('%1', String(r.up))
            .replace('%2', String(r.down))
            .replace('%3', String(r.del)),
        );
      }
    } catch (e) {
      console.error('[pCRM] ошибка синхронизации:', e);
      if (manual) new Notice(t('Ошибка синхронизации — подробности в консоли'));
    } finally {
      this.syncing = false;
      if (this.syncQueued) {
        this.syncQueued = false;
        this.scheduleSync(2000);
      }
    }
  }

  // --- WebDAV ---

  private dav(
    method: string,
    path: string,
    opts: { body?: string | ArrayBuffer; headers?: Record<string, string> } = {},
  ): Promise<DavResponse> {
    const s = this.settings;
    const base = s.syncUrl.replace(/\/+$/, '');
    const rel = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    const url = `${base}/${rel}`;
    const headers: Record<string, string> = {
      Authorization: 'Basic ' + btoa(`${s.syncUser}:${s.syncPassword}`),
      ...(opts.headers ?? {}),
    };
    return requestUrl({
      url,
      method: method as 'GET',
      headers,
      body: opts.body,
      throw: false,
    }).then((r) => ({ status: r.status, text: r.text, arrayBuffer: r.arrayBuffer }));
  }

  /** MKCOL по всем уровням пути; 405 (уже есть) — не ошибка. */
  private async ensureRemoteDir(dir: string): Promise<void> {
    const parts = dir.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      const res = await this.dav('MKCOL', cur);
      if (res.status !== 201 && res.status !== 405 && res.status !== 301) {
        throw new Error(`MKCOL ${cur}: ${res.status}`);
      }
    }
  }

  private async remoteList(dir: string): Promise<DavEntry[]> {
    const res = await this.dav('PROPFIND', dir, {
      headers: { Depth: '1', 'Content-Type': 'application/xml' },
      body:
        '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getlastmodified/></D:prop></D:propfind>',
    });
    if (res.status === 404) return [];
    if (res.status !== 207) throw new Error(`PROPFIND ${dir}: ${res.status}`);
    return this.parsePropfind(res.text, dir);
  }

  private parsePropfind(xml: string, dir: string): DavEntry[] {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const out: DavEntry[] = [];
    let basePath = '';
    try {
      basePath = new URL(this.settings.syncUrl).pathname.replace(/\/+$/, '');
    } catch {
      basePath = '';
    }
    for (const resp of Array.from(doc.getElementsByTagNameNS('*', 'response'))) {
      const hrefEl = resp.getElementsByTagNameNS('*', 'href')[0];
      if (!hrefEl) continue;
      let href = hrefEl.textContent ?? '';
      if (href.startsWith(basePath)) href = href.slice(basePath.length);
      href = href.replace(/^\/+/, '').replace(/\/+$/, '');
      try {
        href = decodeURIComponent(href);
      } catch {
        // некорректное кодирование — берём как есть
      }
      const isDir = !!resp.getElementsByTagNameNS('*', 'collection')[0];
      const lm = resp.getElementsByTagNameNS('*', 'getlastmodified')[0];
      const mtime = lm ? Date.parse(lm.textContent ?? '') || 0 : 0;
      if (!href || href === dir) continue;
      const local = this.toLocalPath(href);
      if (!local) continue;
      out.push({ path: local, isDir, mtime });
    }
    return out;
  }

  private async remoteWalk(dir: string): Promise<DavEntry[]> {
    const out: DavEntry[] = [];
    const queue = [dir];
    while (queue.length) {
      const cur = queue.shift() as string;
      let entries: DavEntry[];
      try {
        entries = await this.remoteList(cur);
      } catch (e) {
        console.error('[pCRM] не удалось прочитать каталог на сервере:', cur, e);
        continue;
      }
      for (const e of entries) {
        if (e.isDir) queue.push(e.path);
        else out.push(e);
      }
    }
    return out;
  }

  private collectFiles(folder: TFolder, out: Map<string, TFile>): void {
    for (const child of folder.children) {
      if (child instanceof TFolder) this.collectFiles(child, out);
      else if (child instanceof TFile) out.set(child.path, child);
    }
  }

  private async upload(file: TFile): Promise<void> {
    const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
    if (dir) await this.ensureRemoteDir(dir);
    const buffer = await this.app.vault.readBinary(file);
    const res = await this.dav('PUT', file.path, { body: buffer });
    if (res.status >= 300) throw new Error(`PUT ${file.path}: ${res.status}`);
    this.fileStamps[file.path] = { m: file.stat.mtime, r: Date.now() };
  }

  private async download(path: string, rem: DavEntry): Promise<void> {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir) await this.ensureFolder(dir);
    this.markInternal(10_000);
    const res = await this.dav('GET', path);
    if (res.status >= 300) throw new Error(`GET ${path}: ${res.status}`);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (path.toLowerCase().endsWith('.md')) {
      const text = new TextDecoder().decode(res.arrayBuffer);
      if (existing instanceof TFile) await this.app.vault.modify(existing, text);
      else await this.app.vault.create(path, text);
    } else {
      if (existing instanceof TFile) await this.app.vault.modifyBinary(existing, res.arrayBuffer);
      else await this.app.vault.createBinary(path, res.arrayBuffer);
    }
    const f = this.app.vault.getAbstractFileByPath(path);
    this.fileStamps[path] = {
      m: f instanceof TFile ? f.stat.mtime : Date.now(),
      r: rem.mtime,
    };
  }

  private async runSync(): Promise<{ up: number; down: number; del: number }> {
    const roots = this.syncRoots();
    for (const root of roots) await this.ensureRemoteDir(root);

    // локальные файлы
    const local = new Map<string, TFile>();
    for (const root of roots) {
      const abs = this.app.vault.getAbstractFileByPath(root);
      if (abs instanceof TFolder) this.collectFiles(abs, local);
    }

    // удалённые файлы
    const remote = new Map<string, DavEntry>();
    for (const root of roots) {
      const list = await this.remoteWalk(root);
      for (const e of list) remote.set(e.path, e);
    }

    let up = 0;
    let down = 0;
    let del = 0;
    const seen = new Set<string>();

    for (const [path, file] of local) {
      seen.add(path);
      const st = this.fileStamps[path];
      const rem = remote.get(path);
      if (rem && st) {
        const localChanged = Math.abs(file.stat.mtime - st.m) > 1500;
        const remoteChanged = Math.abs(rem.mtime - st.r) > 10_000;
        if (!localChanged && !remoteChanged) continue;
        if (localChanged && remoteChanged) {
          // конфликт: побеждает более свежая сторона (с допуском на часы)
          if (file.stat.mtime + 5000 >= rem.mtime) {
            await this.upload(file);
            up++;
          } else {
            await this.download(file.path, rem);
            down++;
          }
          continue;
        }
        if (localChanged) {
          await this.upload(file);
          up++;
          continue;
        }
        await this.download(file.path, rem);
        down++;
        continue;
      }
      if (!rem) {
        await this.upload(file);
        up++;
        continue;
      }
      // файл есть по обе стороны, но мы его не помним — новейший побеждает
      if (file.stat.mtime + 5000 >= rem.mtime) {
        await this.upload(file);
        up++;
      } else {
        await this.download(file.path, rem);
        down++;
      }
    }

    for (const [path, rem] of remote) {
      if (seen.has(path)) continue;
      if (this.fileStamps[path]) {
        // файл был синхронизирован и удалён локально — удаляем на сервере
        const res = await this.dav('DELETE', path);
        if (res.status >= 300 && res.status !== 404) {
          throw new Error(`DELETE ${path}: ${res.status}`);
        }
        delete this.fileStamps[path];
        del++;
      } else {
        // новый файл с другого устройства
        await this.download(path, rem);
        down++;
      }
    }

    // чистим штампы файлов, которых нет ни локально, ни на сервере
    for (const path of Object.keys(this.fileStamps)) {
      if (!local.has(path) && !remote.has(path)) delete this.fileStamps[path];
    }
    return { up, down, del };
  }
}

// ---------- Вкладка настроек ----------

class PcrmSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: PcrmPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();

    // --- Главная страница и календарь ---
    containerEl.createEl('h2', { text: t('Главная страница') });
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
    containerEl.createEl('h2', { text: t('Папки') });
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
    this.folderRow(containerEl, '_ФАЙЛЫ', 'Вложения и документы',
      () => s.folderFiles, (v) => {
        s.folderFiles = v.trim() || '_ФАЙЛЫ';
        this.plugin.refreshFolderIcons();
      });

    // --- Шаблоны ---
    containerEl.createEl('h2', { text: t('Шаблоны') });
    new Setting(containerEl)
      .setName(t('Создать шаблоны'))
      .setDesc(t('Создаёт файлы шаблонов «Клиент» и «Консультация»'))
      .addButton((b) =>
        b.setButtonText(t('Создать')).onClick(() => void this.plugin.createTemplateFiles()),
      );
    this.textRow(containerEl, 'Шаблон клиента', () => s.templateClient, (v) => {
      s.templateClient = v.trim() || '_ШАБЛОНЫ/Клиент.md';
    });
    this.textRow(containerEl, 'Шаблон консультации', () => s.templateConsultation, (v) => {
      s.templateConsultation = v.trim() || '_ШАБЛОНЫ/Консультация.md';
    });

    // --- Синхронизация ---
    containerEl.createEl('h2', { text: t('Синхронизация') });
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
    this.textRow(containerEl, 'Адрес сервера (WebDAV)', () => s.syncUrl, (v) => {
      s.syncUrl = v.trim();
    }, t('Например: https://dav.example.com/dav/'));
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

    // --- О плагине ---
    containerEl.createEl('h2', { text: 'pCRM' });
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

/** Имена, занятые под служебные папки и зарезервированные строки настроек. */
const FOLDER_ROW_TAKEN = new Set(['_ШАБЛОНЫ', '_ФАЙЛЫ']);
