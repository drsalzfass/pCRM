import {
  ItemView,
  TFile,
  WorkspaceLeaf,
  moment,
} from 'obsidian';
import { VIEW_TYPE_PCRM_CALENDAR } from '../constants';
import { t } from '../i18n';
import type PcrmPlugin from '../main';

export interface CalendarItem {
  file: TFile;
  date: string;   // ГГГГ-ММ-ДД
  time: string;   // ЧЧ:ММ или ''
  client: string; // имя клиента или ''
}

export class CalendarView extends ItemView {
  private year: number;
  private month: number; // 0–11
  /** Выбранный день (ГГГГ-ММ-ДД): его консультации показывает инфоблок. */
  private selected: string;
  /** Таймер отложенной перерисовки. Тип number | undefined — clearTimeout
   *  не принимает null (ошибка TS2769), поэтому вместо null используем undefined. */
  private renderTimer: number | undefined;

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
    // авторендер: изменилась заметка Ежедневника — перерисовать календарь
    this.registerEvent(
      this.app.metadataCache.on('changed', (file) => this.scheduleRedraw(file.path)),
    );
  }

  async onClose(): Promise<void> {
    if (this.renderTimer !== undefined) {
      window.clearTimeout(this.renderTimer);
      this.renderTimer = undefined;
    }
    this.contentEl.empty();
  }

  /** Отложенная перерисовка с дебаунсом 300 мс, если изменился файл Ежедневника. */
  private scheduleRedraw(path: string): void {
    const root = this.plugin.settings.folderJournal;
    const prefix = root.endsWith('/') ? root : root + '/';
    if (!path.startsWith(prefix)) return;
    if (this.renderTimer !== undefined) {
      window.clearTimeout(this.renderTimer);
    }
    this.renderTimer = window.setTimeout(() => {
      this.renderTimer = undefined;
      void this.render();
    }, 300);
  }

  /** Статус дня по заметке Ежедневника: 'none' — заметки нет (поле пустое),
   *  'open' — есть незакрытые задачи, 'done' — все задачи выполнены
   *  (или задач в заметке нет вовсе). Статус читается из кэша метаданных
   *  Obsidian — без обращения к диску. */
  private dailyStatus(date: string): 'none' | 'open' | 'done' {
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    const path = `${this.plugin.settings.folderJournal}/${year}/${month}/${date}.md`;
    const file = this.app.metadataCache.getFirstLinkpathDest(path, '');
    if (!(file instanceof TFile)) return 'none';
    const cache = this.app.metadataCache.getFileCache(file);
    const items = cache?.listItems ?? [];
    for (const li of items) {
      if (li.task == null) continue;
      if (li.task !== 'x' && li.task !== 'X') return 'open';
    }
    return 'done';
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
    const monthPrefix = `${this.year}-${('0' + this.month + 1).slice(-2)}-`;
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
          const dm = text.match(/^дата(?: консультации)?:\s*"?(\d{4}-\d{2}-\d{2})/m);
          if (!dm || !dm[1].startsWith(monthPrefix)) continue;
          date = dm[1];
        }
        const tm = text.match(/^время(?: консультации)?:\s*"?(\d{1,2}:\d{2})/m);
        if (tm) time = ('0' + tm[1]).slice(-5);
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
      });
      cell.createDiv({ cls: 'pcrm-cal-daynum', text: String(d) });
      const st = this.dailyStatus(date);
      if (st === 'open') cell.createDiv({ cls: 'pcrm-day-badge pcrm-day-alert', text: '!' });
      if (st === 'done') cell.createDiv({ cls: 'pcrm-day-badge pcrm-day-done', text: '★' });
      for (const item of byDay.get(date) ?? []) {
        cell
          .createDiv({
            cls: 'pcrm-cal-item',
            text: (item.time ? item.time + ' ' : '') + item.client,
          })
          .addEventListener('click', (e) => {
            e.stopPropagation();
            this.selected = date;
            void this.render();
            const leaf = this.app.workspace.getLeaf('tab');
            if (leaf) void leaf.openFile(item.file);
          });
      }
      // клик по дню — выбор дня и заметка Ежедневника
      cell.addEventListener('click', () => {
        this.selected = date;
        void this.render();
        void this.plugin.openDailyNote(date);
      });
    }

    // добиваем последнюю строку пустыми ячейками
    const total = offset + first.daysInMonth();
    const tail = (7 - (total % 7)) % 7;
    for (let i = 0; i < tail; i++) {
      grid.createDiv({ cls: 'pcrm-cal-day pcrm-cal-empty' });
    }

    // --- инфоблок: консультации выбранного дня ---
    const info = root.createDiv({ cls: 'pcrm-cal-info' });
    const items = byDay.get(this.selected) ?? [];
    const title = info.createDiv({ cls: 'pcrm-cal-info-title' });
    title.setText(this.selected === today ? t('Сегодня') : this.selected);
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
  }
}

// ---------- Плагин ----------
