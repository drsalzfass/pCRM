import {
  ItemView,
  TFile,
  WorkspaceLeaf,
  moment,
} from 'obsidian';
import { VIEW_TYPE_PCRM_CALENDAR } from '../../constants';
import { t } from '../../i18n';
import { ConfirmModal } from '../modals';
import type PcrmPlugin from '../../main';

export interface CalendarItem {
  file: TFile;
  date: string;   // ГГГГ-ММ-ДД
  time: string;   // ЧЧ:ММ или ''
  client: string; // имя клиента или ''
}

/** Итог разбора задач заметки Ежедневника за день. */
interface DailyTasks {
  status: 'none' | 'open' | 'done';
  open: string[]; // тексты незакрытых содержательных задач
}

export class CalendarView extends ItemView {
  private year: number;
  private month: number; // 0–11
  /** Выбранный день (ГГГГ-ММ-ДД): его данные показывает инфоблок. */
  private selected: string;
  /** Таймер отложенной перерисовки. Тип number | undefined — clearTimeout
   *  не принимает null (ошибка TS2769), поэтому вместо null используем undefined. */
  private renderTimer: number | undefined;
  /** Консультации текущего месяца — кэш последней полной отрисовки. */
  private lastByDay: Map<string, CalendarItem[]> = new Map();
  /** Счётчик запросов инфоблока: пока один вызов читает файл, другой
   *  может выбрать новый день — устаревший вызов ничего не дорисует. */
  private infoSeq = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: PcrmPlugin) {
    super(leaf);
    const now = moment();
    this.year = now.year();
    this.month = now.month();
    this.selected = now.format('YYYY-MM-DD');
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
    // авторендер: изменились заметки Ежедневника или консультации — перерисовать
    this.registerEvent(
      this.app.metadataCache.on('changed', (file) => this.scheduleRedraw(file.path)),
    );
    this.registerEvent(
      this.app.vault.on('create', (f) => this.scheduleRedraw(f.path)),
    );
    this.registerEvent(
      this.app.metadataCache.on('deleted', (f) => this.scheduleRedraw(f.path)),
    );
    this.registerEvent(
      this.app.vault.on('rename', (f, oldPath) => {
        this.scheduleRedraw(oldPath);
        this.scheduleRedraw(f.path);
      }),
    );
  }

  async onClose(): Promise<void> {
    if (this.renderTimer !== undefined) {
      window.clearTimeout(this.renderTimer);
      this.renderTimer = undefined;
    }
    this.contentEl.empty();
  }

  /** Отложенная перерисовка с дебаунсом 300 мс, если изменился файл
   *  Ежедневника или консультации. Посторонние файлы игнорируются. */
  private scheduleRedraw(path: string): void {
    const s = this.plugin.settings;
    const qm = s.folderBooks && s.folderBookQuotes ? `${s.folderBooks}/${s.folderBookQuotes}` : '';
    const prefixes = [s.folderJournal, s.folderPurchases, `${s.folderPractice}/${this.plugin.sub('consultations')}`, qm].map(
      (p) => (p.endsWith('/') ? p : p + '/'),
    );
    if (!prefixes.some((p) => path.startsWith(p))) return;
    if (this.renderTimer !== undefined) {
      window.clearTimeout(this.renderTimer);
    }
    this.renderTimer = window.setTimeout(() => {
      this.renderTimer = undefined;
      void this.render();
    }, 300);
  }

  /** Разбор задач заметки Ежедневника за день по её тексту.
   *  Строка «только чекбокс» (нет текста после маркера) задачей не считается:
   *  пустые строки шаблона не должны выглядеть незакрытой работой.
   *  'none' — заметки нет либо содержательных задач в ней нет,
   *  'open' — есть незакрытые, 'done' — все содержательные закрыты. */
  private async dailyTasks(date: string): Promise<DailyTasks> {
    const file = this.dailyNoteFile(date);
    if (!file) return { status: 'none', open: [] };
    let text = '';
    try {
      text = await this.app.vault.cachedRead(file);
    } catch {
      return { status: 'none', open: [] };
    }
    const open: string[] = [];
    let done = 0;
    for (const raw of text.split('\n')) {
      const m = raw.match(/^\s*[-*+]\s+\[([^\]]{1})\]\s?(.*)$/);
      if (!m) continue;
      const body = (m[2] ?? '').trim();
      if (!body) continue; // строка «только чекбокс» — не задача
      if (m[1] === 'x' || m[1] === 'X') done++;
      else open.push(body);
    }
    if (open.length) return { status: 'open', open };
    if (done) return { status: 'done', open: [] };
    return { status: 'none', open: [] };
  }

  /** Файл заметки покупки за день (или null, если не создана). */
  private purchaseNoteFile(date: string): any {
    const folder = this.plugin.settings.folderPurchases || 'Покупки';
    const path = `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
    const f = this.app.vault.getAbstractFileByPath(path);
    return f && (f as any).path === path ? (f as any) : null;
  }

  /** Счёт покупок за день: строка-чекбокс — слот, закрытый чекбокс — отметка.
   *  Чекбоксы без подписи (нет текста после маркера) в расчёт не берутся:
   *  пустые строки шаблона не попадают ни в сумму, ни в счётчик. */
  private async purchaseTasks(date: string): Promise<{ total: number; done: number }> {
    const file = this.purchaseNoteFile(date);
    if (!file) return { total: 0, done: 0 };
    let text = '';
    try {
      text = await this.app.vault.cachedRead(file);
    } catch {
      return { total: 0, done: 0 };
    }
    let total = 0;
    let done = 0;
    for (const raw of text.split('\n')) {
      const m = raw.match(/^\s*[-*+]\s+\[([^\]]{1})\]\s?(.*)$/);
      if (!m) continue;
      const body = (m[2] ?? '').trim();
      if (!body) continue; // чекбокс без подписи — в расчёт не берём
      total++;
      if (m[1] === 'x' || m[1] === 'X') done++;
    }
    return { total, done };
  }

  /** Строка покупок в подписи дня: всегда выводится при включённой настройке. */
  private async renderPurchases(info: HTMLElement, date: string, seq: number): Promise<void> {
    const s = this.plugin.settings;
    if (!s.showPurchaseInfo) return;
    const counts = await this.purchaseTasks(date);
    const noteExists = !!this.purchaseNoteFile(date);
    if (seq !== this.infoSeq) return;
    const label = counts.total
      ? `${t('Покупки')}: ${counts.done} ${t('из')} ${counts.total}`
      : t('Покупок нет');
    info
      .createDiv({ cls: 'pcrm-cal-info-label pcrm-cal-info-purchases', text: label })
      .addEventListener('click', () => {
        // есть записи — или заметка уже создана: открываем без вопросов
        if (counts.total || noteExists) {
          void this.plugin.openPurchaseNote(date);
          return;
        }
        // заметки нет: сначала подтверждение, затем создание записи
        new ConfirmModal(
          this.app,
          t('Покупки'),
          t('Создать запись покупок на %1?').replace('%1', date),
          () => {
            void this.plugin.openPurchaseNote(date);
          },
        ).open();
      });
  }


  /** Файл заметки Ежедневника за дату или null, если заметки нет.
   *  Читается из кэша метаданных — без обращения к диску. */
  private dailyNoteFile(date: string): TFile | null {
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    const path = `${this.plugin.settings.folderJournal}/${year}/${month}/${date}.md`;
    const f = this.app.metadataCache.getFirstLinkpathDest(path, '');
    return f instanceof TFile ? f : null;
  }

  private shiftMonth(delta: number): void {
    const d = moment({ year: this.year, month: this.month, day: 1 }).add(delta, 'month');
    this.year = d.year();
    this.month = d.month();
    void this.render();
  }

  /** Консультации текущего месяца по дням.
   *  Дата в frontmatter («дата») — источник истины: она обновляется при
   *  редактировании консультации, а имя файла может отставать от неё.
   *  Время и клиент — из frontmatter; непрочитанные файлы пишут
   *  предупреждение в консоль, а не пропадают молча. */
  private async itemsByMonth(): Promise<Map<string, CalendarItem[]>> {
    const map = new Map<string, CalendarItem[]>();
    const folder = `${this.plugin.settings.folderPractice}/${this.plugin.sub('consultations')}`;
    const prefix = folder + '/';
    const sq = this.plugin.settings;
    const qmPrefix =
      sq.folderBooks && sq.folderBookQuotes
        ? `${sq.folderBooks}/${sq.folderBookQuotes}/`
        : '';
    const monthPrefix = `${this.year}-${('0' + (this.month + 1)).slice(-2)}-`;
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.startsWith(prefix) || (qmPrefix !== '' && f.path.startsWith(qmPrefix)));

    for (const file of files) {
      let date = '';
      let time = '';
      const m = file.basename.match(/^(\d{4}-\d{2}-\d{2})(?: (\d{2})-(\d{2}))?/);
      if (m) {
        date = m[1];
        time = m[2] ? `${m[2]}:${m[3]}` : '';
      }
      let client = '';
      try {
        const text = await this.app.vault.cachedRead(file);
        // дата из frontmatter важнее имени файла
        const fm = text.match(/^дата(?: консультации)?:\s*"?(\d{4}-\d{2}-\d{2})/m);
        if (fm && fm[1] !== date) {
          date = fm[1];
          time = '';
        }
        if (!date) {
          console.warn('[pCRM] консультация без распознанной даты пропущена:', file.path);
          continue;
        }
        if (!date.startsWith(monthPrefix)) continue;
        const tm = text.match(/^время(?: консультации)?:\s*"?(\d{1,2}:\d{2})/m);
        if (tm) time = ('0' + tm[1]).slice(-5);
        // клиент: [[Имя]] или клиент: "Имя"
        const cm =
          text.match(/^клиент:\s*\[\[([^\]]+)\]\]/im) ??
          text.match(/^клиент:\s*"?([^"\n[]+?)"?\s*$/im);
        if (cm) client = (cm[1] ?? '').trim();
        if (!client) {
          // запись без клиента: имя из поля «имя»
          const nm = text.match(/^имя:\s*"?([^"\n]+?)"?\s*$/im);
          if (nm) client = (nm[1] ?? '').trim();
        }
      } catch (e) {
        console.warn('[pCRM] консультация не прочитана:', file.path, e);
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
    // данные сначала, DOM потом: параллельный запуск просто перезапишет вывод
    const byDay = await this.itemsByMonth();
    this.lastByDay = byDay;
    // задачи всех дней месяца — до построения сетки
    const first = moment({ year: this.year, month: this.month, day: 1 });
    const tasksByDay = new Map<string, DailyTasks>();
    for (let d = 1; d <= first.daysInMonth(); d++) {
      const date = moment({ year: this.year, month: this.month, day: d }).format('YYYY-MM-DD');
      tasksByDay.set(date, await this.dailyTasks(date));
    }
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

    const offset = (first.day() + 6) % 7; // отступ до 1-го числа (Пн — первый столбец)
    for (let i = 0; i < offset; i++) {
      grid.createDiv({ cls: 'pcrm-cal-day pcrm-cal-empty' });
    }

    const today = moment().format('YYYY-MM-DD');

    for (let d = 1; d <= first.daysInMonth(); d++) {
      const date = moment({ year: this.year, month: this.month, day: d }).format('YYYY-MM-DD');
      // подсветка: консультация — фиолетовый, свободный будущий/текущий —
      // зелёный, прошедший без консультации — серый. Прошедший день
      // с консультацией остаётся фиолетовым: встреча должна быть видна.
      const hasConsult = (byDay.get(date)?.length ?? 0) > 0;
      const tone = hasConsult
        ? ' pcrm-cal-busy'
        : date < today
          ? ' pcrm-cal-past'
          : ' pcrm-cal-free';
      const cell = grid.createDiv({
        cls:
          'pcrm-cal-day' +
          (date === today ? ' pcrm-cal-today-cell' : '') +
          (date === this.selected ? ' pcrm-cal-selected' : '') +
          tone,
        attr: { 'data-date': date },
      });
      cell.createDiv({ cls: 'pcrm-cal-daynum', text: String(d) });
      const tasks = tasksByDay.get(date) ?? { status: 'none' as const, open: [] };
      if (tasks.status === 'open') cell.createDiv({ cls: 'pcrm-day-badge pcrm-day-alert', text: '!' });
      if (tasks.status === 'done') cell.createDiv({ cls: 'pcrm-day-badge pcrm-day-done', text: '★' });
      // клик по дню: заметки нет — предлагаем создать; заметка есть —
      // ничего не делаем. Консультации из ячейки не открываются:
      // они доступны в списке консультаций и в инфоблоке.
      cell.addEventListener('click', () => {
        this.selectDate(date);
        if (!this.dailyNoteFile(date)) {
          new ConfirmModal(
            this.app,
            t('Заметка Ежедневника'),
            t('Создать заметку на %1?').replace('%1', date),
            () => {
              void this.plugin.openDailyNote(date);
            },
          ).open();
        }
      });
    }

    // добиваем последнюю строку пустыми ячейками
    const total = offset + first.daysInMonth();
    const tail = (7 - (total % 7)) % 7;
    for (let i = 0; i < tail; i++) {
      grid.createDiv({ cls: 'pcrm-cal-day pcrm-cal-empty' });
    }

    void this.renderInfo();
  }

  /** Выбор дня без перерисовки панели: сдвигаем выделение ячейки
   *  и пересобираем только инфоблок. */
  private selectDate(date: string): void {
    this.selected = date;
    const prev = this.contentEl.querySelector('.pcrm-cal-selected');
    if (prev) prev.removeClass('pcrm-cal-selected');
    const cell = this.contentEl.querySelector(`.pcrm-cal-day[data-date="${date}"]`);
    if (cell) cell.addClass('pcrm-cal-selected');
    void this.renderInfo();
  }

  /** Инфоблок: консультации и незавершённые задачи выбранного дня.
   *  Асинхронный: задачи читаются из заметки дня; счётчик infoSeq
   *  не даёт устаревшему вызову дорисовать чужой день. */
  private async renderInfo(): Promise<void> {
    const seq = ++this.infoSeq;
    const root = this.contentEl;
    for (const old of Array.from(root.querySelectorAll('.pcrm-cal-info'))) old.remove();
    const info = root.createDiv({ cls: 'pcrm-cal-info' });
    const today = moment().format('YYYY-MM-DD');
    const date = this.selected;
    const items = this.lastByDay.get(date) ?? [];
    const title = info.createDiv({ cls: 'pcrm-cal-info-title' });
    title.setText(date === today ? t('Сегодня') : date);
    if (!items.length) {
      info.createDiv({ cls: 'pcrm-cal-info-empty', text: t('Консультаций нет') });
    } else {
      info.createDiv({ cls: 'pcrm-cal-info-label', text: t('Время консультации') });
      for (const item of items) {
        info
          .createDiv({
            cls: 'pcrm-cal-info-item',
            text:
              (item.time || t('Время не указано')) +
              (item.client ? ' — ' + item.client : ''),
          })
          .addEventListener('click', () => {
            const leaf = this.app.workspace.getLeaf('tab');
            if (leaf) void leaf.openFile(item.file);
          });
      }
    }
    // незавершённые задачи выбранного дня; клик по строке открывает заметку
    const tasks = await this.dailyTasks(date);
    if (seq !== this.infoSeq) return; // пока читали файл, выбрали другой день
    if (!tasks.open.length) {
      // задач нет, но заметка существует — подпись-ссылка на запись дня;
      // заметки нет — прежняя логика: ничего не показываем
      if (this.dailyNoteFile(date)) {
        info
          .createDiv({ cls: 'pcrm-cal-info-label pcrm-cal-info-tasks pcrm-cal-info-none', text: t('Нет задач') })
          .addEventListener('click', () => {
            void this.plugin.openDailyNote(date);
          });
      }
    } else {
      info.createDiv({ cls: 'pcrm-cal-info-label pcrm-cal-info-tasks', text: t('Незавершённые задачи') });
      for (const task of tasks.open) {
        const row = info.createDiv({ cls: 'pcrm-tasks-item' });
        row.createSpan({ cls: 'pcrm-tasks-box' });
        row.createSpan({ cls: 'pcrm-tasks-text', text: task });
        row.addEventListener('click', () => {
          void this.plugin.openDailyNote(date);
        });
      }
    }
    // покупки выбранного дня — строка выводится всегда при включённой настройке
    void this.renderPurchases(info, date, seq);
  }
}
