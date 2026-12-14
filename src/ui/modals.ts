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
