import {
  App,
  FuzzySuggestModal,
  Modal,
  Notice,
  Setting,
  TFile,
  TFolder,
  moment,
} from 'obsidian';
import { t } from '../i18n';
import type PcrmPlugin from '../main';
import type { BookHit, GoodreadsRow , SyncReport , ShelfBook } from '../library/types';
import { parseGoodreadsCsv } from '../library/import';
import type { PcrmSettings } from './views/settings';

/** Минимальный контракт плагина для формы консультации: форма не зависит
 *  от класса плагина — только от настроек и чтения предыдущей консультации. */
export interface ConsultationPluginApi {
  settings: PcrmSettings;
  readPreviousConsultation(client: TFile): Promise<{ request: string; result: string }>;
  /** Быстрое создание клиента из формы консультации. */
  createClientQuick(name: string, phone: string): Promise<TFile | null>;
}

export interface ClientFormData {
  имя: string;
  отчество: string;
  фамилия: string;
  'дата рождения': string;
  'место рождения': string;
  пол: string;
  'семейное положение': string;
  'контактный телефон': string;
  'в терапии': string;
}

export interface ConsultationFormData {
  дата: string;
  время: string;
  длительность: string;
  стоимость: string;
  тип: string;
  формат: string;
  запрос: string;
  'ожидаемый результат': string;
  /** Имя, когда клиент ещё не заведён. */
  имя: string;
}

/** Экранирует значение для однострочного поля YAML (многострочный текст — в одну строку). */

export function addTextField(form: HTMLElement, label: string, placeholder: string, type = 'text'): HTMLInputElement {
  const field = form.createDiv({ cls: 'pcrm-field' });
  field.createEl('label', { cls: 'pcrm-field-label', text: label });
  const input = field.createEl('input', { cls: 'pcrm-input' });
  input.type = type;
  if (placeholder) input.placeholder = placeholder;
  return input;
}

/** Многострочное поле — на всю ширину формы. */
export function addTextArea(form: HTMLElement, label: string, placeholder: string): HTMLTextAreaElement {
  const field = form.createDiv({ cls: 'pcrm-field pcrm-field-wide' });
  field.createEl('label', { cls: 'pcrm-field-label', text: label });
  const area = field.createEl('textarea', { cls: 'pcrm-input pcrm-textarea' });
  area.rows = 2;
  if (placeholder) area.placeholder = placeholder;
  return area;
}

/** Выпадающий список с пустым значением по умолчанию. */
export function addSelectField(form: HTMLElement, label: string, options: string[]): HTMLSelectElement {
  const field = form.createDiv({ cls: 'pcrm-field' });
  field.createEl('label', { cls: 'pcrm-field-label', text: label });
  const select = field.createEl('select', { cls: 'pcrm-input pcrm-select' });
  for (const opt of options) {
    const o = select.createEl('option', { text: opt || '—' });
    o.value = opt;
  }
  return select;
}

// ---------- Форма нового клиента ----------

export class ClientFormModal extends Modal {
  private nameEl: HTMLInputElement | null = null;
  private patronymicEl: HTMLInputElement | null = null;
  private surnameEl: HTMLInputElement | null = null;
  private birthEl: HTMLInputElement | null = null;
  private birthPlaceEl: HTMLInputElement | null = null;
  private genderEl: HTMLSelectElement | null = null;
  private familyEl: HTMLSelectElement | null = null;
  private phoneEl: HTMLInputElement | null = null;
  private therapyEl: HTMLInputElement | null = null;

