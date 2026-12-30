import { Notice, Plugin, TAbstractFile, TFile, WorkspaceLeaf, moment } from 'obsidian';
import { VIEW_TYPE_PCRM_HOME, VIEW_TYPE_PCRM_CALENDAR } from './constants';
import { t, setLanguage } from './i18n';
import { PcrmSettings, DEFAULT_SETTINGS, emptyEncryption, PcrmSettingTab } from './ui/views/settings';
import { SyncService, Stamp } from './sync/service';
import { OpenFilesRegistry, DebouncedSync } from './sync/openFiles';
import { CryptoService } from './sync/crypto';
import { CalendarView } from './ui/views/calendar';
import { AnalyticsView } from "./ui/views/analytics";
import { VIEW_TYPE_PCRM_ANALYTICS } from "./constants";
import { HomeView } from './ui/views/home';
import { ExplorerModule } from './explorer/explorer';
import { ClientsModule } from './clients/clients';
import { ConsultationsModule } from './consultations/consultations';
import { DailyNotesModule } from './journal/daily-notes';
import { ReflectionModule } from './journal/reflection';
import { EncyclopediaModule } from './journal/encyclopedia';
import { LibraryModule } from './library/books';
import { BookImportModal, BookSearchModal, ClientPickerModal, EncyclopediaModal, NewEncyclopediaEntryModal, QuoteModal, ShelfModal, SyncReportModal } from './ui/modals';
import { CalibreSync, type SyncHost } from './library/calibreSync';
import { StructureModule } from './vault/structure';

export default class PcrmPlugin extends Plugin {
  settings: PcrmSettings;
  lastSyncAt = 0;
  /** Результат последней проверки соединения: показывается в настройках. */
  syncStatus: { ok: boolean; message: string } | null = null;

  // публичное поле: SyncService читает и пишет штампы обмена
  fileStamps: Record<string, Stamp> = {};
    /** Шифрование на границе синхронизации; создаётся в onload до sync. */
  crypto!: CryptoService;
  private sync!: SyncService;
  /** Реестр открытых файлов: SyncService читает его при решениях обмена. */
  openFiles!: OpenFilesRegistry;
  private closeSync!: DebouncedSync;
  private internalUntil = 0;

  private emptyCheckTimer: number | null = null;
  private lastMeaningfulLeaves = -1;
  private calendarRibbonEl: HTMLElement | null = null;
  /** Флаг: обработчик аккордеона проводника уже привязан. */
  private tagsCollapsed = false;

  // модули доменов: создаются после loadSettings, до команд и подписок
  private structure!: StructureModule;
  private explorer!: ExplorerModule;
  private notes!: DailyNotesModule;
  private clients!: ClientsModule;
  private consultations!: ConsultationsModule;
  private reflection!: ReflectionModule;
  private encyclopedia!: EncyclopediaModule;
  library!: LibraryModule;

  /** Имя подпапки по текущим настройкам: Клиенты и Консультации —
   *  внутри «Практики», Лекции, Семинары и Тренинги — внутри «Обучения». */
  sub(
    kind: 'clients' | 'consultations' | 'lectures' | 'seminars' | 'trainings' | 'reflection',
  ): string {
    const s = this.settings;
    if (kind === 'clients') return s.subfolderClients;
    if (kind === 'consultations') return s.subfolderConsultations;
    if (kind === 'lectures') return s.subfolderLectures;
    if (kind === 'seminars') return s.subfolderSeminars;
    if (kind === 'reflection') return s.subfolderReflection;
    return s.subfolderTrainings;
  }

