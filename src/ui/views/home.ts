import {
  ItemView,
  Notice,
  TFile,
  TFolder,
  WorkspaceLeaf,
  getAllTags,
  moment,
  setIcon,
} from 'obsidian';
import { VIEW_TYPE_PCRM_HOME } from '../../constants';
import { t } from '../../i18n';
import { ClientPickerModal } from '../modals';
import type PcrmPlugin from '../../main';

/** Результат поиска: файл, признак совпадения в имени и строка-фрагмент. */
interface SearchHit {
  file: TFile;
  /** Совпадение по имени файла: такие показываются первыми. */
  nameMatch: boolean;
  /** Строка из содержимого с первым совпадением; пусто для нетекстовых файлов. */
  snippet: string;
}

export class HomeView extends ItemView {
  /** onOpen уже выполнен: до этого страница тега ставится в очередь. */
  private opened = false;
  /** Тег, страница которого должна открыться первой (вместо приветствия). */
  private pendingTag: string | null = null;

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
    this.opened = true;
    const tag = this.pendingTag;
    this.pendingTag = null;
    // открытие по клику на тег: сразу показываем страницу результатов
    if (tag) await this.showTagResults(tag);
    else await this.render();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  private async render(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('pcrm-home');

    // строка поиска — в начале страницы
    this.renderSearchBar(root);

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
        icon: 'sparkles',
        label: t('Рефлексия'),
        run: () => void this.plugin.openReflectionNote(moment().format('YYYY-MM-DD')),
      },
      {
        icon: 'book',
        label: t('Энциклопедия'),
        run: () => void this.plugin.openEncyclopedia(),
      },
      {
        icon: 'library',
        label: t('Библиотека'),
        run: () => void this.plugin.openBookSearch(),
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
      `${this.plugin.sub('clients')}`,
    );
    let clientCount = 0;
    if (clientsDir instanceof TFolder) {
      clientCount = clientsDir.children.filter((c) => c instanceof TFile).length;
    }
    const consDir = this.app.vault.getAbstractFileByPath(
      `${this.plugin.sub('consultations')}`,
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

    // план чтения
    const libraryPlan = this.plugin.library.collectPlan();
    if (libraryPlan.plan + libraryPlan.reading + libraryPlan.done > 0) {
      const planBox = root.createDiv({ cls: 'pcrm-home-plan' });
      planBox.createDiv({ cls: 'pcrm-home-plan-title', text: t('План чтения') });
      const counters = planBox.createDiv({ cls: 'pcrm-home-plan-counters' });
      counters.createSpan({ cls: 'pcrm-home-plan-counter', text: `${t('План')}: ${libraryPlan.plan}` });
      counters.createSpan({ cls: 'pcrm-home-plan-counter', text: `${t('Читаю')}: ${libraryPlan.reading}` });
      counters.createSpan({ cls: 'pcrm-home-plan-counter', text: `${t('Прочитано')}: ${libraryPlan.done}` });
      if (libraryPlan.readingFiles.length > 0) {
        const list = planBox.createDiv({ cls: 'pcrm-home-plan-list' });
        for (const it of libraryPlan.readingFiles.slice(0, 5)) {
          const row = list.createDiv({ cls: 'pcrm-home-plan-item', text: it.title });
          row.addEventListener('click', () => {
            void this.app.workspace.getLeaf('tab').openFile(it.file);
          });
        }
        if (libraryPlan.readingFiles.length > 5) {
          planBox.createDiv({
            cls: 'pcrm-home-plan-more',
            text: t('И ещё: %1').replace('%1', String(libraryPlan.readingFiles.length - 5)),
          });
        }
      }
      const findBtn = planBox.createDiv({ cls: 'pcrm-home-plan-find', text: t('Найти книгу') });
      findBtn.addEventListener('click', () => void this.plugin.openBookSearch());
    }
  }

  // ---------- Виртуальные страницы: поиск и теги ----------

  /** Шапка виртуальной страницы вместо главной: «← Назад» и заголовок. */
  private renderPageTop(title: string): HTMLElement {
    const root = this.contentEl;
    root.empty();
    root.addClass('pcrm-home');
    const back = root.createDiv({ cls: 'pcrm-search-back', text: '← ' + t('Назад') });
    back.addEventListener('click', () => void this.render());
    root.createDiv({ cls: 'pcrm-search-title', text: title });
    return root;
  }