  constructor(
    app: App,
    private onSubmit: (data: ClientFormData) => void | Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Новый клиент'));
    const form = this.contentEl.createDiv({ cls: 'pcrm-form' });
    this.nameEl = addTextField(form, t('Имя'), '');
    this.patronymicEl = addTextField(form, t('Отчество'), '');
    this.surnameEl = addTextField(form, t('Фамилия'), '');
    this.birthEl = addTextField(form, t('Дата рождения'), '', 'date');
    this.birthPlaceEl = addTextField(form, t('Место рождения'), '');
    this.genderEl = addSelectField(form, t('Пол'), ['', t('Мужской'), t('Женский')]);
    this.familyEl = addSelectField(form, t('Семейное положение'), [
      '',
      t('Не женат / не замужем'),
      t('Женат / замужем'),
      t('В отношениях'),
      t('Гражданский брак'),
      t('В разводе'),
      t('Вдовец / вдова'),
    ]);
    this.phoneEl = addTextField(form, t('Контактный телефон'), '', 'tel');
    const therapy = form.createDiv({ cls: 'pcrm-field pcrm-field-check' });
    therapy.createEl('label', { cls: 'pcrm-field-label', text: t('В терапии') });
    const check = therapy.createEl('input', { cls: 'pcrm-checkbox' });
    check.type = 'checkbox';
    check.checked = true;
    this.therapyEl = check;

    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('Создать')).setCta().onClick(() => void this.submit()))
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
    this.nameEl.focus();
  }

  private async submit(): Promise<void> {
    const data: ClientFormData = {
      имя: (this.nameEl?.value ?? '').trim(),
      отчество: (this.patronymicEl?.value ?? '').trim(),
      фамилия: (this.surnameEl?.value ?? '').trim(),
      'дата рождения': (this.birthEl?.value ?? '').trim(),
      'место рождения': (this.birthPlaceEl?.value ?? '').trim(),
      пол: this.genderEl?.value ?? '',
      'семейное положение': this.familyEl?.value ?? '',
      'контактный телефон': (this.phoneEl?.value ?? '').trim(),
      'в терапии': this.therapyEl?.checked ? 'да' : 'нет',
    };
    if (!data.имя && !data.фамилия) {
      new Notice(t('Укажите имя или фамилию'));
      return;
    }
    this.close();
    await this.onSubmit(data);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ---------- Форма новой консультации ----------

export class ConsultationFormModal extends Modal {
  private selected: TFile | null = null;
  private searchEl: HTMLInputElement | null = null;
  private suggestEl: HTMLDivElement | null = null;
  private listBtn: HTMLDivElement | null = null;
  private hintEl: HTMLDivElement | null = null;
  private dateEl: HTMLInputElement | null = null;
  private timeEl: HTMLInputElement | null = null;
  private durationEl: HTMLInputElement | null = null;
  private costEl: HTMLInputElement | null = null;
  private typeEl: HTMLSelectElement | null = null;
  private formatEl: HTMLSelectElement | null = null;
  private requestEl: HTMLTextAreaElement | null = null;
  private resultEl: HTMLTextAreaElement | null = null;
  private nameEl: HTMLInputElement | null = null;
  private noClientFieldsEl: HTMLDivElement | null = null;

  constructor(
    app: App,
    private plugin: ConsultationPluginApi,
    private clients: TFile[],
    private onSubmit: (client: TFile | null, data: ConsultationFormData) => void | Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Новая консультация'));
    const form = this.contentEl.createDiv({ cls: 'pcrm-form' });

    // --- клиент: поле поиска, подсказки по вводимым символам, кнопка списка справа ---
    const clientField = form.createDiv({ cls: 'pcrm-field' });
    clientField.createEl('label', { cls: 'pcrm-field-label', text: t('Клиент') });
    const clientRow = clientField.createDiv({ cls: 'pcrm-client-row' });
    const search = clientRow.createEl('input', { cls: 'pcrm-input' });
    search.type = 'text';
    search.placeholder = t('Начните вводить имя клиента');
    this.searchEl = search;
    this.listBtn = clientRow.createDiv({ cls: 'pcrm-icon-btn' });
    this.listBtn.setAttribute('aria-label', t('Список клиентов'));
    this.listBtn.createDiv({ cls: 'pcrm-icon pcrm-icon-list' });
    this.listBtn.addEventListener('click', () => {
      if (!this.listBtn) return;
      const wasOpen = this.listBtn.hasClass('is-active');
      this.listBtn.toggleClass('is-active', !wasOpen);
      this.renderSuggest(wasOpen ? null : this.clients);
    });
    search.addEventListener('input', () => {
      const q = (this.searchEl?.value ?? '').trim().toLowerCase();
      if (!q) {
        this.renderSuggest(null);
        return;
      }
      this.renderSuggest(this.clients.filter((c) => c.basename.toLowerCase().includes(q)));
    });
    this.suggestEl = clientField.createDiv({ cls: 'pcrm-suggest' });
    this.suggestEl.hide();
    this.hintEl = clientField.createDiv({ cls: 'pcrm-client-hint', text: t('Клиент не выбран') });

    // быстрый путь: создать клиента или записать без него
    const clientActions = clientField.createDiv({ cls: 'pcrm-client-actions' });
    clientActions
      .createEl('button', { cls: 'pcrm-link-btn', text: t('+ Создать нового') })
      .addEventListener('click', () => {
        new QuickClientModal(this.app, async (name, phone) => {
          const file = await this.plugin.createClientQuick(name, phone);
          if (!file) {
            new Notice(t('Клиент не создан'));
            return;
          }
          this.clients.push(file);
          this.selectClient(file);
        }).open();
      });

    // разделитель, чтобы «без клиента» не сливалась с быстрым созданием
    clientField.createDiv({ cls: 'pcrm-client-sep' });

    // запись без клиента: кнопка всегда видна, поле имени появляется по выбору
    const noClientBtn = clientField.createDiv({ cls: 'pcrm-noclient' });
    noClientBtn
      .createEl('button', { cls: 'pcrm-link-btn', text: t('Записать без клиента') })
      .addEventListener('click', () => this.showNoClient(true));
    const nameWrap = clientField.createDiv({ cls: 'pcrm-noclient-fields' });
    this.noClientFieldsEl = nameWrap;
    nameWrap.createEl('label', { cls: 'pcrm-field-label', text: t('Имя (клиент ещё не заведён)') });
    this.nameEl = nameWrap.createEl('input', { cls: 'pcrm-input' });
    this.nameEl.type = 'text';
    nameWrap
      .createEl('button', { cls: 'pcrm-link-btn', text: t('Указать клиента') })
      .addEventListener('click', () => this.showNoClient(false));
    nameWrap.hide();

    // --- дата и время — в одной строке ---
    const meta = form.createDiv({ cls: 'pcrm-meta-row-pair' });
    this.dateEl = addTextField(meta, t('Дата'), '', 'date');
    this.timeEl = addTextField(meta, t('Время'), '', 'time');
    const now = moment();
    this.dateEl.value = now.format('YYYY-MM-DD');
    this.timeEl.value = now.format('HH:mm');

    // --- тип оплаты и формат — в одной строке ---
    const payRow = form.createDiv({ cls: 'pcrm-meta-row-pair' });
    const typeOptions = [t('Платная'), t('Волонтёр'), t('Исследование')];
    this.typeEl = addSelectField(payRow, t('Тип оплаты'), typeOptions);
    if (this.typeEl) this.typeEl.value = typeOptions[0];
    this.formatEl = addSelectField(payRow, t('Формат'), [t('Очно'), t('Онлайн')]);
    if (this.formatEl) this.formatEl.value = t('Очно');

    // --- длительность и стоимость: дефолты из настроек ---
    const s = this.plugin.settings;
    this.durationEl = addTextField(form, t('Длительность'), '');
    this.durationEl.value = `${s.consultationDuration} ${t('мин')}`;
    this.costEl = addTextField(form, t('Стоимость'), '');
    this.costEl.value = String(s.consultationCost);
    let lastCost = s.consultationCost;
    if (this.typeEl) {
      this.typeEl.addEventListener('change', () => {
        if (!this.typeEl || !this.costEl) return;
        const paid = this.typeEl.selectedIndex === 0;
        if (paid) {
          this.costEl.disabled = false;
          this.costEl.removeClass('is-muted');
          this.costEl.value = String(lastCost);
        } else {
          if (this.costEl.value.trim()) lastCost = Number(this.costEl.value) || lastCost;
          this.costEl.value = '0';
          this.costEl.disabled = true;
          this.costEl.addClass('is-muted');
        }
      });
    }

    this.requestEl = addTextArea(form, t('Запрос'), '');
    this.resultEl = addTextArea(form, t('Ожидаемый результат'), '');

    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('Создать')).setCta().onClick(() => void this.submit()))
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
    search.focus();
  }

  private renderSuggest(items: TFile[] | null): void {
    const box = this.suggestEl;
    if (!box) return;
    box.empty();
    if (!items || !items.length) {
      if (items) {
        box.createDiv({ cls: 'pcrm-suggest-item pcrm-suggest-empty', text: t('Клиенты не найдены') });
        box.show();
      } else {
        box.hide();
      }
      return;
    }
    for (const file of items) {
      const item = box.createDiv({ cls: 'pcrm-suggest-item', text: file.basename });
      if (this.selected && this.selected.path === file.path) item.addClass('is-selected');
      item.addEventListener('click', () => this.selectClient(file));
    }
    box.show();
  }

  private selectClient(file: TFile): void {
    this.selected = file;
    if (this.searchEl) this.searchEl.value = file.basename;
    if (this.listBtn) this.listBtn.removeClass('is-active');
    this.renderSuggest(null);
    if (this.hintEl) this.hintEl.setText(`${t('Клиент')}: ${file.basename}`);
    void this.fillFromPrevious(file);
  }

  private async fillFromPrevious(file: TFile): Promise<void> {
    const prev = await this.plugin.readPreviousConsultation(file);
    if (this.requestEl && !this.requestEl.value) this.requestEl.value = prev.request;
    if (this.resultEl && !this.resultEl.value) this.resultEl.value = prev.result;
  }

  /** Переключение между поиском клиента и записью без клиента. */
  private showNoClient(no: boolean): void {
    if (no) this.selected = null;
    const row = this.contentEl.querySelector('.pcrm-client-row');
    if (row) (row as HTMLElement).toggle(!no);
    this.suggestEl?.toggle(!no);
    if (this.hintEl) {
      if (!no) {
        this.hintEl.setText(this.selected ? `${t('Клиент')}: ${this.selected.basename}` : t('Клиент не выбран'));
      }
      this.hintEl.toggle(!no);
    }
    this.noClientFieldsEl?.toggle(no);
    if (no) this.nameEl?.focus();
    else if (this.searchEl) this.searchEl.focus();
  }

  private async submit(): Promise<void> {
    const noClientName = (this.nameEl?.value ?? '').trim();
    if (!this.selected && !noClientName) {
      new Notice(t('Выберите клиента или укажите имя'));
      return;
    }
    const data: ConsultationFormData = {
      имя: this.selected ? '' : noClientName,
      дата: (this.dateEl?.value ?? '').trim(),
      время: (this.timeEl?.value ?? '').trim(),
      длительность: (this.durationEl?.value ?? '').trim(),
      стоимость: (this.costEl?.value ?? '').trim(),
      тип: this.typeEl ? (['платная', 'волонтёр', 'исследование'][this.typeEl.selectedIndex] ?? 'платная') : 'платная',
      формат: this.formatEl ? (this.formatEl.selectedIndex === 1 ? 'онлайн' : 'очно') : 'очно',
      запрос: (this.requestEl?.value ?? '').trim(),
      'ожидаемый результат': (this.resultEl?.value ?? '').trim(),
    };
    this.close();
    await this.onSubmit(this.selected, data);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class ClientPickerModal extends FuzzySuggestModal<TFile> {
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
      `${this.plugin.sub('clients')}`,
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

// ---------- Подтверждение ----------

/** Простое окно подтверждения: вопрос и кнопки «Создать» / «Отмена». */
export class ConfirmModal extends Modal {
  constructor(
    app: App,
    private title: string,
    private message: string,
    private onConfirm: () => void,
    private confirmText: string = t('Создать'),
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.title);
    this.contentEl.createDiv({ cls: 'pcrm-confirm-text', text: this.message });
    new Setting(this.contentEl)
      .addButton((b) =>
        b.setButtonText(this.confirmText).setCta().onClick(() => {
          this.close();
          this.onConfirm();
        }),
      )
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Просит пароль шифрования; confirm — с повтором при установке и смене. */
export class EncryptionPasswordModal extends Modal {
  private firstValue = '';
  private secondValue = '';
  private submitted = false;

  constructor(
    app: App,
    private onSubmit: (password: string | null) => void,
    private opts: { title?: string; confirm?: boolean } = {},
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.opts.title ?? t('Пароль шифрования'));
    new Setting(this.contentEl)
      .setName(t('Пароль'))
      .addText((text) => {
        text.inputEl.type = 'password';
        text.onChange((v) => {
          this.firstValue = v;
        });
      });
    if (this.opts.confirm) {
      new Setting(this.contentEl)
        .setName(t('Повторите пароль'))
        .addText((text) => {
          text.inputEl.type = 'password';
          text.onChange((v) => {
            this.secondValue = v;
          });
        });
    }
    new Setting(this.contentEl)
      .addButton((b) =>
        b.setButtonText(t('Подтвердить')).setCta().onClick(() => {
          if (!this.firstValue) {
            new Notice(t('Введите пароль'));
            return;
          }
          if (this.opts.confirm && this.firstValue !== this.secondValue) {
            new Notice(t('Пароли не совпадают'));
            return;
          }
          this.submitted = true;
          this.close();
          this.onSubmit(this.firstValue);
        }),
      )
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.submitted) this.onSubmit(null);
  }
}

// ---------- Быстрая форма клиента: имя и телефон ----------

export class QuickClientModal extends Modal {
  private nameEl: HTMLInputElement | null = null;
  private phoneEl: HTMLInputElement | null = null;

  constructor(
    app: App,
    private onSubmit: (name: string, phone: string) => void | Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Новый клиент'));
    const form = this.contentEl.createDiv({ cls: 'pcrm-form' });
    this.nameEl = addTextField(form, t('Имя'), '');
    this.phoneEl = addTextField(form, t('Контактный телефон'), '', 'tel');
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('Создать и записать')).setCta().onClick(() => void this.submit()))
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
    this.nameEl.focus();
  }

  private submit(): void {
    const name = (this.nameEl?.value ?? '').trim();
    if (!name) {
      new Notice(t('Укажите имя'));
      return;
    }
    const phone = (this.phoneEl?.value ?? '').trim();
    this.close();
    void this.onSubmit(name, phone);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ---------- Энциклопедия: указатель и форма новой записи ----------

import { buildIndex, EncyclopediaEntry } from '../journal/encyclopedia';

export class EncyclopediaModal extends Modal {
  private query = '';
  private letter: string | null = null;
  private searchEl: HTMLInputElement | null = null;
  private body: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private entries: EncyclopediaEntry[] = [];

  constructor(
    app: App,
    private entriesProvider: () => Promise<EncyclopediaEntry[]>,
    private onOpenEntry: (file: TFile) => void | Promise<void>,
    private onCreate: () => void,
  ) {
    super(app);
  }

  async onOpen(): Promise<void> {
    this.titleEl.setText(t('Энциклопедия'));
    this.modalEl.addClass('pcrm-enc-modal');
    this.entries = await this.entriesProvider();
    const header = this.contentEl.createDiv({ cls: 'pcrm-enc-header' });
    this.searchEl = header.createEl('input', {
      type: 'text',
      cls: 'pcrm-enc-search-input',
      placeholder: t('Поиск по записям…'),
    });
    this.searchEl.addEventListener('input', () => {
      this.query = this.searchEl ? this.searchEl.value : '';
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.render(), 150);
    });
    const createBtn = header.createDiv({ cls: 'pcrm-enc-create' });
    createBtn.setText(t('Создать запись'));
    createBtn.addEventListener('click', () => {
      this.close();
      this.onCreate();
    });
    this.body = this.contentEl.createDiv({ cls: 'pcrm-enc-body' });
    this.render();
  }

  private render(): void {
    if (!this.body) return;
    this.body.empty();
    const q = this.query.trim().toLowerCase();
    const visible = q ? this.entries.filter((e) => e.title.toLowerCase().includes(q)) : this.entries;
    if (q) {
      const counter = this.body.createDiv({ cls: 'pcrm-enc-counter' });
      counter.setText(t('Найдено: %1').replace('%1', String(visible.length)));
      if (visible.length === 0) {
        this.body.createDiv({ cls: 'pcrm-enc-empty', text: t('Ничего не найдено') });
        return;
      }
      const list = this.body.createDiv({ cls: 'pcrm-enc-list' });
      for (const e of visible.slice(0, 200)) this.addItem(list, e);
      return;
    }
    if (this.letter) {
      const back = this.body.createDiv({ cls: 'pcrm-enc-back' });
      back.setText(`\u2190 ${t('Назад')}`);
      back.addEventListener('click', () => {
        this.letter = null;
        this.render();
      });
    }
    const counter = this.body.createDiv({ cls: 'pcrm-enc-counter' });
    counter.setText(t('Записей: %1').replace('%1', String(this.entries.length)));
    if (this.entries.length === 0) {
      this.body.createDiv({ cls: 'pcrm-enc-empty', text: t('Ничего не найдено') });
      return;
    }
    const index = buildIndex(this.entries);
    if (this.letter) {
      const group = index.find((g) => g.letter === this.letter);
      if (!group || group.items.length === 0) {
        this.letter = null;
        this.render();
        return;
      }
      const list = this.body.createDiv({ cls: 'pcrm-enc-list' });
      for (const e of group.items) this.addItem(list, e);
      return;
    }
    const grid = this.body.createDiv({ cls: 'pcrm-enc-letters' });
    for (const group of index) {
      const cell = grid.createDiv({ cls: 'pcrm-enc-letter' });
      cell.createSpan({ cls: 'pcrm-enc-letter-char', text: group.letter });
      cell.createSpan({ cls: 'pcrm-enc-letter-count', text: String(group.items.length) });
      cell.addEventListener('click', () => {
        this.letter = group.letter;
        this.render();
      });
    }
  }

  private addItem(list: HTMLElement, e: EncyclopediaEntry): void {
    const item = list.createDiv({ cls: 'pcrm-enc-item' });
    item.setText(e.title);
    item.addEventListener('click', () => {
      this.close();
      void this.onOpenEntry(e.file);
    });
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.timer) clearTimeout(this.timer);
  }
}