  async onload(): Promise<void> {
    this.sync = new SyncService(this);
    this.openFiles = new OpenFilesRegistry(this.app.workspace);
    // закрыли вкладку — через 800 мс тишины уводим файл на сервер
    this.closeSync = new DebouncedSync(800, () => void this.syncNow(false));
    this.crypto = new CryptoService(this);
    await this.loadSettings();

    // модули доменов: после loadSettings (настройки готовы), до команд и подписок
    this.structure = new StructureModule({
      app: this.app,
      settings: this.settings,
      sub: (kind) => this.sub(kind),
      fileStamps: this.fileStamps,
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
      refreshFolderIcons: () => this.refreshFolderIcons(),
    });
    this.explorer = new ExplorerModule({
      app: this.app,
      settings: this.settings,
      getTagsCollapsed: () => this.tagsCollapsed,
      setTagsCollapsed: (v) => (this.tagsCollapsed = v),
      saveAll: () => this.saveAll(),
      openTagResults: (tag) => void this.openTagResults(tag),
      registerDomEvent: (instance, type, callback, options) =>
        // Obsidian перегружает registerDomEvent под Window/Document/HTMLElement;
        // фактическое использование в проводнике — Document (аккордеон)
        this.registerDomEvent(
          instance as Document,
          type as keyof DocumentEventMap,
          callback,
          options,
        ),
    });
    this.notes = new DailyNotesModule({
      app: this.app,
      settings: this.settings,
      ensureFolder: (path) => this.ensureFolder(path),
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
    });
    this.reflection = new ReflectionModule({
      app: this.app,
      settings: this.settings,
      ensureFolder: (path) => this.ensureFolder(path),
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
    });
    this.encyclopedia = new EncyclopediaModule({
      app: this.app,
      settings: this.settings,
      ensureFolder: (path) => this.ensureFolder(path),
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
    });
    this.library = new LibraryModule({
      app: this.app,
      settings: this.settings,
      ensureFolder: (path) => this.ensureFolder(path),
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
    });
    this.clients = new ClientsModule({
      app: this.app,
      settings: this.settings,
      sub: (kind) => this.sub(kind),
      ensureFolder: (path) => this.ensureFolder(path),
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
    });
    this.consultations = new ConsultationsModule({
      app: this.app,
      settings: this.settings,
      sub: (kind) => this.sub(kind),
      ensureFolder: (path) => this.ensureFolder(path),
      scheduleSync: (delayMs) => this.scheduleSync(delayMs),
      createNewClient: () => this.createNewClient(),
      createClientQuick: (name, phone) => this.createClientQuick(name, phone),
    });
    this.addSettingTab(new PcrmSettingTab(this.app, this));

    this.registerView(VIEW_TYPE_PCRM_HOME, (leaf) => new HomeView(leaf, this));
    this.registerView(VIEW_TYPE_PCRM_CALENDAR, (leaf) => new CalendarView(leaf, this));
    this.registerView(VIEW_TYPE_PCRM_ANALYTICS, (leaf) => new AnalyticsView(leaf, this));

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
    if (this.settings.useCalendar) this.ensureCalendarRibbon();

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
			id: "open-analytics",
			name: t('Аналитика'),
			callback: () => this.openAnalytics(),
		});
    this.addCommand({
      id: 'new-client',
      name: t('Новый клиент'),
      callback: () => void this.createNewClient(),
    });
      this.addCommand({
      	id: 'link-consultation-to-client',
      	name: 'Привязать клиента',
      	checkCallback: (checking: boolean) => {
      		const file = this.app.workspace.getActiveFile();
      		if (!file || file.parent?.path !== this.sub('consultations')) return false;
      		if (checking) return true;
      		new ClientPickerModal(this.app, this, (client) => {
      			void this.linkConsultationToClient(file, client.basename);
      		}).open();
      		return true;
      	},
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

    this.addCommand({
      id: 'new-purchase',
      name: t('Новая покупка'),
      callback: () => {
        void this.notes.openPurchaseNote(moment().format('YYYY-MM-DD'));
      },
    });
    this.addCommand({
      id: 'new-reflection',
      name: t('Новая рефлексия'),
      callback: () => {
        void this.openReflectionNote(moment().format('YYYY-MM-DD'));
      },
    });
    this.addCommand({
      id: 'open-encyclopedia',
      name: t('Открыть энциклопедию'),
      callback: () => {
        void this.openEncyclopedia();
      },
    });
    this.addCommand({
      id: 'new-encyclopedia-entry',
      name: t('Новая запись энциклопедии'),
      callback: () => {
        void this.openNewEncyclopediaEntry();
      },
    });
    this.addCommand({
      id: 'search-books',
      name: t('Найти книгу'),
      callback: () => {
        void this.openBookSearch();
      },
    });
    this.addCommand({
      id: 'import-goodreads',
      name: t('Импорт из Goodreads'),
      callback: () => {
        void this.openBookImport();
      },
    });
    this.addCommand({
      id: 'open-book-shelf',
      name: t('Полка библиотеки'),
      callback: () => {
        this.openBookShelf();
      },
    });
    this.addCommand({
      id: 'sync-calibre-web',
      name: t('Синхронизировать библиотеку'),
      callback: () => {
        void this.runCalibreSync();
      },
    });
    this.addCommand({
      id: 'add-book-quote',
      name: t('Добавить цитату в книгу'),
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        const inBooks = file.path.startsWith(`${this.settings.folderBooks}/`);
        if (!inBooks) {
          const cache = this.app.metadataCache.getCache(file.path);
          const cls =
            cache?.frontmatter && typeof cache.frontmatter.cssclasses === 'string'
              ? cache.frontmatter.cssclasses
              : '';
          if (!cls.includes('pcrm-book')) return false;
        }
        if (!checking) this.openBookQuote(file);
        return true;
      },
    });

    // кнопка «Добавить цитату» под разделом «Цитаты» в заметках книг
    this.registerMarkdownPostProcessor((el: HTMLElement, ctx: { sourcePath: string }) => {
      el.querySelectorAll('h2').forEach((h: Element) => {
        if (h.textContent?.trim() !== t('Цитаты')) return;
        const cache = this.app.metadataCache.getCache(ctx.sourcePath);
        const cls =
          cache?.frontmatter && typeof cache.frontmatter.cssclasses === 'string'
            ? cache.frontmatter.cssclasses
            : '';
        if (!cls.includes('pcrm-book')) return;
        const btn = h.createEl('button', { cls: 'pcrm-quote-add', text: t('Добавить цитату') });
        btn.onClickEvent(() => {
          const f = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
          if (f instanceof TFile) this.openBookQuote(f);
        });
      });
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

    // счётчики файлов: пересчёт по хранилищу, чтобы числа были верными
    // и у свёрнутых папок (DOM при этом не меняется)
    this.registerEvent(this.app.vault.on('create', () => this.explorer.scheduleIconDecorate()));
    this.registerEvent(this.app.vault.on('delete', () => this.explorer.scheduleIconDecorate()));
    this.registerEvent(this.app.vault.on('rename', () => this.explorer.scheduleIconDecorate()));

    // теги: пересчёт по кэшу метаданных, 400 мс — ждём обновления кэша
    this.registerEvent(this.app.metadataCache.on('changed', () => this.explorer.scheduleTagsRender()));

    // оформление вкладок заметок покупок (как у ежедневника)
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => this.notes.applyPurchaseStyling()),
    );

    // перестройка иконок при смене раскладки (проводник пересоздаётся)
    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.explorer.scheduleIconDecorate()),
    );

    // при закрытии последней вкладки открывается главная страница
    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.scheduleEmptyWorkspaceCheck()),
    );

    // закрыли синхронизируемый файл — отложенный обмен уводит его на сервер
    this.registerEvent(
      this.app.workspace.on('layout-change', () => {
        const closed = this.openFiles.refresh();
        if (closed.length) this.closeSync.schedule();
      }),
    );

    // Папки при загрузке не создаются — только по кнопке «Создать структуру».
    this.app.workspace.onLayoutReady(() => {
      // каждый шаг защищён отдельно: исключение в инициализации проводника
      // или синхронизации больше не обрывает открытие главной страницы
      this.openFiles.refresh(); // раскладка готова: пересобираем набор открытых
      try { this.explorer.init(); } catch (e) { console.error('[PCRM] init проводника:', e); }
      try { this.startSyncTimer(); } catch (e) { console.error('[PCRM] таймер синхронизации:', e); }
      try {
        if (this.settings.syncEnabled && this.sync.ready()) {
          // задержка первого обмена берётся из настроек и зажимается в 3–60 с
          const d = Math.min(Math.max(this.settings.syncStartDelaySeconds, 3), 60);
          this.scheduleSync(d * 1000);
        }
      } catch (e) { console.error('[PCRM] первый обмен:', e); }
      if (this.settings.showHomeOnStart) void this.openHomeOnStart();
      // календарь открывается в правой панели сам, если включён в настройках
      try { if (this.settings.useCalendar) void this.activateCalendarView(); }
      catch (e) { console.error('[PCRM] календарь:', e); }
    });
  }

  onunload(): void {
    // Вкладки не отсоединяем: Obsidian восстановит их при следующей загрузке
    // плагина в тех местах, куда их поставил пользователь.
    this.sync.dispose();
    this.explorer.dispose();
    this.notes.removePurchaseStyling();
  }

  private async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as
      | { settings?: Partial<PcrmSettings>; fileStamps?: Record<string, Stamp>; lastSync?: number }
      | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data?.settings ?? {});
    // настройки шифрования: у обновившихся пользователей блока ещё нет
    if (!this.settings.encryption) this.settings.encryption = emptyEncryption();
    // прежний интервал 15 мин приводится к новому диапазону 1–5 мин
    if (this.settings.syncIntervalMinutes > 5) this.settings.syncIntervalMinutes = 5;
    if (this.settings.syncIntervalMinutes < 1) this.settings.syncIntervalMinutes = 3;
    // лимит обхода всегда зажат в допустимый диапазон; при сбое — стандартный
    const maxDirs = Math.round(Number(this.settings.syncMaxDirs));
    this.settings.syncMaxDirs = Number.isFinite(maxDirs)
      ? Math.min(100000, Math.max(100, maxDirs))
      : 2000;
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
    this.tagsCollapsed =
      (data as { tagsCollapsed?: boolean } | null)?.tagsCollapsed ?? false;
    setLanguage(this.settings.language === 'en' ? 'en' : 'ru');
  }

  async saveAll(): Promise<void> {
    await this.saveData({
      settings: this.settings,
      fileStamps: this.fileStamps,
      lastSync: this.lastSyncAt,
      tagsCollapsed: this.tagsCollapsed,
    });
  }

  // ---------- Делегаты модулей: единая точка входа для views, sync и команд ----------

  ensureFolder(path: string): Promise<void> {
    return this.structure.ensureFolder(path);
  }

  async createStructure(): Promise<void> {
    return this.structure.createStructure();
  }

  async createTemplateFiles(): Promise<void> {
    return this.structure.createTemplateFiles();
  }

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
    return this.structure.renameLanguageFolders(fromNames);
  }

  async createNewClient(): Promise<void> {
    return this.clients.createNewClient();
  }

  async createClientQuick(name: string, phone: string): Promise<TFile | null> {
    return this.clients.createClientQuick(name, phone);
  }

  async linkConsultationToClient(file: TFile, clientName: string): Promise<void> {
    return this.consultations.linkToClient(file, clientName);
  }

  async createConsultation(): Promise<void> {
    return this.consultations.createConsultation();
  }

    async readPreviousConsultation(client: TFile): Promise<{ request: string; result: string }> {
    return this.consultations.readPreviousConsultation(client);
  }

  async openDailyNote(date: string): Promise<void> {
    return this.notes.openDailyNote(date);
  }

  async openPurchaseNote(date: string): Promise<void> {
    return this.notes.openPurchaseNote(date);
  }

  /** Открывает (создаёт при отсутствии) заметку рефлексии на дату. */
  async openReflectionNote(date: string): Promise<void> {
    return this.reflection.openReflectionNote(date);
  }

  /** Открывает окно энциклопедии с указателем и поиском. */
  async openEncyclopedia(): Promise<void> {
    new EncyclopediaModal(
      this.app,
      () => this.encyclopedia.getEntries(),
      (file) => this.encyclopedia.openEntry(file),
      () => void this.openNewEncyclopediaEntry(),
    ).open();
  }

  /** Открывает форму новой записи энциклопедии. */
  async openNewEncyclopediaEntry(): Promise<void> {
    new NewEncyclopediaEntryModal(this.app, (title) => this.encyclopedia.createEntry(title)).open();
  }

  /** Открывает окно поиска книг. */
  openBookSearch(): void {
    new BookSearchModal(
      this.app,
      (q) => this.library.search(q),
      (hit) => this.library.addBookToPlan(hit),
    ).open();
  }

  /** Открывает окно импорта выгрузки Goodreads. */
  openBookImport(): void {
    new BookImportModal(this.app, (rows) => this.library.importGoodreads(rows)).open();
  }

  /** Открывает полку библиотеки: грид обложек с фильтрами. */
  openBookShelf(): void {
    new ShelfModal(this.app, this.library.listBooksForShelf(), (path) => {
      void this.app.workspace.openLinkText(path, '');
    }).open();
  }

  /** Запускает синхронизацию библиотеки с Calibre-Web и показывает отчёт. */
  async runCalibreSync(): Promise<void> {
    const s = this.settings;
    const host: SyncHost = {
      app: this.app,
      booksFolderPath: () => this.library.booksFolderPath(),
      getBooks: () => this.library.listBooksForShelf(),
      librarySource: s.librarySource,
      libraryUrl: s.libraryUrl,
      libraryUser: s.libraryUser,
      libraryPassword: s.libraryPassword,
    };
    const report = await new CalibreSync(host).run();
    new SyncReportModal(this.app, report).open();
  }

  /** Открывает форму добавления цитаты в заметку книги. */
  openBookQuote(file?: TFile): void {
    const target = file ?? this.app.workspace.getActiveFile();
    if (!target) return;
    new QuoteModal(this.app, (quote, page, withMeeting, date, time) =>
      void this.library.addQuote(target, quote, page, withMeeting, date, time),
    ).open();
  }

  refreshFolderIcons(): void {
    this.explorer.refreshFolderIcons();
  }

  refreshServiceFolders(): void {
    this.explorer.refreshServiceFolders();
  }

  // ---------- Календарь ----------

  /** Добавляет иконку календаря в ленту, если её там ещё нет. Защита от
   *  дублей: элемент помечается классом pcrm-ribbon-calendar, и перед
   *  добавлением проверяется его присутствие в DOM — даже если ссылка
   *  calendarRibbonEl потерялась (перезагрузка плагина, перестройка ленты),
   *  вторая иконка не появится: осиротевший элемент заменяется свежим. */
  private ensureCalendarRibbon(): void {
    if (this.calendarRibbonEl) return;
    const existing = document.querySelector('.pcrm-ribbon-calendar');
    if (existing) existing.remove();
    const el = this.addRibbonIcon('calendar', t('Календарь'), () => {
      void this.activateCalendarView();
    });
    el.addClass('pcrm-ribbon-calendar');
    this.calendarRibbonEl = el;
  }

  /** Применяет переключатель календаря: показывает или убирает иконку ленты.
   *  Открытая панель календаря при выключении закрывается. */
  refreshCalendarUi(): void {
    if (this.settings.useCalendar) {
      this.ensureCalendarRibbon();
    } else {
      if (this.calendarRibbonEl) {
        this.calendarRibbonEl.detach();
        this.calendarRibbonEl = null;
      }
      document.querySelector('.pcrm-ribbon-calendar')?.remove();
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

  /** Запуск с главной страницей: закрывает вкладки прошлого запуска и, если
   *  главная не восстановилась, открывает её. Восстановление рабочей области
   *  может завершаться уже после onLayoutReady — вкладки, появившиеся позже,
   *  убирает повторная проверка. */
  private openHomeOnStart(): void {
    // Последовательность самовосстанавливающаяся: даже если восстановленная
    // вкладка главной была закрыта вместе с прочими — openHomePage открывает
    // её заново. Повторная проверка через 1,2 с добирает вкладки, чьё
    // восстановление завершилось уже после onLayoutReady, и снова
    // гарантирует открытую главную.
    const run = (): void => {
      try {
        this.closeRestoredLeaves();
      } catch (e) {
        console.error('[PCRM] очистка вкладок прошлого запуска:', e);
      }
      // openHomePage — async-функция: синхронный try/catch её ошибок не ловит,
      // сбой превращается в необработанный rejection («No tab group found»
      // выбрасывает getLeaf в момент onLayoutReady). Перехватываем явно.
      void this.openHomePage().catch((e) => {
        console.error('[PCRM] открытие главной при запуске:', e);
      });
    };
    run();
    window.setTimeout(run, 1200);
    window.setTimeout(run, 3000);
  }

  /** Закрывает вкладки прошлого запуска; при «Открывать главную страницу при
   *  запуске» рабочая область начинается с чистого окна, где открыта только
   *  главная. Боковые панели не трогаем. Возвращает true, если восстановленная
   *  вкладка главной сохранилась и показана. Тип вкладки берём из сохранённого
   *  состояния через getViewState: при старте Obsidian откладывает загрузку
   *  вьюх восстановленных вкладок (deferred), и в момент onLayoutReady у
   *  вкладки главной leaf.view ещё не создан — прежняя проверка по view.getType
   *  не видела тип и закрывала вкладку главной вместе с остальными. */
  private closeRestoredLeaves(): boolean {
    const ws = this.app.workspace as unknown as {
      getLeftLeaves?: () => unknown[];
      getRightLeaves?: () => unknown[];
      revealLeaf?: (leaf: unknown) => void;
    };
    const side = new Set<unknown>([
      ...(ws.getLeftLeaves?.() ?? []),
      ...(ws.getRightLeaves?.() ?? []),
    ]);
    let homeLeaf: unknown = null;
    const stale: unknown[] = [];
    for (const leaf of this.collectRootLeaves()) {
      if (side.has(leaf)) continue;
      // главную страницу не закрываем: закрываются только вкладки прошлого
      // запуска. getViewState возвращает тип даже для вкладки с ещё
      // не загруженной вьюхой.
      const ls = leaf as {
        getViewState?: () => { type?: string } | null;
        view?: { getType?: () => string };
      };
      const type = ls.getViewState?.()?.type ?? ls.view?.getType?.();
      if (type === VIEW_TYPE_PCRM_HOME) {
        homeLeaf = leaf;
        continue;
      }
      stale.push(leaf);
    }
    for (const leaf of stale) (leaf as { detach?: () => void }).detach?.();
    if (homeLeaf) ws.revealLeaf?.(homeLeaf);
    return homeLeaf !== null;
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

  /** Берёт пустую вкладку или создаёт новую. В момент onLayoutReady группы
   *  вкладок воркспейса могут быть ещё не собраны: getLeaf бросает
   *  «No tab group found» — повторяем с растущими паузами до ~2 с.
   *  Возвращает null, если так и не удалось (воркспейс всегда пуст?). */
  private async acquireRootLeaf(): Promise<WorkspaceLeaf | null> {
    const ws = this.app.workspace;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const empty = ws.getLeavesOfType('empty')[0];
        if (empty) return empty;
        return ws.getLeaf('tab');
      } catch (e) {
        console.error(`[PCRM] группа вкладок не готова, попытка ${attempt + 1}:`, e);
        await new Promise((r) => window.setTimeout(r, 50 * (attempt + 1)));
      }
    }
    return null;
  }

  async openAnalytics(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_PCRM_ANALYTICS)[0];
    if (!leaf) {
      // если в рабочей области осталась пустая вкладка — открываем аналитику в ней
      const acquired = await this.acquireRootLeaf();
      if (!acquired) return;
      leaf = acquired;
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_ANALYTICS, active: true });
    } else if (!(leaf.view instanceof AnalyticsView)) {
      // у восстановленной вкладки вьюха ещё не загружена (deferred): одного
      // revealLeaf может не хватить, чтобы вкладка стала активной, —
      // создаём вьюху явно через setViewState
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_ANALYTICS, active: true });
    }
    void ws.revealLeaf(leaf);
  }

  /** Открывает карточку клиента по имени из папки «Практика/Клиенты». */
  async openClient(name: string): Promise<void> {
    const dir = `${this.settings.folderPractice}/${this.sub('clients')}`;
    const file = this.app.vault.getAbstractFileByPath(`${dir}/${name}.md`);
    if (file instanceof TFile) {
      const leaf = this.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(file);
    }
  }

  async openHomePage(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_PCRM_HOME)[0];
    if (!leaf) {
      // если в рабочей области осталась пустая вкладка — открываем главную в ней
      const acquired = await this.acquireRootLeaf();
      if (!acquired) return;
      leaf = acquired;
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_HOME, active: true });
    } else if (!(leaf.view instanceof HomeView)) {
      // у восстановленной вкладки вьюха ещё не загружена (deferred): одного
      // revealLeaf может не хватить, чтобы вкладка стала активной, —
      // создаём вьюху явно через setViewState
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_HOME, active: true });
    }
    void ws.revealLeaf(leaf);
  }

  /** Открывает главную вьюху и показывает страницу «Заметки по тегу». */
  async openTagResults(tag: string): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_PCRM_HOME)[0];
    if (leaf) {
      void ws.revealLeaf(leaf);
    } else {
      const acquired = await this.acquireRootLeaf();
      if (!acquired) return;
      leaf = acquired;
      await leaf.setViewState({ type: VIEW_TYPE_PCRM_HOME, active: true });
    }
    const view = leaf.view;
    if (view instanceof HomeView) await view.showTagResults(tag);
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