  /** Строка поиска с кнопкой-лупой. Иконка кнопки задаётся в styles.css
   *  (фоновый SVG), сама кнопка пустая. */
  private renderSearchBar(root: HTMLElement): void {
    const bar = root.createDiv({ cls: 'pcrm-home-search' });
    const input = bar.createEl('input', {
      cls: 'pcrm-search-input',
      attr: {
        type: 'text',
        placeholder: t('Поиск по хранилищу'),
        'aria-label': t('Поиск по хранилищу'),
      },
    });
    const btn = bar.createEl('button', {
      cls: 'pcrm-search-btn',
      attr: { 'aria-label': t('Найти'), title: t('Найти') },
    });
    const run = (): void => void this.runSearch(input.value);
    btn.addEventListener('click', run);
    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') run();
    });
  }

  /** Поиск по всему хранилищу: по имени любого файла и по содержимому
   *  заметок. Результаты открываются виртуальной страницей вместо главной. */
  private async runSearch(query: string): Promise<void> {
    const q = query.trim();
    if (!q) {
      new Notice(t('Введите запрос для поиска'));
      return;
    }
    const needle = q.toLowerCase();
    const root = this.renderPageTop(t('Результаты поиска'));

    const hits: SearchHit[] = [];
    for (const f of this.app.vault.getFiles()) {
      const nameMatch = f.name.toLowerCase().includes(needle);
      let snippet = '';
      if (f.extension === 'md') {
        let text = '';
        try {
          text = await this.app.vault.cachedRead(f);
        } catch {
          text = '';
        }
        snippet = this.firstMatchLine(text, needle);
      }
      if (nameMatch || snippet) {
        hits.push({ file: f, nameMatch, snippet });
        // страховка от очень больших хранилищ
        if (hits.length >= 500) break;
      }
    }

    // сначала совпадения в имени, затем в содержимом; внутри групп — по имени
    hits.sort(
      (a, b) =>
        Number(b.nameMatch) - Number(a.nameMatch) ||
        a.file.name.localeCompare(b.file.name),
    );

    root.createDiv({
      cls: 'pcrm-search-count',
      text: t('Найдено: %1').replace('%1', String(hits.length)),
    });

    if (!hits.length) {
      root.createDiv({ cls: 'pcrm-search-empty', text: t('Ничего не найдено') });
      return;
    }

    const list = root.createDiv({ cls: 'pcrm-search-results' });
    for (const hit of hits.slice(0, 100)) {
      const item = list.createDiv({ cls: 'pcrm-search-result' });
      this.highlightText(
        item.createDiv({ cls: 'pcrm-search-result-name' }),
        hit.file.basename,
        needle,
      );
      const dir = hit.file.parent ? hit.file.parent.path : hit.file.path;
      if (dir) item.createDiv({ cls: 'pcrm-search-result-path', text: dir });
      if (hit.snippet) {
        this.highlightText(
          item.createDiv({ cls: 'pcrm-search-result-snippet' }),
          hit.snippet,
          needle,
        );
      }
      item.addEventListener('click', () => {
        const leaf = this.app.workspace.getLeaf('tab');
        if (leaf) void leaf.openFile(hit.file);
      });
    }
  }

  /** Страница «Заметки по тегу»: все заметки с тегом из кэша метаданных
   *  (frontmatter и инлайн), отсортированные по дате создания файла
   *  по убыванию — свежие первыми. */
  async showTagResults(tag: string): Promise<void> {
    const name = tag.replace(/^#/, '').trim().toLowerCase();
    if (!name) return;
    if (!this.opened) {
      // вьюха ещё не открылась: показываем эту страницу вместо приветствия
      this.pendingTag = tag;
      return;
    }
    const root = this.renderPageTop(t('Заметки по тегу #%1').replace('%1', name));
    const found: TFile[] = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      const cache = this.app.metadataCache.getFileCache(f);
      if (!cache) continue;
      let match = false;
      for (const tg of getAllTags(cache) ?? []) {
        if (tg.replace(/^#/, '').trim().toLowerCase() === name) {
          match = true;
          break;
        }
      }
      if (match) found.push(f);
    }
    // сортировка по дате создания файла по убыванию
    found.sort((a, b) => b.stat.ctime - a.stat.ctime);

    root.createDiv({
      cls: 'pcrm-search-count',
      text: t('Найдено: %1').replace('%1', String(found.length)),
    });
    if (!found.length) {
      root.createDiv({ cls: 'pcrm-search-empty', text: t('Нет заметок с этим тегом') });
      return;
    }
    const list = root.createDiv({ cls: 'pcrm-search-results' });
    for (const f of found.slice(0, 100)) {
      const item = list.createDiv({ cls: 'pcrm-search-result' });
      item.createDiv({ cls: 'pcrm-search-result-name', text: f.basename });
      const dir = f.parent ? f.parent.path : f.path;
      if (dir) item.createDiv({ cls: 'pcrm-search-result-path', text: dir });
      item.createDiv({
        cls: 'pcrm-search-result-date',
        text: `${t('Дата создания')}: ${moment(f.stat.ctime).format('DD.MM.YYYY HH:mm')}`,
      });
      item.addEventListener('click', () => {
        const leaf = this.app.workspace.getLeaf('tab');
        if (leaf) void leaf.openFile(f);
      });
    }
  }

  /** Первая строка содержимого с совпадением, обрезанная до ~150 символов
   *  вокруг совпадения. Пустая строка — если совпадения нет. */
  private firstMatchLine(text: string, needle: string): string {
    const idx = text.toLowerCase().indexOf(needle);
    if (idx < 0) return '';
    const lineStart = text.lastIndexOf('\n', idx) + 1;
    const nl = text.indexOf('\n', idx);
    const raw = text.slice(lineStart, nl < 0 ? text.length : nl);
    // trim() в строке сдвигает индексы: учитываем ведущие пробелы
    const lead = raw.length - raw.trimStart().length;
    const line = raw.trim();
    const rel = idx - lineStart - lead;
    const start = Math.max(0, rel - 60);
    const end = Math.min(line.length, rel + needle.length + 90);
    let cut = line.slice(start, end).trim();
    if (start > 0) cut = '…' + cut;
    if (end < line.length) cut = cut + '…';
    return cut;
  }

  /** Вставляет текст с подсветкой совпадений спанами pcrm-search-mark. */
  private highlightText(el: HTMLElement, text: string, needle: string): void {
    const lower = text.toLowerCase();
    let pos = 0;
    for (;;) {
      const idx = lower.indexOf(needle, pos);
      if (idx < 0) {
        if (pos < text.length) el.appendText(text.slice(pos));
        break;
      }
      el.appendText(text.slice(pos, idx));
      el.createSpan({ cls: 'pcrm-search-mark', text: text.slice(idx, idx + needle.length) });
      pos = idx + needle.length;
    }
  }
}