export class NewEncyclopediaEntryModal extends Modal {
  private nameEl: HTMLInputElement | null = null;

  constructor(
    app: App,
    private onSubmit: (title: string) => void | Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Новая запись энциклопедии'));
    const form = this.contentEl.createDiv({ cls: 'pcrm-form' });
    this.nameEl = addTextField(form, t('Название'), '');
    new Setting(this.contentEl)
      .addButton((b) =>
        b.setButtonText(t('Создать запись')).setCta().onClick(() => void this.submit()),
      )
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
    this.nameEl.focus();
  }

  private submit(): void {
    const title = (this.nameEl?.value ?? '').trim();
    if (!title) {
      new Notice(t('Укажите название'));
      return;
    }
    this.close();
    void this.onSubmit(title);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class BookSearchModal extends Modal {
  private query = '';
  private results: BookHit[] = [];
  private added = new Set<string>();
  private body: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    app: App,
    private search: (query: string) => Promise<BookHit[]>,
    private addToPlan: (hit: BookHit) => Promise<TFile | null>,
  ) {
    super(app);
  }

  async onOpen(): Promise<void> {
    this.titleEl.setText(t('Поиск книги'));
    this.modalEl.addClass('pcrm-lib-modal');
    this.inputEl = this.contentEl.createEl('input', {
      type: 'text',
      cls: 'pcrm-lib-search-input',
      placeholder: t('Введите запрос для поиска'),
    });
    this.inputEl.addEventListener('input', () => {
      this.query = this.inputEl ? this.inputEl.value : '';
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.runSearch(), 150);
    });
    this.inputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (this.timer) clearTimeout(this.timer);
        void this.runSearch();
      }
    });
    this.body = this.contentEl.createDiv({ cls: 'pcrm-lib-body' });
    this.body.createDiv({ cls: 'pcrm-lib-hint', text: t('Введите запрос для поиска') });
  }

  private async runSearch(): Promise<void> {
    if (!this.body) return;
    const q = this.query.trim();
    this.body.empty();
    if (!q) return;
    this.body.createDiv({ cls: 'pcrm-lib-status', text: t('Идёт поиск…') });
    let results: BookHit[] = [];
    try {
      results = await this.search(q);
    } catch (e) {
      console.error('[pCRM] поиск книг не удался', e);
    }
    if (!this.body) return;
    this.body.empty();
    this.results = results;
    const counter = this.body.createDiv({ cls: 'pcrm-lib-counter' });
    counter.setText(t('Найдено: %1').replace('%1', String(results.length)));
    if (results.length === 0) {
      this.body.createDiv({ cls: 'pcrm-lib-empty', text: t('Ничего не найдено') });
      return;
    }
    const list = this.body.createDiv({ cls: 'pcrm-lib-list' });
    for (const hit of results.slice(0, 50)) this.addItem(list, hit);
  }

  private addItem(list: HTMLElement, hit: BookHit): void {
    const key = hit.source + '|' + hit.title + '|' + hit.author;
    const item = list.createDiv({ cls: 'pcrm-lib-item' });
    if (hit.coverUrl) {
      const img = item.createEl('img', { cls: 'pcrm-lib-cover' });
      img.src = hit.coverUrl;
      img.loading = 'lazy';
      img.addEventListener('error', () => img.detach());
    }
    const info = item.createDiv({ cls: 'pcrm-lib-info' });
    const title = info.createDiv({ cls: 'pcrm-lib-title', text: hit.title || t('Не указан') });
    const meta = info.createDiv({ cls: 'pcrm-lib-meta' });
    const author = hit.author || t('Не указан');
    const year = hit.year ? ' · ' + hit.year : '';
    meta.setText(t('Автор') + ': ' + author + year);
    const srcNames: Record<string, string> = {
      openlibrary: t('Open Library'),
      calibre: t('Calibre-Web (OPDS)'),
      google: t('Google Books'),
      litres: t('ЛитРес'),
    };
    const src = info.createDiv({ cls: 'pcrm-lib-source', text: srcNames[hit.source] || hit.source });
    src.addClass('pcrm-lib-source-' + hit.source);
    if (hit.detailUrl) {
      const link = info.createDiv({ cls: 'pcrm-lib-link', text: t('Открыть страницу книги') });
      link.addEventListener('click', () => window.open(hit.detailUrl, '_blank'));
    }
    const btn = info.createDiv({ cls: 'pcrm-lib-add', text: t('Добавить в план') });
    btn.addEventListener('click', () => {
      if (this.added.has(key)) return;
      this.added.add(key);
      btn.setText(t('В плане'));
      btn.addClass('pcrm-lib-add-done');
      void this.addToPlan(hit).then(() => {
        new Notice(t('Добавлено в план: %1').replace('%1', hit.title));
      });
    });
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.timer) clearTimeout(this.timer);
  }
}


