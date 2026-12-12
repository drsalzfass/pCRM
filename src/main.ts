import {
  Notice,
  Plugin,
  TAbstractFile,
  TFile,
  TFolder,
  WorkspaceLeaf,
  moment,
  setIcon,
} from 'obsidian';
import { VIEW_TYPE_PCRM_HOME, VIEW_TYPE_PCRM_CALENDAR } from './constants';
import { t, setLanguage } from './i18n';
import { ConsultationFormData, ClientFormModal, ConsultationFormModal } from './modals';
import {
  PcrmSettings,
  DEFAULT_SETTINGS,
  PcrmSettingTab,
  languageFolderNames,
} from './views/settings';
import { SyncService, Stamp } from './sync';
import { CLIENT_TEMPLATE, CONSULTATION_TEMPLATE, DAILY_TEMPLATE, yamlValue, applyPlaceholders, frontmatterValue, sectionText, ensureDailyCssClass } from './templates';
import { CalendarView } from './views/calendar';
import { HomeView } from './views/home';

export default class PcrmPlugin extends Plugin {
  settings: PcrmSettings;
  lastSyncAt = 0;

  // публичное поле: SyncService читает и пишет штампы обмена
  fileStamps: Record<string, Stamp> = {};
  private sync!: SyncService;
  private internalUntil = 0;

  private explorerObserver: MutationObserver | null = null;
  private iconTimer: number | null = null;
  private emptyCheckTimer: number | null = null;
  private lastMeaningfulLeaves = -1;
  private calendarRibbonEl: HTMLElement | null = null;

  /** Имя подпапки по текущим настройкам: Клиенты и Консультации —
   *  внутри «Практики», Лекции, Семинары и Тренинги — внутри «Обучения». */
  sub(kind: 'clients' | 'consultations' | 'lectures' | 'seminars' | 'trainings'): string {
    const s = this.settings;
    if (kind === 'clients') return s.subfolderClients;
    if (kind === 'consultations') return s.subfolderConsultations;
    if (kind === 'lectures') return s.subfolderLectures;
    if (kind === 'seminars') return s.subfolderSeminars;
    return s.subfolderTrainings;
  }

  /** Служебные папки, скрываемые кнопкой-глазом: папка шаблонов и вложений. */
  private serviceFolders(): string[] {
    return [t('_ШАБЛОНЫ'), this.settings.folderFiles].filter((n) => n.trim().length > 0);
  }

  async onload(): Promise<void> {
    this.sync = new SyncService(this);
    await this.loadSettings();
    this.addSettingTab(new PcrmSettingTab(this.app, this));

    this.registerView(VIEW_TYPE_PCRM_HOME, (leaf) => new HomeView(leaf, this));
    this.registerView(VIEW_TYPE_PCRM_CALENDAR, (leaf) => new CalendarView(leaf, this));

    // лента
    this.addRibbonIcon('layout-dashboard', t('Главная'), () => {
      void this.openHomePage();
    });
    this.addRibbonIcon('file-plus', t('Новая консультация'), () => {
      void this.createConsultation();
    });
    this.addRibbonIcon('user-plus', t('Новый клиент'), () => {
      void this.createNewClient();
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
      this.app.vault.on('rename', () => {
        if (this.isInternal()) return;
        this.scheduleSync();
      }),
    );

    // перестройка иконок при смене раскладки (проводник пересоздаётся)
    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.scheduleIconDecorate()),
    );