/** Форма цитаты: текст, страница и напоминание в календаре. */
export class QuoteModal extends Modal {
  constructor(
    app: App,
    private onSubmit: (
      quote: string,
      page: number,
      withMeeting: boolean,
      date: string,
      time: string,
    ) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Добавить цитату'));
    const form = this.contentEl.createDiv({ cls: 'pcrm-quote-form' });
    let quote = '';
    new Setting(form)
      .setName(t('Текст цитаты'))
      .addTextArea((area) => {
        area.inputEl.rows = 4;
        area.inputEl.addClass('pcrm-quote-input');
        area.onChange((v) => {
          quote = v;
        });
      });
    let page = 0;
    new Setting(form)
      .setName(t('Страница'))
      .addText((text) => {
        text.inputEl.type = 'number';
        text.onChange((v) => {
          page = parseInt(v, 10) || 0;
        });
      });
    let date = moment().add(1, 'day').format('YYYY-MM-DD');
    let time = '10:00';
    let withMeeting = true;
    new Setting(form)
      .setName(t('Дата напоминания'))
      .addText((text) => {
        text.inputEl.type = 'date';
        text.setValue(date);
        text.onChange((v) => {
          date = v;
        });
      });
    new Setting(form)
      .setName(t('Время напоминания'))
      .addText((text) => {
        text.inputEl.type = 'time';
        text.setValue(time);
        text.onChange((v) => {
          time = v;
        });
      });
    new Setting(form)
      .setName(t('Напомнить в календаре'))
      .addToggle((tg) => {
        tg.setValue(withMeeting);
        tg.onChange((v) => {
          withMeeting = v;
        });
      });
    new Setting(form)
      .addButton((btn) =>
        btn.setButtonText(t('Сохранить')).setCta().onClick(() => {
          const q = quote.trim();
          if (!q) {
            new Notice(t('Цитата не может быть пустой'));
            return;
          }
          if (withMeeting && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            new Notice(t('Поля даты заполнены неверно'));
            return;
          }
          this.close();
          this.onSubmit(q, page, withMeeting, date, time);
        }),
      )
      .addButton((btn) => btn.setButtonText(t('Отмена')).onClick(() => this.close()));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Импорт выгрузки Goodreads: выбор CSV-файла или вставка текста, предпросмотр по полкам. */
export class BookImportModal extends Modal {
  private busy = false;

  constructor(
    app: App,
    private doImport: (rows: GoodreadsRow[]) => Promise<number>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Импорт из Goodreads'));
    this.modalEl.addClass('pcrm-import-modal');
    const wrap = this.contentEl.createDiv({ cls: 'pcrm-import' });

    const fileRow = wrap.createDiv({ cls: 'pcrm-import-file' });
    fileRow.createDiv({ cls: 'pcrm-import-label', text: t('Выберите CSV-файл выгрузки') });
    const input = fileRow.createEl('input', { cls: 'pcrm-import-file-input' });
    input.type = 'file';
    input.accept = '.csv,text/csv';

    const paste = wrap.createDiv({ cls: 'pcrm-import-paste' });
    paste.createDiv({ cls: 'pcrm-import-label', text: t('Или вставьте содержимое выгрузки') });
    const area = paste.createEl('textarea', { cls: 'pcrm-import-text' });
    area.rows = 6;

    const status = wrap.createDiv({ cls: 'pcrm-import-status' });
    const prev = wrap.createDiv({ cls: 'pcrm-import-preview' });
    const actions = wrap.createDiv({ cls: 'pcrm-import-actions' });
    const parseBtn = actions.createDiv({ cls: 'pcrm-import-btn', text: t('Разобрать') });
    const goBtn = actions.createDiv({ cls: 'pcrm-import-btn pcrm-import-go', text: t('Импортировать') });

    let pending: GoodreadsRow[] = [];

    const renderPreview = (rows: GoodreadsRow[]): void => {
      prev.empty();
      const titles: Record<string, string> = {
        'to-read': 'план',
        'currently-reading': 'читаю',
        read: 'прочитано',
      };
      let known = 0;
      for (const k of ['to-read', 'currently-reading', 'read']) {
        const n = rows.filter((r) => r.shelf === k).length;
        if (!n) continue;
        known += n;
        prev.createDiv({
          cls: 'pcrm-import-row',
          text: t('Полка: %1').replace('%1', titles[k]) + ' — ' + n,
        });
      }
      const unknown = rows.length - known;
      if (unknown > 0) {
        prev.createDiv({
          cls: 'pcrm-import-row pcrm-import-unknown',
          text: t('Пропущено строк: %1').replace('%1', String(unknown)),
        });
      }
      if (!rows.length) status.setText(t('Нет данных для импорта'));
      else status.setText(t('Найдено: %1').replace('%1', String(rows.length)));
    };

    parseBtn.addEventListener('click', () => {
      pending = parseGoodreadsCsv(area.value);
      renderPreview(pending);
    });

    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      if (!f) return;
      void f.text().then((txt) => {
        area.value = txt;
        pending = parseGoodreadsCsv(area.value);
        renderPreview(pending);
      });
    });

    goBtn.addEventListener('click', () => {
      if (this.busy) return;
      if (!pending.length) {
        new Notice(t('Нет данных для импорта'));
        return;
      }
      this.busy = true;
      goBtn.setText(t('Импорт…'));
      void this.doImport(pending)
        .then((n) => {
          new Notice(t('Импортировано книг: %1').replace('%1', String(n)));
          this.close();
        })
        .finally(() => {
          this.busy = false;
          goBtn.setText(t('Импортировать'));
        });
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Полка библиотеки: грид обложек с фильтрами по статусу, автору и тегам.
 *  Фильтры — кликабельные чипы; активный фильтр снимается повторным кликом. */
export class ShelfModal extends Modal {
  private status: string | null = null;
  private author: string | null = null;
  private tag: string | null = null;
  private body: HTMLElement | null = null;

  constructor(
    app: App,
    private books: ShelfBook[],
    private onOpenEntry: (path: string) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Полка'));
    this.modalEl.addClass('pcrm-lib-modal');
    this.body = this.contentEl.createDiv({ cls: 'pcrm-shelf-filters' });
    this.render();
  }

  private toggle(kind: 'status' | 'author' | 'tag', value: string): void {
    if (kind === 'status') this.status = this.status === value ? null : value;
    if (kind === 'author') this.author = this.author === value ? null : value;
    if (kind === 'tag') this.tag = this.tag === value ? null : value;
    this.render();
  }

  private render(): void {
    const content = this.contentEl;
    content.empty();
    const authors = [...new Set(this.books.map((b) => b.author).filter(Boolean))].sort();
    const tags = [...new Set(this.books.flatMap((b) => b.tags))].sort();
    const filters = content.createDiv({ cls: 'pcrm-shelf-filters' });

    const rowStatus = filters.createDiv({ cls: 'pcrm-chip-row' });
    for (const st of [t('план'), t('читаю'), t('прочитано')]) {
      const chip = rowStatus.createDiv({
        cls: 'pcrm-chip' + (this.status === st ? ' pcrm-chip-active' : ''),
        text: st,
      });
      chip.addEventListener('click', () => this.toggle('status', st));
    }

    const rowAuthors = filters.createDiv({ cls: 'pcrm-chip-row' });
    for (const au of authors) {
      const chip = rowAuthors.createDiv({
        cls: 'pcrm-chip' + (this.author === au ? ' pcrm-chip-active' : ''),
        text: au,
      });
      chip.addEventListener('click', () => this.toggle('author', au));
    }

    const rowTags = filters.createDiv({ cls: 'pcrm-chip-row' });
    for (const tg of tags) {
      const chip = rowTags.createDiv({
        cls: 'pcrm-chip' + (this.tag === tg ? ' pcrm-chip-active' : ''),
        text: tg,
      });
      chip.addEventListener('click', () => this.toggle('tag', tg));
    }

    const shown = this.books.filter(
      (b) =>
        (!this.status || b.status === this.status) &&
        (!this.author || b.author === this.author) &&
        (!this.tag || b.tags.includes(this.tag)),
    );

    content.createDiv({
      cls: 'pcrm-shelf-count',
      text: t('Показано: %1 из %2').replace('%1', String(shown.length)).replace('%2', String(this.books.length)),
    });

    if (shown.length === 0) {
      const empty = content.createDiv({ cls: 'pcrm-shelf-empty', text: t('Ничего не найдено') });
      empty.createDiv({
        cls: 'pcrm-shelf-reset',
        text: t('Сбросить фильтры'),
      }).addEventListener('click', () => {
        this.status = null;
        this.author = null;
        this.tag = null;
        this.render();
      });
      return;
    }

    const grid = content.createDiv({ cls: 'pcrm-shelf-grid' });
    for (const b of shown) {
      const cell = grid.createDiv({ cls: 'pcrm-shelf-cell' });
      cell.addEventListener('click', () => {
        this.close();
        this.onOpenEntry(b.path);
      });
      if (b.cover) {
        const img = cell.createEl('img');
        img.src = this.app.vault.getResourcePath(
          this.app.vault.getAbstractFileByPath(b.cover) as TFile,
        );
        img.loading = 'lazy';
        img.alt = b.title;
      } else {
        cell.createDiv({ cls: 'pcrm-shelf-nocover', text: b.title });
      }
      cell.createDiv({ cls: 'pcrm-shelf-title', text: b.title });
      if (b.author) cell.createDiv({ cls: 'pcrm-shelf-author', text: b.author });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Отчёт синхронизации с Calibre-Web: счётчики по каналам. */
export class SyncReportModal extends Modal {
  constructor(
    app: App,
    private report: SyncReport,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t('Синхронизация с Calibre-Web'));
    this.modalEl.addClass('pcrm-lib-modal');
    const list = this.contentEl.createDiv({ cls: 'pcrm-sync-report' });
    const rows: Array<[string, number]> = [
      [t('Синхронизировано книг: %1'), this.report.synced],
      [t('Серий и коллекций: %1'), this.report.series],
      [t('Тегов подтянуто: %1'), this.report.tags],
      [t('Отмечено прочитанным на сервере: %1'), this.report.marked],
    ];
    for (const [tpl, v] of rows) {
      list.createDiv({ cls: 'pcrm-sync-row', text: tpl.replace('%1', String(v)) });
    }
    if (this.report.failed > 0) {
      list.createDiv({
        cls: 'pcrm-sync-row pcrm-sync-failed',
        text: t('Не удалось: %1').replace('%1', String(this.report.failed)),
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