    // при закрытии последней вкладки открывается главная страница
    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.scheduleEmptyWorkspaceCheck()),
    );

    // Папки при загрузке не создаются — только по кнопке «Создать структуру».
    this.app.workspace.onLayoutReady(() => {
      this.decorateExplorer();
      this.watchExplorer();
      this.refreshServiceFolders();
      this.startSyncTimer();
      if (this.settings.syncEnabled && this.sync.ready()) {
        // задержка первого обмена берётся из настроек и зажимается в 3–60 с
        const d = Math.min(Math.max(this.settings.syncStartDelaySeconds, 3), 60);
        this.scheduleSync(d * 1000);
      }
      if (this.settings.showHomeOnStart) void this.openHomePage();
      // календарь открывается в правой панели сам, если включён в настройках
      if (this.settings.useCalendar) void this.activateCalendarView();
    });
  }

  onunload(): void {
    // Вкладки не отсоединяем: Obsidian восстановит их при следующей загрузке
    // плагина в тех местах, куда их поставил пользователь.
    this.sync.dispose();
    if (this.iconTimer !== null) {
      window.clearTimeout(this.iconTimer);
      this.iconTimer = null;
    }
    this.explorerObserver?.disconnect();
    this.explorerObserver = null;
    if (this.emptyCheckTimer !== null) {
      window.clearTimeout(this.emptyCheckTimer);
      this.emptyCheckTimer = null;
    }
    document.body.removeClass('pcrm-hide-service-folders');
    document.querySelectorAll('.pcrm-explorer-toggle').forEach((el) => el.remove());
  }

  // ---------- Настройки ----------

  private async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as
      | { settings?: Partial<PcrmSettings>; fileStamps?: Record<string, Stamp>; lastSync?: number }
      | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data?.settings ?? {});
    // прежний интервал 15 мин приводится к новому диапазону 1–5 мин
    if (this.settings.syncIntervalMinutes > 5) this.settings.syncIntervalMinutes = 5;
    if (this.settings.syncIntervalMinutes < 1) this.settings.syncIntervalMinutes = 3;
    // одноразовая миграция: старый ручной адрес раскладывается на сервис и данные
    if (!this.settings.syncProvider) {
      const url = (this.settings.syncUrl ?? '').trim();
      const m = url.match(/^(https?:\/\/[^/]+)\/remote\.php\/dav\/files\/([^/]+)/i);
      if (m) {
        this.settings.syncProvider = 'nextcloud';
        this.settings.syncServer = m[1];
        if (!this.settings.syncUser) this.settings.syncUser = m[2];
        this.settings.syncUrl = '';
      } else if (/webdav\.yandex\.ru/i.test(url)) {
        this.settings.syncProvider = 'yadisk';
      } else if (url) {
        this.settings.syncProvider = 'other';
      } else {
        this.settings.syncProvider = 'nextcloud';
      }
    }
    this.fileStamps = data?.fileStamps ?? {};
    this.lastSyncAt = data?.lastSync ?? 0;
    setLanguage(this.settings.language === 'en' ? 'en' : 'ru');
  }

  async saveAll(): Promise<void> {
    await this.saveData({
      settings: this.settings,
      fileStamps: this.fileStamps,
      lastSync: this.lastSyncAt,
    });
  }

  // ---------- Папки ----------

  /** Создаёт рабочую структуру папок по текущим настройкам.
   *  Вызывается только кнопкой «Создать структуру», не при загрузке. */
  async ensureStructure(): Promise<void> {
    const s = this.settings;
    const folders = [
      s.folderPractice,
      `${s.folderPractice}/${this.sub('clients')}`,
      `${s.folderPractice}/${this.sub('consultations')}`,
      s.folderProjects,
      s.folderEncyclopedia,
      s.folderJournal,
      s.folderNotes,
      s.folderBooks,
      `${s.folderLearning}/${this.sub('lectures')}`,
      `${s.folderLearning}/${this.sub('seminars')}`,
      `${s.folderLearning}/${this.sub('trainings')}`,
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
    this.scheduleSync();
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
    >,
  ): Array<[string, string]> {
    const to = languageFolderNames(this.settings.language);
    const pairs: Array<[string, string]> = [];
    const push = (o: string, n: string): void => {
      if (o && n && o.toLowerCase() !== n.toLowerCase()) pairs.push([o, n]);
    };

    // 1. верхние папки
    push(fromNames.folderPractice, to.folderPractice);
    push(fromNames.folderProjects, to.folderProjects);
    push(fromNames.folderEncyclopedia, to.folderEncyclopedia);
    push(fromNames.folderJournal, to.folderJournal);
    push(fromNames.folderNotes, to.folderNotes);
    push(fromNames.folderBooks, to.folderBooks);
    push(fromNames.folderLearning, to.folderLearning);
    push(fromNames.folderFiles, to.folderFiles);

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
    >,
  ): Promise<void> {
    let renamed = 0;
    for (const [oldPath, newPath] of this.languageRenamePairs(fromNames)) {
      const existing = this.app.vault.getAbstractFileByPath(oldPath);
      if (!(existing instanceof TFolder) && !(existing instanceof TFile)) continue;
      if (this.app.vault.getAbstractFileByPath(newPath)) continue;
      try {
        await this.app.fileManager.renameFile(existing, newPath);
        renamed++;
        // журнал штампов: путь сменился — переносим запись, чтобы файл
        // не считался «новым» и не перезаливался на сервер заново
        if (this.fileStamps[oldPath]) {
          this.fileStamps[newPath] = this.fileStamps[oldPath];
          delete this.fileStamps[oldPath];
        }
      } catch (e) {
        console.error(`[pCRM] не удалось переименовать ${oldPath}:`, e);
      }
    }
    this.decorateExplorer();
    if (renamed > 0) this.scheduleSync();
  }

  // ---------- Иконки папок ----------

  /** Иконки папок в проводнике; вся графика — в styles.css.
   *  Служебные папки — без иконок.
   *  parent — привязка по полному пути (для подпапок),
   *  без parent — по имени папки на любом уровне. */
  private readonly FOLDER_ICONS: Array<{
    get: (s: PcrmSettings) => string;
    cls: string; // CSS-класс вида pcrm-folder-icon-<cls>
    parent?: (s: PcrmSettings) => string;
  }> = [
    { get: (s) => s.folderPractice, cls: 'practice' },
    { get: (s) => s.subfolderClients, cls: 'clients', parent: (s) => s.folderPractice },
    {
      get: (s) => s.subfolderConsultations,
      cls: 'consultations',
      parent: (s) => s.folderPractice,
    },
    { get: (s) => s.folderProjects, cls: 'projects' },
    { get: (s) => s.folderEncyclopedia, cls: 'encyclopedia' },
    { get: (s) => s.folderJournal, cls: 'journal' },
    { get: (s) => s.folderNotes, cls: 'notes' },
    { get: (s) => s.folderBooks, cls: 'books' },
    { get: (s) => s.folderLearning, cls: 'learning' },
    { get: (s) => s.subfolderLectures, cls: 'lectures', parent: (s) => s.folderLearning },
    { get: (s) => s.subfolderSeminars, cls: 'seminars', parent: (s) => s.folderLearning },
    { get: (s) => s.subfolderTrainings, cls: 'trainings', parent: (s) => s.folderLearning },
  ];

  /** Расставляет иконки рабочих папок в проводнике. */
  private decorateExplorer(): void {
    const leaf = this.app.workspace.getLeavesOfType('file-explorer')[0];
    if (!leaf) return;
    const container = leaf.view.containerEl;
    this.applyServiceFolderHiding(container);
    const iconByPath = new Map<string, string>();
    for (const item of this.FOLDER_ICONS) {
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
      this.addExplorerButton();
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

  // ---------- Служебные папки в проводнике ----------

  /** Добавляет кнопку скрытия/показа служебных папок в шапку проводника. */
  private addExplorerButton(): void {
    if (!this.settings.showServiceFolderButton) {
      // переключатель выключен: кнопки не добавляем, существующие удаляем
      document.querySelectorAll('.pcrm-explorer-toggle').forEach((el) => el.remove());
      return;
    }
    for (const leaf of this.app.workspace.getLeavesOfType('file-explorer')) {
      const view = leaf.view as unknown as { containerEl?: HTMLElement };
      const actions = view.containerEl?.querySelector<HTMLElement>(
        '.nav-action-buttons, .nav-buttons-container',
      );
      if (!actions || actions.querySelector('.pcrm-explorer-toggle')) continue;
      const btn = actions.createDiv('clickable-icon nav-action-button pcrm-explorer-toggle');
      btn.addEventListener('click', () => this.toggleServiceFolders());
      this.updateExplorerButtons();
    }
  }

  /** Переключает видимость служебных папок и запоминает состояние. */
  private toggleServiceFolders(): void {
    this.settings.hideServiceFolders = !this.settings.hideServiceFolders;
    void this.saveAll();
    this.refreshServiceFolders();
  }

  /** Применяет переключатель: класс на body, пометка папок и иконки кнопок. */
  refreshServiceFolders(): void {
    document.body.toggleClass('pcrm-hide-service-folders', this.settings.hideServiceFolders);
    this.addExplorerButton();
    this.decorateExplorer();
    this.updateExplorerButtons();
  }

  /** Ставит иконку, подпись и подсветку на все кнопки в открытых проводниках. */
  private updateExplorerButtons(): void {
    const icon = this.settings.hideServiceFolders ? 'eye-off' : 'eye';
    const key = this.settings.hideServiceFolders
      ? 'Показать служебные папки'
      : 'Скрыть служебные папки';
    document.querySelectorAll<HTMLElement>('.pcrm-explorer-toggle').forEach((btn) => {
      setIcon(btn, icon);
      btn.setAttribute('aria-label', t(key));
      btn.toggleClass('pcrm-toggle-active', this.settings.hideServiceFolders);
    });
  }

  /** Помечает служебные папки классом; саму видимость управляет CSS. */
  private applyServiceFolderHiding(container: HTMLElement): void {
    const names = new Set(this.serviceFolders().map((n) => n.toLowerCase()));
    container.querySelectorAll<HTMLElement>('.nav-folder-title[data-path]').forEach((el) => {
      const item = (el.closest('.tree-item') ?? el.closest('.nav-folder')) as HTMLElement | null;
      const target = item ?? el;
      target.toggleClass(
        'pcrm-service-folder',
        names.has((el.getAttribute('data-path') || '').toLowerCase()),
      );
    });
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
    void ws.revealLeaf(leaf);
  }

  // ---------- Главная страница ----------

  /** Отложенная проверка: если содержательных вкладок в рабочей области
   *  не осталось — открывается главная. Пустым считается лист, который
   *  входит в официальный список getLeavesOfType('empty'); тип вида
   *  вручную не опрашивается — это работает на любой версии API. */
  private scheduleEmptyWorkspaceCheck(): void {
    if (this.emptyCheckTimer !== null) window.clearTimeout(this.emptyCheckTimer);
    this.emptyCheckTimer = window.setTimeout(() => {
      this.emptyCheckTimer = null;
      const ws = this.app.workspace;
      const leaves = this.collectRootLeaves();
      const empties = new Set<unknown>(ws.getLeavesOfType('empty'));
      const meaningful = leaves.filter((l) => !empties.has(l)).length;
      if (meaningful > 0) {
        this.lastMeaningfulLeaves = meaningful;
        return;
      }
      // пусто: главная открывается, только когда вкладки именно закрыли
      // (если пусто было и до этого — например, новая пустая вкладка —
      // рабочую область не трогаем)
      if (this.lastMeaningfulLeaves > 0) {
        this.lastMeaningfulLeaves = 0;
        void this.openHomePage();
      }
    }, 300);
  }

  /** Собирает все листы рабочей области (корневого сплита) обходом дерева. */
  private collectRootLeaves(): unknown[] {
    const root = (this.app.workspace as unknown as { rootSplit?: unknown }).rootSplit;
    const leaves: unknown[] = [];
    if (!root || typeof root !== 'object') return leaves;
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const n = node as { children?: unknown; view?: unknown };
      if (Array.isArray(n.children)) {
        for (const c of n.children) walk(c);
        return;
      }
      if (n.view) leaves.push(node);
    };
    walk(root);
    return leaves;
  }

  async openHomePage(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_PCRM_HOME)[0];
    if (!leaf) {
      // если в рабочей области осталась пустая вкладка — открываем главную в ней
      leaf = ws.getLeavesOfType('empty')[0] ?? ws.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_HOME, active: true });
    }
    void ws.revealLeaf(leaf);
  }

  // ---------- Клиенты и консультации ----------

  /** Форма нового клиента: анкета, затем создание файла. */
  async createNewClient(): Promise<void> {
    new ClientFormModal(this.app, async (data) => {
      const fio = [data.имя, data.отчество, data.фамилия]
        .filter((p) => p)
        .join(' ')
        .trim();
      if (!fio) {
        new Notice(t('Укажите имя или фамилию'));
        return;
      }
      const dir = `${this.settings.folderPractice}/${this.sub('clients')}`;
      const tail = data['дата рождения'] ? ` ${data['дата рождения']}` : '';
      let path = `${dir}/${fio}${tail}.md`;
      let n = 2;
      while (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
        path = `${dir}/${fio}${tail}-${n}.md`;
        n++;
      }
      const content = applyPlaceholders(CLIENT_TEMPLATE, {
        фио: fio,
        имя: data.имя,
        отчество: data.отчество,
        фамилия: data.фамилия,
        'дата рождения': data['дата рождения'],
        'место рождения': data['место рождения'],
        пол: data.пол,
        'семейное положение': data['семейное положение'],
        'контактный телефон': data['контактный телефон'],
        'в терапии': data['в терапии'],
        дата: moment().format('YYYY-MM-DD'),
      });
      await this.ensureFolder(dir);
      const file = await this.app.vault.create(path, content);
      const leaf = this.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(file);
      this.scheduleSync();
    }).open();
  }

  /** Форма новой консультации: поиск клиента, параметры, запрос и результат. */
  async createConsultation(): Promise<void> {
    const dir = `${this.settings.folderPractice}/${this.sub('clients')}`;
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
    clients.sort((a, b) => a.basename.localeCompare(b.basename, 'ru'));
    new ConsultationFormModal(this.app, this, clients, (client, data) =>
      void this.writeConsultation(client, data),
    ).open();
  }

  private async writeConsultation(client: TFile, data: ConsultationFormData): Promise<void> {
    const date = data.дата || moment().format('YYYY-MM-DD');
    const time = data.время || moment().format('HH:mm');
    const name = `${date} ${time.replace(':', '-')}`;
    // Консультации раскладываются по годам и месяцам: «Консультации/ГГГГ/ММ/…»
    const dir = `${this.settings.folderPractice}/${this.sub('consultations')}/${date.slice(0, 4)}/${date.slice(5, 7)}`;
    let path = `${dir}/${name}.md`;
    let n = 2;
    while (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
      path = `${dir}/${name}-${n}.md`;
      n++;
    }
    const content = applyPlaceholders(CONSULTATION_TEMPLATE, {
      клиент: client.basename,
      дата: date,
      время: time,
      формат: data.формат,
      длительность: data.длительность,
      стоимость: data.стоимость,
      тип: data.тип,
      запрос: yamlValue(data.запрос),
      'ожидаемый результат': yamlValue(data['ожидаемый результат']),
      'запрос многострочно': data.запрос,
      'ожидаемый результат многострочно': data['ожидаемый результат'],
    });
    await this.ensureFolder(dir);
    const file = await this.app.vault.create(path, content);
    const leaf = this.app.workspace.getLeaf('tab');
    if (leaf) await leaf.openFile(file);
    new Notice(t('Создана консультация'));
    this.scheduleSync();
  }

  /** Последняя консультация клиента: запрос и ожидаемый результат из неё. */
  async readPreviousConsultation(client: TFile): Promise<{ request: string; result: string }> {
    const dir = `${this.settings.folderPractice}/${this.sub('consultations')}`;
    const folder = this.app.vault.getAbstractFileByPath(dir);
    if (!(folder instanceof TFolder)) return { request: '', result: '' };
    // Обход рекурсивный: после перехода на «ГГГГ/ММ» консультации лежат
    // в подпапках, а старые плоские заметки тоже должны находиться.
    const files: TFile[] = [];
    const walk = (f: TFolder): void => {
      for (const c of f.children) {
        if (c instanceof TFolder) walk(c);
        else if (c instanceof TFile && c.extension === 'md') files.push(c);
      }
    };
    walk(folder);
    files.sort((a, b) => b.basename.localeCompare(a.basename, 'ru'));
    for (const f of files) {
      try {
        // cachedRead асинхронен — await обязателен
        const text = await this.app.vault.cachedRead(f);
        const cm =
          text.match(/^клиент:\s*\[\[([^\]|]+)/im) ??
          text.match(/^клиент:\s*"?([^"\n[]+?)"?\s*$/im);
        const cname = (cm?.[1] ?? '').trim();
        if (!cname) continue;
        if (cname !== client.basename && !client.basename.includes(cname)) continue;
        let request = frontmatterValue(text, 'запрос');
        let result = frontmatterValue(text, 'ожидаемый результат');
        if (!request) request = sectionText(text, 'Запрос и цель встречи');
        if (!result) result = sectionText(text, 'Ожидаемый результат');
        if (request || result) return { request, result };
      } catch (e) {
        console.warn('[pCRM] консультация не прочитана:', e);
      }
    }
    return { request: '', result: '' };
  }

  /** Открывает заметку дня в «Ежедневнике»; при отсутствии — создаёт по шаблону. */
  async openDailyNote(date: string): Promise<void> {
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    const folder = `${this.settings.folderJournal}/${year}/${month}`;
    await this.ensureFolder(folder);
    const path = `${folder}/${date}.md`;
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      try {
        file = await this.app.vault.create(path, await this.dailyNoteContent(date));
      } catch (e) {
        console.error(`[pCRM] не удалось создать заметку дня ${path}:`, e);
        return;
      }
    }
    const leaf = this.app.workspace.getLeaf('tab');
    if (leaf && file instanceof TFile) await leaf.openFile(file);
    this.scheduleSync();
  }

  /** Текст заметки дня: шаблон из настроек, при недоступности — встроенный.
   *  Класс pcrm-daily добавляется в frontmatter, если его там нет, —
   *  иначе оформление списка задач из styles.css не применяется. */
  async dailyNoteContent(date: string): Promise<string> {
    let text = '';
    try {
      text = await this.app.vault.adapter.read(this.settings.templateDaily);
    } catch {
      text = '';
    }
    if (!text.trim()) text = DAILY_TEMPLATE;
    text = applyPlaceholders(text, {
      'дата': date,
      'дата создания': moment().format('YYYY-MM-DD HH:mm'),
    });
    return ensureDailyCssClass(text);
  }

  // ---------- Шаблоны ----------

  /** Перезаписывает шаблоны «Клиент», «Консультация» и «Ежедневник»
   *  встроенными версиями. */
  async createTemplateFiles(): Promise<void> {
    const targets: Array<[string, string]> = [
      [this.settings.templateClient, CLIENT_TEMPLATE],
      [this.settings.templateConsultation, CONSULTATION_TEMPLATE],
      [this.settings.templateDaily, DAILY_TEMPLATE],
    ];
    let written = 0;
    for (const [path, content] of targets) {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      try {
        await this.ensureFolder(dir);
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) {
          await this.app.vault.modify(existing, content);
        } else {
          await this.app.vault.create(path, content);
        }
        written++;
      } catch (e) {
        console.error(`[pCRM] не удалось записать шаблон ${path}:`, e);
      }
    }
    new Notice(t('Шаблоны записаны: %1').replace('%1', String(written)));
    this.scheduleSync();
  }

  // ---------- Синхронизация ----------

  /** Подавляет реакцию синхронизации на изменения изнутри плагина. */
  markInternal(ms = 5000): void {
    this.internalUntil = Math.max(this.internalUntil, Date.now() + ms);
  }

  private isInternal(): boolean {
    return Date.now() < this.internalUntil;
  }

  private onVaultChanged(file: TAbstractFile): void {
    if (this.isInternal()) return;
    if (!(file instanceof TFile)) return;
    this.scheduleSync();
  }

  // ---------- Синхронизация: обёртки над SyncService ----------

  scheduleSync(delayMs?: number): void {
    this.sync.scheduleSync(delayMs);
  }

  async syncNow(manual: boolean): Promise<void> {
    return this.sync.syncNow(manual);
  }

  async testConnection(): Promise<void> {
    return this.sync.testConnection();
  }

  async syncFromServer(): Promise<void> {
    return this.sync.syncFromServer();
  }

  async syncToServer(): Promise<void> {
    return this.sync.syncToServer();
  }

  async resetSyncJournal(): Promise<void> {
    return this.sync.resetSyncJournal();
  }

  startSyncTimer(): void {
    this.sync.startSyncTimer();
  }

  isSyncedPath(path: string): boolean {
    return this.sync.isSyncedPath(path);
  }
}
