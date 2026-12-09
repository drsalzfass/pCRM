import {
  App,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  SuggestModal,
  TFile,
  TFolder,
  moment,
  requestUrl,
} from 'obsidian';
import { t } from './i18n';

// ---------- Настройки ----------

interface PcrmSettings {
  folderPractice: string;
  folderEncyclopedia: string;
  folderJournal: string;
  templateClient: string;
  templateConsultation: string;
  homePage: string;
  homeOnStart: boolean;
  homeOnEmpty: boolean;
  davServer: string;
  davUser: string;
  davPassword: string;
  davFolder: string;
  syncIntervalMin: number;
  autoSync: boolean;
  syncTwoWay: boolean;
  syncDeletes: boolean;
}

const DEFAULT_SETTINGS: PcrmSettings = {
  folderPractice: 'Практика',
  folderEncyclopedia: 'Энциклопедия',
  folderJournal: 'Ежедневник',
  templateClient: '_ШАБЛОНЫ/Клиент.md',
  templateConsultation: '_ШАБЛОНЫ/Консультация.md',
  homePage: '',
  homeOnStart: true,
  homeOnEmpty: true,
  davServer: '',
  davUser: '',
  davPassword: '',
  davFolder: 'ObsidianVault',
  syncIntervalMin: 10,
  autoSync: true,
  syncTwoWay: true,
  syncDeletes: true,
};

type SyncStatus = 'idle' | 'ok' | 'error' | 'busy';

/** Журнал синхронизации: времена файлов на момент последнего обмена.
 *  Ключи — пути в нижнем регистре (сервер и хранилище могут различать регистр). */
interface PcrmJournal {
  local: Record<string, number>;
  remote: Record<string, number>;
}

const PLUGIN_VERSION = '1.3.28';
const INTERNAL_WINDOW_MS = 5000;
const SYNC_MIN = 1;
const SYNC_MAX = 60;

const GENDERS = ['Мужской', 'Женский', 'Другое'];
const MARITAL = ['Не указано', 'В браке', 'Не в браке', 'Разведён(а)', 'Вдовец(а)'];
const FORMATS = ['Очно', 'Онлайн'];

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getlastmodified/>' +
  '<d:getcontentlength/></d:prop></d:propfind>';

// ---------- Утилиты ----------

/** Убирает из имени файла недопустимые для хранилища символы. */
function normalizeName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Подстановка плейсхолдеров {{key}} в шаблон. */
function fill(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const key of Object.keys(vars)) {
    out = out.split('{{' + key + '}}').join(vars[key]);
  }
  return out;
}

/** Кодирует сегменты пути для URL WebDAV. */
function encodeDavPath(parts: string[]): string {
  return parts.filter((p) => p.length > 0).map((p) => encodeURIComponent(p)).join('/');
}

/** Basic-заголовок из логина и пароля, устойчивый к кириллице. */
function basicAuth(user: string, password: string): string {
  const raw = user + ':' + password;
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return 'Basic ' + btoa(bin);
}

// ---------- Базовый класс подсказок ----------

abstract class BaseSuggest<T> extends SuggestModal<T> {
  inputEl!: HTMLInputElement;

  onOpen(): void {
    super.onOpen();
    const input = this.modalEl.querySelector<HTMLInputElement>('input[type="text"]');
    if (input) this.inputEl = input;
  }
}

// ---------- Выбор папки ----------

class FolderPickerModal extends BaseSuggest<TFolder> {
  constructor(
    app: App,
    private onPick: (folder: TFolder) => void,
  ) {
    super(app);
    this.setPlaceholder(t('Папки'));
  }

  getSuggestions(query: string): TFolder[] {
    const root = this.app.vault.getRoot();
    const folders: TFolder[] = [];
    const walk = (f: TFolder) => {
      folders.push(f);
      for (const child of f.children) {
        if (child instanceof TFolder) walk(child);
      }
    };
    walk(root);
    const q = query.trim().toLowerCase();
    return q ? folders.filter((f) => f.path.toLowerCase().includes(q)) : folders;
  }

  renderSuggestion(folder: TFolder, el: HTMLElement): void {
    el.setText(folder.path || '/');
  }

  onChooseSuggestion(folder: TFolder): void {
    this.onPick(folder);
    this.close();
  }
}

// ---------- Выбор файла ----------

class FilePickerModal extends BaseSuggest<TFile> {
  constructor(
    app: App,
    placeholder: string,
    private filter: (file: TFile) => boolean,
    private onPick: (file: TFile) => void,
  ) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getSuggestions(query: string): TFile[] {
    const q = query.trim().toLowerCase();
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => this.filter(f))
      .filter((f) => (q ? f.path.toLowerCase().includes(q) : true))
      .sort((a, b) => (a.path < b.path ? -1 : 1))
      .slice(0, 100);
  }

  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.setText(file.path);
  }

  onChooseSuggestion(file: TFile): void {
    this.onPick(file);
    this.close();
  }
}

// ---------- Диалог нового клиента ----------

interface ClientDraft {
  name: string;
  phone: string;
  birth: string;
  birthplace: string;
  gender: string;
  marital: string;
  inTherapy: boolean;
}

const CLIENT_FALLBACK = [
  '---',
  'телефон: "{{phone}}"',
  'дата_рождения: "{{birth}}"',
  'место_рождения: "{{birthplace}}"',
  'пол: "{{gender}}"',
  'tags:',
  '  - клиент',
  'создан: "{{created}}"',
  'имя: "{{name}}"',
  'в_терапии: {{inTherapy}}',
  '---',
  '',
  '## Консультации',
  '',
  '## Заметки',
  '',
].join('\n');

class ClientModal extends Modal {
  private draft: ClientDraft = {
    name: '',
    phone: '',
    birth: '',
    birthplace: '',
    gender: GENDERS[0],
    marital: MARITAL[0],
    inTherapy: false,
  };
  private nameInput: HTMLInputElement | null = null;
  private suggestionsEl: HTMLElement | null = null;

  constructor(app: App, private plugin: PcrmPlugin) {
    super(app);
    this.modalEl.addClass('pcrm-modal');
  }

  onOpen(): void {
    this.contentEl.empty();
    this.contentEl.createEl('h2', { text: t('Новый клиент') });

    // --- Имя клиента с подсказками по существующим ---
    const nameSetting = new Setting(this.contentEl).setName(t('Имя клиента'));
    nameSetting.addText((tc) => {
      this.nameInput = tc.inputEl;
      tc.onChange((v) => {
        this.draft.name = v;
        this.showNameSuggestions();
      });
    });
    this.suggestionsEl = this.contentEl.createEl('div', {
      cls: 'pcrm-name-suggestions',
    });
    this.suggestionsEl.hide();

    new Setting(this.contentEl)
      .setName(t('Телефон'))
      .addText((tc) => tc.onChange((v) => { this.draft.phone = v; }));

    new Setting(this.contentEl)
      .setName(t('Дата рождения'))
      .addText((tc) => {
        tc.inputEl.type = 'date';
        tc.onChange((v) => { this.draft.birth = v; });
      });

    new Setting(this.contentEl)
      .setName(t('Место рождения'))
      .addText((tc) => tc.onChange((v) => { this.draft.birthplace = v; }));

    new Setting(this.contentEl)
      .setName(t('Пол'))
      .addDropdown((dd) => {
        for (const g of GENDERS) dd.addOption(g, t(g));
        dd.setValue(this.draft.gender).onChange((v) => { this.draft.gender = v; });
      });

    new Setting(this.contentEl)
      .setName(t('Семейное положение'))
      .addDropdown((dd) => {
        for (const m of MARITAL) dd.addOption(m, t(m));
        dd.setValue(this.draft.marital).onChange((v) => { this.draft.marital = v; });
      });

    new Setting(this.contentEl)
      .setName(t('В терапии'))
      .addToggle((tg) =>
        tg.setValue(this.draft.inTherapy).onChange((v) => { this.draft.inTherapy = v; }),
      );

    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('Создать')).setCta().onClick(() => void this.submit()))
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
  }

  /** Показывает под полем имени совпадающих клиентов по введённым символам. */
  private showNameSuggestions(): void {
    if (!this.suggestionsEl || !this.nameInput) return;
    const query = this.nameInput.value.trim().toLowerCase();
    this.suggestionsEl.empty();
    if (query.length < 1) {
      this.suggestionsEl.hide();
      return;
    }
    const clientsFolder = `${this.plugin.settings.folderPractice}/Клиенты`;
    const matches = this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.startsWith(clientsFolder + '/'))
      .filter((f) => f.basename.toLowerCase().includes(query))
      .slice(0, 7);

    if (matches.length === 0) {
      this.suggestionsEl.hide();
      return;
    }
    for (const file of matches) {
      this.suggestionsEl
        .createEl('div', { cls: 'pcrm-suggestion-item', text: file.basename })
        .addEventListener('click', () => {
          if (!this.nameInput) return;
          this.nameInput.value = file.basename;
          this.draft.name = file.basename;
          this.suggestionsEl?.empty();
          this.suggestionsEl?.hide();
        });
    }
    this.suggestionsEl.show();
  }

  private async submit(): Promise<void> {
    const name = normalizeName(this.draft.name);
    if (!name) {
      new Notice(t('Заполните имя клиента'));
      return;
    }
    const folder = `${this.plugin.settings.folderPractice}/Клиенты`;
    await this.plugin.ensureFolder(folder);

    let path = `${folder}/${name}.md`;
    let n = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = `${folder}/${name} (${n}).md`;
      n++;
    }

    const tpl = await this.plugin.readTemplate(this.plugin.settings.templateClient);
    if (!tpl) new Notice(t('Шаблон не найден — использован встроенный вид'));
    const layout = tpl ?? CLIENT_FALLBACK;

    const body = fill(layout, {
      name: this.draft.name,
      phone: this.draft.phone,
      birth: this.draft.birth,
      birthplace: this.draft.birthplace,
      gender: t(this.draft.gender),
      marital: t(this.draft.marital),
      inTherapy: this.draft.inTherapy ? 'true' : 'false',
      created: moment().format('YYYY-MM-DD'),
    });

    try {
      const file = await this.app.vault.create(path, body);
      this.plugin.markInternal();
      new Notice(t('Клиент создан: {0}', name));
      this.close();
      const leaf = this.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(file);
    } catch (e) {
      console.error('[pCRM] не удалось создать клиента:', e);
    }
  }
}

// ---------- Диалог новой консультации ----------

interface ConsultationDraft {
  clientName: string;
  clientFile: TFile | null;
  date: string;
  time: string;
  duration: number;
  format: string;
  cost: string;
  request: string;
}

const CONSULTATION_FALLBACK = [
  '---',
  'дата: "{{date}}"',
  'время: "{{time}}"',
  'длительность: {{duration}}',
  'формат: "{{format}}"',
  'стоимость: "{{cost}}"',
  'tags:',
  '  - консультация',
  'клиент: "{{client}}"',
  '---',
  '',
  'Клиент: [[{{client}}]]',
  '',
  '## Краткий запрос',
  '',
  '{{request}}',
  '',
  '## Что происходило',
  '',
  '## Итоги и договорённости',
  '',
  '## Домашнее задание',
  '',
  '## Рефлексия',
  '',
].join('\n');

class ConsultationModal extends Modal {
  private draft: ConsultationDraft = {
    clientName: '',
    clientFile: null,
    date: moment().format('YYYY-MM-DD'),
    time: moment().format('HH:mm'),
    duration: 50,
    format: FORMATS[0],
    cost: '',
    request: '',
  };
  private clientInput: HTMLInputElement | null = null;
  private clientSuggestionsEl: HTMLElement | null = null;
  private requestInput: HTMLTextAreaElement | null = null;

  constructor(app: App, private plugin: PcrmPlugin) {
    super(app);
    this.modalEl.addClass('pcrm-modal');
  }

  onOpen(): void {
    this.contentEl.empty();
    this.contentEl.createEl('h2', { text: t('Новая консультация') });

    // --- Клиент: ввод с клавиатуры с подсказками + выбор из списка ---
    const clientSetting = new Setting(this.contentEl).setName(t('Клиент'));
    clientSetting.addText((tc) => {
      this.clientInput = tc.inputEl;
      tc.setPlaceholder(t('Введите имя клиента'));
      tc.onChange((v) => {
        this.draft.clientName = v;
        this.draft.clientFile = null;
        this.showClientSuggestions();
      });
    });
    clientSetting.addButton((b) =>
      b.setButtonText(t('Выбрать клиента')).onClick(() => {
        const practice = `${this.plugin.settings.folderPractice}/Клиенты`;
        new FilePickerModal(
          this.app,
          t('Выбрать клиента'),
          (f) => f.path.startsWith(practice + '/'),
          (f) => {
            this.selectClient(f);
          },
        ).open();
      }),
    );
    this.clientSuggestionsEl = this.contentEl.createEl('div', {
      cls: 'pcrm-name-suggestions',
    });
    this.clientSuggestionsEl.hide();

    new Setting(this.contentEl)
      .setName(t('Дата'))
      .addText((tc) => {
        tc.inputEl.type = 'date';
        tc.setValue(this.draft.date).onChange((v) => { this.draft.date = v; });
      });

    new Setting(this.contentEl)
      .setName(t('Время начала'))
      .addText((tc) => {
        tc.inputEl.type = 'time';
        tc.setValue(this.draft.time).onChange((v) => { this.draft.time = v; });
      });

    new Setting(this.contentEl)
      .setName(t('Длительность (мин)'))
      .addText((tc) => {
        tc.inputEl.type = 'number';
        tc.inputEl.min = '5';
        tc.inputEl.max = '300';
        tc.setValue(String(this.draft.duration)).onChange((v) => {
          const n = parseInt(v, 10);
          this.draft.duration = Number.isFinite(n) && n >= 5 && n <= 300 ? n : 50;
        });
      });

    new Setting(this.contentEl)
      .setName(t('Формат'))
      .addDropdown((dd) => {
        for (const f of FORMATS) dd.addOption(f, t(f));
        dd.setValue(this.draft.format).onChange((v) => { this.draft.format = v; });
      });

    new Setting(this.contentEl)
      .setName(t('Стоимость'))
      .addText((tc) => {
        tc.inputEl.inputMode = 'decimal';
        tc.setPlaceholder(t('Например, 3500'));
        tc.setValue(this.draft.cost);
        tc.onChange((v) => { this.draft.cost = v.trim(); });
      });

    new Setting(this.contentEl)
      .setName(t('Краткий запрос'))
      .addTextArea((ta) => {
        ta.inputEl.rows = 4;
        this.requestInput = ta.inputEl;
        ta.setValue(this.draft.request);
        ta.onChange((v) => { this.draft.request = v; });
      });

    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('Создать')).setCta().onClick(() => void this.submit()))
      .addButton((b) => b.setButtonText(t('Отмена')).onClick(() => this.close()));
  }

  /** Фиксирует выбранного клиента и подтягивает запрос из прошлой консультации. */
  private selectClient(file: TFile): void {
    this.draft.clientFile = file;
    this.draft.clientName = file.basename;
    if (this.clientInput) this.clientInput.value = file.basename;
    this.hideClientSuggestions();
    void this.applyPreviousRequest(file);
  }

  /** Показывает под полем клиента совпадающих клиентов по введённым символам. */
  private showClientSuggestions(): void {
    if (!this.clientSuggestionsEl || !this.clientInput) return;
    const query = this.clientInput.value.trim().toLowerCase();
    this.clientSuggestionsEl.empty();
    if (query.length < 1) {
      this.clientSuggestionsEl.hide();
      return;
    }
    const clientsFolder = `${this.plugin.settings.folderPractice}/Клиенты`;
    const matches = this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.startsWith(clientsFolder + '/'))
      .filter((f) => f.basename.toLowerCase().includes(query))
      .slice(0, 7);

    if (matches.length === 0) {
      this.clientSuggestionsEl.hide();
      return;
    }
    for (const file of matches) {
      this.clientSuggestionsEl
        .createEl('div', { cls: 'pcrm-suggestion-item', text: file.basename })
        .addEventListener('click', () => {
          this.selectClient(file);
        });
    }
    this.clientSuggestionsEl.show();
  }

  private hideClientSuggestions(): void {
    this.clientSuggestionsEl?.empty();
    this.clientSuggestionsEl?.hide();
  }

  /**
   * Заполняет «Краткий запрос» текстом из последней предыдущей
   * консультации этого клиента. Записи ищутся по frontmatter-полю
   * «клиент» — имена файлов на это не влияют. Текст остаётся редактируемым.
   */
  private async applyPreviousRequest(clientFile: TFile): Promise<void> {
    const folder = `${this.plugin.settings.folderPractice}/Консультации`;
    // Сортировка по имени файла работает: имена начинаются
    // с даты и времени («ГГГГ-ММ-ДД ЧЧ-ММ …»)
    const candidates = this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.startsWith(folder + '/'))
      .sort((a, b) => (a.basename < b.basename ? 1 : -1));
    if (candidates.length === 0) return;

    for (const file of candidates) {
      let text = '';
      try {
        text = await this.app.vault.read(file);
      } catch (e) {
        console.warn('[pCRM] консультация не прочитана:', e);
        continue;
      }
      const match = text.match(/^клиент:\s*"?([^\n"]+?)"?\s*$/m);
      if (!match || match[1].trim() !== clientFile.basename) continue;

      const marker = '## Краткий запрос';
      const start = text.indexOf(marker);
      if (start === -1) return; // самая свежая запись этого клиента без раздела
      let section = text.slice(start + marker.length);
      const nextHeading = section.search(/\n##\s/);
      if (nextHeading !== -1) section = section.slice(0, nextHeading);
      section = section.replace(/^\s*\n/, '').replace(/\s+$/, '');
      if (!section) return;

      this.draft.request = section;
      if (this.requestInput) this.requestInput.value = section;
      new Notice(
        t('Краткий запрос перенесён из предыдущей консультации ({0})', file.basename),
      );
      return;
    }
  }

  /**
   * Возвращает карточку клиента: выбранный файл либо файл,
   * совпадающий с введённым именем по полному пути.
   */
  private resolveClient(): TFile | null {
    if (this.draft.clientFile) return this.draft.clientFile;
    const name = normalizeName(this.draft.clientName);
    if (!name) return null;
    const folder = `${this.plugin.settings.folderPractice}/Клиенты`;
    return (
      this.app.vault
        .getMarkdownFiles()
        .find((f) => f.path === `${folder}/${name}.md`) ?? null
    );
  }

  private async submit(): Promise<void> {
    const clientFile = this.resolveClient();
    if (!clientFile) {
      new Notice(t('Клиент не найден — сначала создайте его карточку'));
      return;
    }
    const folder = `${this.plugin.settings.folderPractice}/Консультации`;
    await this.plugin.ensureFolder(folder);

    const time = (this.draft.time || '00:00').replace(':', '-');
    let path = `${folder}/${this.draft.date} ${time}.md`;
    let n = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = `${folder}/${this.draft.date} ${time} (${n}).md`;
      n++;
    }

    const tpl = await this.plugin.readTemplate(this.plugin.settings.templateConsultation);
    if (!tpl) new Notice(t('Шаблон не найден — использован встроенный вид'));
    const layout = tpl ?? CONSULTATION_FALLBACK;

    const body = fill(layout, {
      client: clientFile.basename,
      date: this.draft.date,
      time: this.draft.time || '00:00',
      format: t(this.draft.format),
      duration: String(this.draft.duration),
      cost: this.draft.cost,
      request: this.draft.request,
    });

    try {
      const file = await this.app.vault.create(path, body);
      this.plugin.markInternal();
      new Notice(t('Консультация создана'));
      // Ссылка на запись — в раздел «Консультации» карточки клиента
      void this.plugin.addConsultationToClient(clientFile, file);
      // Ссылка на клиента — в тело записи (если шаблон её не содержит)
      void this.plugin.ensureClientLink(file, clientFile.basename);
      this.close();
      const leaf = this.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(file);
    } catch (e) {
      console.error('[pCRM] не удалось создать консультацию:', e);
    }
  }
}

// ---------- Вкладка настроек ----------

class PcrmSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: PcrmPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;

    new Setting(containerEl).setName(t('Настройки pCRM')).setHeading();

    // --- Папки ---
    new Setting(containerEl).setName(t('Папки')).setHeading();

    const folderRow = (
      titleKey: string,
      descKey: string,
      get: () => string,
      set: (v: string) => void,
    ) => {
      new Setting(containerEl)
        .setName(t(titleKey))
        .setDesc(t(descKey))
        .addText((tc) => {
          tc.setValue(get()).onChange((v) => {
            set(v);
            void this.plugin.saveAll();
          });
        })
        .addExtraButton((eb) =>
          eb
            .setIcon('folder')
            .setTooltip(t('Папки'))
            .onClick(() => {
              new FolderPickerModal(this.app, (folder) => {
                set(folder.path);
                void this.plugin.saveAll();
                this.display();
              }).open();
            }),
        );
    };

    folderRow('Практика', 'Клиентские файлы и записи консультаций',
      () => s.folderPractice, (v) => { s.folderPractice = v.trim() || 'Практика'; });
    folderRow('Энциклопедия', 'Справочные материалы по методам и подходам',
      () => s.folderEncyclopedia, (v) => { s.folderEncyclopedia = v.trim() || 'Энциклопедия'; });
    folderRow('Ежедневник', 'Заметки дня и расписание',
      () => s.folderJournal, (v) => { s.folderJournal = v.trim() || 'Ежедневник'; });

    // --- Шаблоны ---
    new Setting(containerEl).setName(t('Шаблоны')).setHeading();

    const templateRow = (
      titleKey: string,
      descKey: string,
      get: () => string,
      set: (v: string) => void,
    ) => {
      new Setting(containerEl)
        .setName(t(titleKey))
        .setDesc(t(descKey))
        .addText((tc) => {
          tc.setValue(get()).onChange((v) => {
            set(v);
            void this.plugin.saveAll();
          });
        })
        .addExtraButton((eb) =>
          eb
            .setIcon('file-text')
            .setTooltip(t(titleKey))
            .onClick(() => {
              new FilePickerModal(this.app, t(titleKey), () => true, (file) => {
                set(file.path);
                void this.plugin.saveAll();
                this.display();
              }).open();
            }),
        );
    };

    templateRow('Шаблон клиента', 'Файл шаблона для новых клиентов',
      () => s.templateClient, (v) => { s.templateClient = v; });
    templateRow('Шаблон консультации', 'Файл шаблона для новых консультаций',
      () => s.templateConsultation, (v) => { s.templateConsultation = v; });

    new Setting(containerEl)
      .setName(t('Создать файлы шаблонов'))
      .setDesc(t('Записать шаблоны в указанные файлы, существующие не изменяются'))
      .addButton((b) =>
        b.setButtonText(t('Создать шаблоны')).onClick(() => {
          void this.plugin.createTemplateFiles();
        }),
      );

    // --- Главная страница ---
    new Setting(containerEl).setName(t('Главная страница')).setHeading();

    new Setting(containerEl)
      .setName(t('Файл главной страницы'))
      .setDesc(t('Заметка, открываемая при запуске и при отсутствии вкладок'))
      .addText((tc) => {
        tc.setValue(s.homePage).onChange((v) => {
          s.homePage = v.trim();
          void this.plugin.saveAll();
        });
      })
      .addExtraButton((eb) =>
        eb
          .setIcon('home')
          .setTooltip(t('Выбрать файл'))
          .onClick(() => {
            new FilePickerModal(this.app, t('Файл главной страницы'), () => true, (file) => {
              s.homePage = file.path;
              void this.plugin.saveAll();
              this.display();
            }).open();
          }),
      );

    new Setting(containerEl)
      .setName(t('При запуске'))
      .setDesc(t('Открывать главную страницу при запуске Obsidian'))
      .addToggle((tg) =>
        tg.setValue(s.homeOnStart).onChange((v) => {
          s.homeOnStart = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Когда нет открытых вкладок'))
      .setDesc(t('Открывать главную страницу, когда закрыта последняя вкладка'))
      .addToggle((tg) =>
        tg.setValue(s.homeOnEmpty).onChange((v) => {
          s.homeOnEmpty = v;
          void this.plugin.saveAll();
        }),
      );

    // --- Синхронизация ---
    new Setting(containerEl).setName(t('Синхронизация')).setHeading();

    new Setting(containerEl)
      .setName(t('Двусторонняя синхронизация'))
      .setDesc(t('Скачивать изменения с сервера, а не только выгружать'))
      .addToggle((tg) =>
        tg.setValue(s.syncTwoWay).onChange((v) => {
          s.syncTwoWay = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Синхронизировать удаления'))
      .setDesc(t('Удалять файлы, удалённые на другом устройстве'))
      .addToggle((tg) =>
        tg.setValue(s.syncDeletes).onChange((v) => {
          s.syncDeletes = v;
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Сервер'))
      .setDesc(t('Адрес сервера, например https://cloud.example.com'))
      .addText((tc) =>
        tc
          .setPlaceholder('https://cloud.example.com')
          .setValue(s.davServer)
          .onChange((v) => {
            s.davServer = v.trim();
            void this.plugin.saveAll();
          }),
      );

    new Setting(containerEl)
      .setName(t('Имя пользователя'))
      .setDesc(t('Логин Nextcloud'))
      .addText((tc) =>
        tc.setValue(s.davUser).onChange((v) => {
          s.davUser = v.trim();
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Пароль приложения'))
      .setDesc(t('Пароль учётной записи или пароль приложения Nextcloud'))
      .addText((tc) => {
        tc.inputEl.type = 'password';
        tc.setValue(s.davPassword).onChange((v) => {
          s.davPassword = v;
          void this.plugin.saveAll();
        });
      });

    new Setting(containerEl)
      .setName(t('Папка на сервере'))
      .setDesc(t('Имя папки в хранилище Nextcloud'))
      .addText((tc) =>
        tc.setValue(s.davFolder).onChange((v) => {
          s.davFolder = v.trim() || 'ObsidianVault';
          void this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName(t('Тест соединения'))
      .setDesc(t('Проверить доступность сервера и авторизацию'))
      .addButton((b) =>
        b
          .setButtonText(t('Тест соединения'))
          .setCta()
          .onClick(() => {
            void this.plugin.testConnection().then((res) => {
              new Notice(t(res.key, ...(res.vars || [])));
              if (res.detail) console.warn('[pCRM] тест соединения:', res.detail);
              this.display();
            });
          }),
      );

    new Setting(containerEl)
      .setName(t('Синхронизировать сейчас'))
      .addButton((b) =>
        b.setButtonText(t('Синхронизировать сейчас')).onClick(() => {
          void this.plugin.syncNow(false).then(() => this.display());
        }),
      );

    new Setting(containerEl)
      .setName(t('Сброс журнала синхронизации'))
      .setDesc(t('Сравнить все файлы заново при следующей синхронизации'))
      .addButton((b) =>
        b.setButtonText(t('Сбросить')).onClick(() => {
          this.plugin.resetSyncState();
          new Notice(t('Синхронизация выполнена'));
        }),
      );

    const statusNames: Record<SyncStatus, string> = {
      idle: this.plugin.isSyncConfigured() ? t('Готово') : t('Не настроено'),
      ok: t('Готово'),
      error: t('Ошибка'),
      busy: t('Синхронизация…'),
    };
    containerEl
      .createEl('p', { cls: 'pcrm-sync-status' })
      .setText(t('Статус: {0}', statusNames[this.plugin.getSyncStatus()]));

    new Setting(containerEl)
      .setName(t('Интервал проверки, мин'))
      .setDesc(t('Как часто проверять изменения (1–60)'))
      .addSlider((sl) =>
        sl
          .setLimits(SYNC_MIN, SYNC_MAX, 1)
          .setValue(s.syncIntervalMin)
          .setDynamicTooltip()
          .onChange((v) => {
            s.syncIntervalMin = v;
            void this.plugin.saveAll();
          }),
      );

    new Setting(containerEl)
      .setName(t('Автосинхронизация'))
      .setDesc(t('Синхронизировать автоматически по интервалу и при изменениях'))
      .addToggle((tg) =>
        tg.setValue(s.autoSync).onChange((v) => {
          s.autoSync = v;
          void this.plugin.saveAll();
        }),
      );

    // --- О проекте ---
    new Setting(containerEl).setName(t('О проекте')).setHeading();
    containerEl.createEl('p', { text: t('pCRM — CRM для психолога внутри Obsidian') });
    containerEl.createEl('p', {
      text: t('Текущая версия: {0}', this.plugin.manifest.version),
    });
  }
}

// ---------- Плагин ----------

/** Запись о файле на сервере из ответа PROPFIND.
 *  raw — путь в исходной кодировке сервера: GET и DELETE идут по нему,
 *  не пересобирая URL (иначе несовпадение кодировки даёт ложные 404). */
interface RemoteEntry {
  path: string;
  raw: string;
  mtime: number;
  isDir: boolean;
}

export default class PcrmPlugin extends Plugin {
  settings: PcrmSettings = Object.assign({}, DEFAULT_SETTINGS);

  private syncTimerId: number | null = null;
  private internalUntil = 0;
  private journal: PcrmJournal = { local: {}, remote: {} };
  private syncing = false;
  private syncStartedAt = 0;
  private static readonly SYNC_LOCK_MS = 15 * 60 * 1000; // слот не может висеть вечно
  private syncStatus: SyncStatus = 'idle';
  private ensuredDirs = new Set<string>();
  private homeOpening = false;

  async onload(): Promise<void> {
    await this.loadSettingsSafe();

    // Маркер версии: по этой строке в консоли видно, какая сборка реально запущена.
    console.log(`[pCRM] pCRM ${PLUGIN_VERSION} загружен`);

    // 1. Интерфейс регистрируем первым: что бы ни случилось дальше,
    //    лента, команды и вкладка настроек уже на месте.
    this.addRibbonIcon('user-plus', t('Новый клиент'), () => {
      new ClientModal(this.app, this).open();
    });
    this.addRibbonIcon('calendar-plus', t('Новая консультация'), () => {
      new ConsultationModal(this.app, this).open();
    });
    this.addRibbonIcon('refresh-cw', t('Синхронизировать сейчас'), () => {
      void this.syncNow(false);
    });

    this.addCommand({
      id: 'new-client',
      name: t('Новый клиент'),
      callback: () => new ClientModal(this.app, this).open(),
    });
    this.addCommand({
      id: 'new-consultation',
      name: t('Новая консультация'),
      callback: () => new ConsultationModal(this.app, this).open(),
    });
    this.addCommand({
      id: 'create-templates',
      name: t('Создать файлы шаблонов'),
      callback: () => void this.createTemplateFiles(),
    });
    this.addCommand({
      id: 'sync-now',
      name: t('Синхронизировать сейчас'),
      callback: () => void this.syncNow(false),
    });
    this.addCommand({
      id: 'open-home',
      name: t('Открыть главную страницу'),
      callback: () => void this.openHomePage(),
    });

    this.addSettingTab(new PcrmSettingTab(this.app, this));

    this.watchVaultChanges();
    this.watchEmptyWorkspace();
    this.restartTimer();

    // 2. Структура папок — асинхронно и с подстраховкой: сбой здесь
    //    больше не может оборвать загрузку плагина.
    if (typeof this.ensureStructure === 'function') {
      void this.ensureStructure().catch((e) => {
        console.error('[pCRM] ошибка создания структуры папок:', e);
        new Notice(t('Не удалось создать структуру папок'));
      });
    } else {
      console.error('[pCRM] ensureStructure недоступен — проверьте сборку main.js');
    }

    // 3. Главная страница при запуске — после полной готовности рабочей области.
    this.app.workspace.onLayoutReady(() => {
      if (this.settings.homeOnStart) void this.openHomePage();
    });
  }

  onunload(): void {
    if (this.syncTimerId !== null) {
      window.clearInterval(this.syncTimerId);
      this.syncTimerId = null;
    }
  }

  // --- Шаблоны ---

  /**
   * Записывает файлы шаблонов в хранилище (по умолчанию — папка _ШАБЛОНЫ),
   * если их ещё нет. Существующие файлы не перезаписываются.
   */
  async createTemplateFiles(): Promise<void> {
    const files: Array<{ path: string; body: string }> = [
      { path: this.settings.templateClient, body: CLIENT_FALLBACK },
      { path: this.settings.templateConsultation, body: CONSULTATION_FALLBACK },
    ];
    let created = 0;
    for (const { path, body } of files) {
      if (!path) continue;
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) continue;
      const slash = path.lastIndexOf('/');
      if (slash !== -1) await this.ensureFolder(path.slice(0, slash));
      try {
        await this.app.vault.create(path, body);
        created++;
      } catch (e) {
        console.error(`[pCRM] не удалось создать шаблон ${path}:`, e);
      }
    }
    new Notice(
      created > 0
        ? t('Создано шаблонов: {0}', created)
        : t('Файлы шаблонов уже существуют'),
    );
  }

  // --- Ссылки между записями ---

  /**
   * Вписывает вики-ссылку на созданную консультацию в раздел
   * «Консультации» карточки клиента. Если раздела нет — добавляет
   * заголовок в конец файла. Существующие записи не трогаются.
   */
  async addConsultationToClient(clientFile: TFile, consultFile: TFile): Promise<void> {
    const marker = '## Консультации';
    const line = `- [[${consultFile.basename}]]`;
    try {
      await this.app.vault.process(clientFile, (text: string) => {
        const idx = text.indexOf(marker);
        if (idx === -1) {
          // Раздела нет: добавляем заголовок и первую запись в конец файла
          const trimmed = text.replace(/\s+$/, '');
          const sep = trimmed.length > 0 ? '\n\n' : '';
          return trimmed + sep + marker + '\n\n' + line + '\n';
        }
        const after = text.slice(idx + marker.length);
        const nextHeading = after.search(/\n#{1,6}\s/);
        if (nextHeading === -1) {
          // Раздел последний: запись в самый конец файла
          const trimmed = text.replace(/\s+$/, '');
          return trimmed + '\n\n' + line + '\n';
        }
        // Вставляем перед следующим заголовком
        const abs = idx + marker.length + nextHeading;
        return text.slice(0, abs) + '\n\n' + line + text.slice(abs);
      });
    } catch (e) {
      console.error(
        `[pCRM] не удалось дописать консультацию в карточку ${clientFile.basename}:`,
        e,
      );
    }
  }

  /**
   * Убеждается, что в теле записи консультации есть ссылка на клиента
   * с подписью «Клиент». Вставляется сразу после frontmatter,
   * если клиент ещё не упомянут в теле ссылкой.
   */
  async ensureClientLink(consultFile: TFile, clientName: string): Promise<void> {
    const line = `Клиент: [[${clientName}]]`;
    try {
      await this.app.vault.process(consultFile, (text: string) => {
        if (text.includes(`[[${clientName}]]`)) return text; // уже есть
        if (text.startsWith('---\n')) {
          const end = text.indexOf('\n---', 4);
          if (end !== -1) {
            const after = end + 4; // после закрывающих «---»
            return text.slice(0, after) + '\n\n' + line + text.slice(after);
          }
        }
        // Frontmatter нет: ссылка в самое начало файла
        return line + '\n\n' + text;
      });
    } catch (e) {
      console.error(`[pCRM] не удалось вставить ссылку на клиента в ${consultFile.basename}:`, e);
    }
  }

  // --- Главная страница ---

  /** Открывает файл главной страницы в активной вкладке. */
  async openHomePage(): Promise<void> {
    const path = this.settings.homePage.trim();
    if (!path) return;
    if (this.homeOpening) return;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      console.warn(`[pCRM] файл главной страницы не найден: ${path}`);
      return;
    }
    this.homeOpening = true;
    try {
      const leaf = this.app.workspace.getLeaf(false);
      if (leaf) await leaf.openFile(file);
    } catch (e) {
      console.error('[pCRM] не удалось открыть главную страницу:', e);
    } finally {
      window.setTimeout(() => { this.homeOpening = false; }, 300);
    }
  }

  /** Следит за опустением рабочего пространства: последняя закрытая вкладка. */
  private watchEmptyWorkspace(): void {
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => {
        window.setTimeout(() => this.openHomeIfEmpty(), 150);
      }),
    );
  }

  /** Открывает главную страницу, если активна пустая вкладка и заметок не открыто. */
  private openHomeIfEmpty(): void {
    if (!this.settings.homeOnEmpty) return;
    const ws = this.app.workspace;
    // Простая и надёжная проверка: активная вкладка — пустая, а markdown-вкладок нет.
    const activeLeaf = (ws as unknown as { activeLeaf?: { view?: { getViewType?: () => string } } }).activeLeaf;
    if (!activeLeaf?.view?.getViewType) return;
    if (activeLeaf.view.getViewType() !== 'empty') return;
    if (ws.getLeavesOfType('markdown').length > 0) return;
    void this.openHomePage();
  }

  // --- Загрузка и сохранение настроек ---

  private async loadSettingsSafe(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS);
    this.journal = { local: {}, remote: {} };
    try {
      const data = (await this.loadData()) as
        | (Partial<PcrmSettings> & { syncJournal?: PcrmJournal })
        | null;
      if (data && typeof data === 'object') {
        const { syncJournal, ...rest } = data;
        Object.assign(this.settings, rest);
        if (syncJournal && syncJournal.local && syncJournal.remote) {
          this.journal = syncJournal;
        }
      }
    } catch (e) {
      console.warn('[pCRM] не удалось прочитать data.json — применены настройки по умолчанию:', e);
    }
  }

  /** Сохранение настроек с перезапуском таймера. Публично для вкладки настроек. */
  async saveAll(): Promise<void> {
    try {
      await this.saveData({ ...this.settings, syncJournal: this.journal });
    } catch (e) {
      console.error('[pCRM] не удалось сохранить настройки:', e);
    }
    this.restartTimer();
  }

  /** Сохраняет журнал синхронизации (без перезапуска таймера). */
  private async persistJournal(): Promise<void> {
    try {
      await this.saveData({ ...this.settings, syncJournal: this.journal });
    } catch (e) {
      console.error('[pCRM] не удалось сохранить журнал синхронизации:', e);
    }
  }

  // --- Таймеры и события хранилища ---

  /** Перезапускает интервал автосинхронизации. Публично для вкладки настроек. */
  restartTimer(): void {
    if (this.syncTimerId !== null) {
      window.clearInterval(this.syncTimerId);
      this.syncTimerId = null;
    }
    if (!this.settings.autoSync) return;
    const min = Math.min(SYNC_MAX, Math.max(SYNC_MIN, this.settings.syncIntervalMin || 10));
    this.syncTimerId = this.registerInterval(
      window.setInterval(() => void this.syncNow(true), min * 60 * 1000),
    );
  }

  private watchVaultChanges(): void {
    let pending = 0;
    const schedule = () => {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => this.scheduleFolderCheck(), 1500);
    };
    this.registerEvent(this.app.vault.on('create', () => schedule()));
    this.registerEvent(this.app.vault.on('modify', () => schedule()));
    this.registerEvent(this.app.vault.on('delete', () => schedule()));
    this.registerEvent(this.app.vault.on('rename', () => schedule()));
  }

  /** Отложенная проверка хранилища с защитой от эха. Публично для обработчиков. */
  scheduleFolderCheck(): void {
    if (this.guardInternal()) return;
    if (!this.isSyncConfigured()) return;
    void this.syncNow(true);
  }

  // --- Защита от эха собственных изменений ---

  /** true, пока окно «внутренних» изменений активно — внешний вызов считается эхом. */
  guardInternal(): boolean {
    return Date.now() < this.internalUntil;
  }

  /** Отмечает, что изменения созданы самим плагином, и назначает синк после окна эха. */
  markInternal(): void {
    this.internalUntil = Date.now() + INTERNAL_WINDOW_MS;
    window.setTimeout(() => this.scheduleFolderCheck(), INTERNAL_WINDOW_MS + 200);
  }

  /** Сбрасывает журнал синхронизации — следующая синхронизация сравнит всё заново. */
  resetSyncState(): void {
    this.journal = { local: {}, remote: {} };
    this.ensuredDirs.clear();
    this.syncStatus = 'idle';
    void this.persistJournal();
  }

  // --- Работа с хранилищем ---

  /** Читает файл шаблона, возвращает null, если шаблона нет. */
  async readTemplate(path: string): Promise<string | null> {
    try {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) return await this.app.vault.read(file);
    } catch (e) {
      console.warn('[pCRM] шаблон не прочитан:', e);
    }
    return null;
  }

  /** Создаёт папку хранилища рекурсивно; существующая и «уже созданная» — не ошибки. */
  async ensureFolder(path: string): Promise<void> {
    const clean = path.replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    const segments = clean.split('/');
    let current = '';
    for (const seg of segments) {
      current = current ? current + '/' + seg : seg;
      const f = this.app.vault.getAbstractFileByPath(current);
      if (f instanceof TFolder) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (e) {
        const msg = String((e as Error)?.message || e);
        // Папка уже есть (в т.ч. пока индекс не обновился) — это норма.
        if (/already exists/i.test(msg)) continue;
        if (this.app.vault.getAbstractFileByPath(current) instanceof TFolder) continue;
        throw e;
      }
    }
  }

  /** Создаёт рабочую структуру папок. Публично вызывается из onload. */
  async ensureStructure(): Promise<void> {
    const s = this.settings;
    const folders = [
      s.folderPractice,
      `${s.folderPractice}/Клиенты`,
      `${s.folderPractice}/Консультации`,
      s.folderEncyclopedia,
      s.folderJournal,
    ];
    for (const folder of folders) await this.ensureFolder(folder);
  }

  // --- WebDAV / Nextcloud ---

  /** Имя корневой папки синхронизации на сервере. */
  private davRoot(): string {
    return this.settings.davFolder || 'ObsidianVault';
  }

  /** Базовый адрес сервера: без хвоста /remote.php/webdav и лишних слэшей. */
  private davBase(): string {
    let base = (this.settings.davServer || '').trim();
    if (!base) return '';
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    return base
      .replace(/\/+$/, '')
      .replace(/\/remote\.php\/webdav$/i, '');
  }

  private davUrl(path: string[]): string {
    return `${this.davBase()}/remote.php/webdav/${encodeDavPath(path)}`;
  }

  /** URL из готового закодированного пути (href сервера, без пересборки). */
  private davRawUrl(raw: string): string {
    return `${this.davBase()}/remote.php/webdav/${raw.replace(/^\/+/, '')}`;
  }

  isSyncConfigured(): boolean {
    return Boolean(
      this.settings.davServer.trim() && this.settings.davUser.trim() && this.settings.davPassword,
    );
  }

  getSyncStatus(): SyncStatus {
    return this.syncStatus;
  }

  /** HTTP-запрос к WebDAV с Basic-авторизацией (нативный, без CORS). */
  async davRequest(
    method: string,
    path: string[],
    body?: string | ArrayBuffer,
    extra?: Record<string, string>,
  ): Promise<{ status: number; text: string; arrayBuffer?: ArrayBuffer }> {
    const headers: Record<string, string> = {
      Authorization: basicAuth(this.settings.davUser, this.settings.davPassword),
    };
    if (typeof body === 'string') headers['Content-Type'] = 'application/xml';
    if (body instanceof ArrayBuffer) headers['Content-Type'] = 'application/octet-stream';
    Object.assign(headers, extra || {});
    try {
      const res = await requestUrl({
        url: this.davUrl(path),
        method,
        headers,
        body: body === undefined ? undefined : body,
        throw: false,
      });
      return { status: res.status, text: res.text, arrayBuffer: res.arrayBuffer };
    } catch (e) {
      console.error('[pCRM] ошибка сети WebDAV:', e);
      return { status: 0, text: String(e) };
    }
  }

  /** HTTP-запрос по готовому пути с Basic-авторизацией. */
  private async davRequestRaw(
    method: string,
    rawPath: string,
    body?: string | ArrayBuffer,
    extra?: Record<string, string>,
  ): Promise<{ status: number; text: string; arrayBuffer?: ArrayBuffer }> {
    const headers: Record<string, string> = {
      Authorization: basicAuth(this.settings.davUser, this.settings.davPassword),
    };
    if (typeof body === 'string') headers['Content-Type'] = 'application/xml';
    if (body instanceof ArrayBuffer) headers['Content-Type'] = 'application/octet-stream';
    Object.assign(headers, extra || {});
    try {
      const res = await requestUrl({
        url: this.davRawUrl(rawPath),
        method,
        headers,
        body: body === undefined ? undefined : body,
        throw: false,
      });
      return { status: res.status, text: res.text, arrayBuffer: res.arrayBuffer };
    } catch (e) {
      console.error('[pCRM] ошибка сети WebDAV:', e);
      return { status: 0, text: String(e) };
    }
  }

  /** Обёртка davRequest, возвращающая только текст ответа. */
  async davText(
    method: string,
    path: string[],
    body?: string | ArrayBuffer,
    extra?: Record<string, string>,
  ): Promise<string> {
    return (await this.davRequest(method, path, body, extra)).text;
  }

  /**
   * Список содержимого папки на сервере (PROPFIND, глубина 1).
   * Пути — относительно корневой папки синхронизации; raw —
   * тот же путь в исходной кодировке сервера (для GET/DELETE).
   */
  private async davList(
    dirSegments: string[],
  ): Promise<{ entries: RemoteEntry[]; ok: boolean }> {
    const res = await this.davRequest(
      'PROPFIND',
      [this.davRoot(), ...dirSegments],
      PROPFIND_BODY,
      { Depth: '1' },
    );
    if (res.status !== 207 && res.status !== 200) {
      return { entries: [], ok: false };
    }
    const entries: RemoteEntry[] = [];
    try {
      const doc = new DOMParser().parseFromString(res.text, 'application/xml');
      const responses = doc.getElementsByTagNameNS('DAV:', 'response');
      for (let i = 0; i < responses.length; i++) {
        const item = responses[i];
        const hrefEl = item.getElementsByTagNameNS('DAV:', 'href')[0];
        if (!hrefEl) continue;
        let href = hrefEl.textContent || '';
        try {
          href = decodeURIComponent(href);
        } catch (e) {
          // оставляем как есть, если ссылка некорректно закодирована
        }
        const marker = '/remote.php/webdav/';
        const idx = href.indexOf(marker);
        if (idx === -1) continue;
        // Исходный путь в кодировке сервера — для GET/DELETE без пересборки
        const rawRel = href
          .slice(idx + marker.length)
          .replace(/^\/+/, '')
          .replace(/\/+$/, '');
        if (!rawRel) continue;
        let rel = rawRel;
        try {
          rel = decodeURIComponent(rawRel);
        } catch (e) {
          // оставляем как есть, если ссылка некорректно закодирована
        }
        const rtList = item.getElementsByTagNameNS('DAV:', 'resourcetype');
        const isDir =
          rtList.length > 0 &&
          rtList[0].getElementsByTagNameNS('DAV:', 'collection').length > 0;
        let mtime = 0;
        const lm = item.getElementsByTagNameNS('DAV:', 'getlastmodified')[0];
        if (lm) {
          const parsed = Date.parse((lm.textContent || '').trim());
          if (!Number.isNaN(parsed)) mtime = parsed;
        }
        entries.push({ path: rel, raw: rawRel, mtime, isDir });
      }
    } catch (e) {
      console.error('[pCRM] не удалось разобрать ответ PROPFIND:', e);
      return { entries: [], ok: false };
    }
    return { entries, ok: true };
  }

  /** Путь в локальном хранилище: корневые папки заменяются на локальные имена
   *  («ЭНЦИКЛОПЕДИЯ/файл» → «Энциклопедия/файл»), чтобы не плодить дубли. */
  private toLocalPath(remotePath: string): string {
    const roots = [
      this.settings.folderPractice,
      this.settings.folderEncyclopedia,
      this.settings.folderJournal,
    ].map((r) => r.replace(/\/+$/g, ''));
    const low = remotePath.toLowerCase();
    for (const root of roots) {
      if (low.startsWith(root.toLowerCase() + '/')) {
        return root + remotePath.slice(root.length);
      }
    }
    return remotePath;
  }

  /** Скачивает файл с сервера и записывает его под локальным путём. */
  private async downloadFile(
    remotePath: string,
    opts?: { raw?: string; localPath?: string },
  ): Promise<boolean> {
    const res = opts?.raw
      ? await this.davRequestRaw('GET', opts.raw)
      : await this.davRequest('GET', [this.davRoot(), ...remotePath.split('/')]);
    if (res.status !== 200 || !res.arrayBuffer) {
      console.error(
        `[pCRM] не удалось скачать ${remotePath}: HTTP ${res.status}` +
          (opts?.raw ? `, URL: "${this.davRawUrl(opts.raw)}"` : ''),
      );
      return false;
    }
    const localPath = opts?.localPath ?? remotePath;
    const slash = localPath.lastIndexOf('/');
    const dir = slash === -1 ? '' : localPath.slice(0, slash);
    try {
      if (dir) await this.ensureFolder(dir);
      if (this.app.vault.getAbstractFileByPath(localPath) instanceof TFile) {
        await this.app.vault.adapter.writeBinary(localPath, res.arrayBuffer);
      } else {
        await this.app.vault.createBinary(localPath, res.arrayBuffer);
      }
      return true;
    } catch (e) {
      console.error(`[pCRM] не удалось записать ${localPath}:`, e);
      return false;
    }
  }

  /** Скачивает содержимое файла с сервера, не записывая его в хранилище. */
  private async readRemoteBinary(
    remotePath: string,
    raw?: string,
  ): Promise<ArrayBuffer | null> {
    const res = raw
      ? await this.davRequestRaw('GET', raw)
      : await this.davRequest('GET', [this.davRoot(), ...remotePath.split('/')]);
    if (res.status !== 200 || !res.arrayBuffer) return null;
    return res.arrayBuffer;
  }

  /** Сохраняет проигравшую в конфликте версию в папку «Конфликты». */
  private async saveConflictCopy(path: string, data: ArrayBuffer, side: string): Promise<void> {
    try {
      const folder = `${this.settings.folderPractice}/Конфликты`;
      await this.ensureFolder(folder);
      const slash = path.lastIndexOf('/');
      const base = slash === -1 ? path : path.slice(slash + 1);
      const dot = base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext = dot > 0 ? base.slice(dot) : '';
      const stamp = moment().format('YYYY-MM-DD HH-mm');
      const name = `${stem} — конфликт (${side}) ${stamp}${ext}`;
      await this.app.vault.createBinary(`${folder}/${name}`, data);
    } catch (e) {
      console.error('[pCRM] не удалось сохранить конфликтную копию:', e);
    }
  }

  /**
   * Рекурсивно создаёт папку на сервере (MKCOL), начиная с папки сервера.
   * Возвращает false, только если сеть или сервер отказали по-настоящему.
   */
  private async davEnsureRemoteDir(segments: string[]): Promise<boolean> {
    // Цепочка начинается с папки сервера: MKCOL не создаёт родителей,
    // и без корня первый же запрос вернул бы 409.
    const chain = [this.davRoot(), ...segments];
    let built = '';
    for (const seg of chain) {
      built = built ? built + '/' + seg : seg;
      if (this.ensuredDirs.has(built)) continue;
      const res = await this.davRequest('MKCOL', built.split('/'));
      // 201 создана; 200/405/301 — уже существует
      if (res.status === 201 || res.status === 200 || res.status === 405 || res.status === 301) {
        this.ensuredDirs.add(built);
        continue;
      }
      // 409 — родитель мог создаться только что; одна повторная попытка
      if (res.status === 409) {
        await new Promise((r) => setTimeout(r, 300));
        const retry = await this.davRequest('MKCOL', built.split('/'));
        if (retry.status === 201 || retry.status === 200 || retry.status === 405 || retry.status === 301) {
          this.ensuredDirs.add(built);
          continue;
        }
      }
      console.error(`[pCRM] не удалось создать папку на сервере ${built}: HTTP ${res.status}`);
      return false;
    }
    return true;
  }

  /** Проверка соединения: корень WebDAV и папка на сервере. */
  async testConnection(): Promise<{ ok: boolean; key: string; vars?: string[]; detail?: string }> {
    if (!this.isSyncConfigured()) {
      return { ok: false, key: 'Заполните сервер, имя пользователя и пароль' };
    }

    const root = await this.davRequest('PROPFIND', [], PROPFIND_BODY, { Depth: '0' });
    if (root.status === 0) {
      return { ok: false, key: 'Не удалось подключиться — проверьте адрес сервера и сеть', detail: root.text };
    }
    if (root.status === 401) {
      return { ok: false, key: 'Ошибка авторизации (401) — проверьте имя пользователя и пароль' };
    }
    if (root.status !== 207 && root.status !== 200) {
      return { ok: false, key: 'Сервер ответил кодом {0}', vars: [String(root.status)], detail: root.text };
    }

    const folder = this.davRoot();
    const probe = await this.davRequest('PROPFIND', [folder], PROPFIND_BODY, { Depth: '0' });
    if (probe.status === 207 || probe.status === 200) {
      return { ok: true, key: 'Соединение установлено' };
    }
    if (probe.status === 404) {
      return {
        ok: true,
        key: 'Папка «{0}» на сервере не найдена — будет создана при первой синхронизации',
        vars: [folder],
      };
    }
    if (probe.status === 401) {
      return { ok: false, key: 'Ошибка авторизации (401) — проверьте имя пользователя и пароль' };
    }
    return { ok: false, key: 'Сервер ответил кодом {0}', vars: [String(probe.status)], detail: probe.text };
  }

  /** Список клиентских файлов с сервера (по PROPFIND). */
  async getClientFiles(): Promise<string[]> {
    const folder = `${this.settings.folderPractice}/Клиенты`;
    const listing = await this.davList(folder.split('/'));
    if (!listing.ok) return [];
    return listing.entries
      .filter((e) => !e.isDir && e.path.endsWith('.md'))
      .map((e) => e.path.split('/').pop() || '');
  }

  /** Двусторонняя синхронизация: скачивание, выгрузка, конфликты и удаления. */
  async syncNow(silent: boolean): Promise<void> {
    if (!this.isSyncConfigured()) {
      if (!silent) new Notice(t('Заполните сервер, имя пользователя и пароль'));
      return;
    }
    if (this.syncing && Date.now() - this.syncStartedAt < PcrmPlugin.SYNC_LOCK_MS) {
      if (!silent) new Notice(t('Синхронизация уже выполняется'));
      return;
    }
    // Слот «протух» (запрос подвис) — снимаем блокировку и запускаем заново
    this.syncing = true;
    this.syncStartedAt = Date.now();
    this.syncStatus = 'busy';
    console.log('[pCRM] синхронизация запущена');
    if (!silent) new Notice(t('Синхронизация…'));

    let downloaded = 0;
    let uploaded = 0;
    let skipped = 0;
    let conflicts = 0;
    let removed = 0;

    const TOL = 2000; // допустимое расхождение часов, мс

    try {
      const rootList = [
        this.settings.folderPractice,
        this.settings.folderEncyclopedia,
        this.settings.folderJournal,
      ].map((d) => d.replace(/\/+$/g, ''));

      let localFiles = this.app.vault
        .getFiles()
        .filter((f) => rootList.some((dir) => f.path.startsWith(dir + '/')));

      // --- 1. Скачивание и разрешение конфликтов ---
      if (this.settings.syncTwoWay) {
        // Карта локальных папок из путей файлов
        const dirSet = new Set<string>();
        for (const f of localFiles) {
          const parts = f.path.split('/');
          for (let i = 1; i < parts.length; i++) {
            dirSet.add(parts.slice(0, i).join('/'));
          }
        }

        // Обход папок на сервере: очередь обрабатывает и новые подпапки
        const remoteFiles = new Map<string, { mtime: number; raw: string }>();
        let listingFailed = false;
        const queue: string[] = [...rootList];
        const seenDirs = new Set<string>();
        while (queue.length > 0) {
          const dir = queue.shift() as string;
          if (seenDirs.has(dir)) continue;
          seenDirs.add(dir);
          const listing = await this.davList(dir.split('/'));
          if (!listing.ok) {
            listingFailed = true;
            continue;
          }
          for (const entry of listing.entries) {
            if (entry.isDir) {
              if (entry.path === dir) continue;
              if (!dirSet.has(entry.path)) dirSet.add(entry.path);
              if (!seenDirs.has(entry.path)) queue.push(entry.path);
            } else {
              remoteFiles.set(entry.path, { mtime: entry.mtime, raw: entry.raw });
            }
          }
        }

        // Карта локальных файлов без учёта регистра: сервер и Obsidian
        // могут различаться в написании («Энциклопедия» / «ЭНЦИКЛОПЕДИЯ»)
        const localByLower = new Map<string, TFile>();
        for (const f of localFiles) localByLower.set(f.path.toLowerCase(), f);
        const remoteByLower = new Map<string, number>();
        for (const [p, e] of remoteFiles) remoteByLower.set(p.toLowerCase(), e.mtime);
        const rawByLower = new Map<string, string>();
        for (const [p, e] of remoteFiles) rawByLower.set(p.toLowerCase(), e.raw);

        // --- 2. Удаления: только если список сервера получен целиком ---
        if (!listingFailed) {
          // 2а. Файл исчез на сервере: удалить локально или вернуть изменённый
          for (const path of Object.keys(this.journal.remote)) {
            if (remoteByLower.has(path.toLowerCase())) continue;
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) continue;
            const lastLocal = this.journal.local[path];
            const changedLocally =
              lastLocal === undefined || file.stat.mtime > lastLocal + TOL;
            if (changedLocally) {
              delete this.journal.remote[path]; // вернём файл в фазе выгрузки
            } else if (this.settings.syncDeletes) {
              try {
                await this.app.fileManager.trashFile(file);
                removed++;
              } catch (e) {
                console.error(`[pCRM] не удалось удалить локально ${path}:`, e);
              }
            }
          }
          // 2б. Файл исчез локально: удалить на сервере
          if (this.settings.syncDeletes) {
            const localPaths = new Set(localFiles.map((f) => f.path.toLowerCase()));
            for (const path of Object.keys(this.journal.remote)) {
              if (localPaths.has(path.toLowerCase()) || !remoteByLower.has(path.toLowerCase())) continue;
              const raw = rawByLower.get(path.toLowerCase());
              const res = raw
                ? await this.davRequestRaw('DELETE', raw)
                : await this.davRequest('DELETE', [this.davRoot(), ...path.split('/')]);
              if (res.status === 200 || res.status === 204 || res.status === 404) {
                remoteByLower.delete(path.toLowerCase());
                removed++;
              } else {
                console.error(`[pCRM] не удалось удалить на сервере ${path}: HTTP ${res.status}`);
              }
            }
          }
        }

        // Перечитываем локальные файлы: удаления и скачивания изменили состав
        localFiles = this.app.vault
          .getFiles()
          .filter((f) => rootList.some((dir) => f.path.startsWith(dir + '/')));
        localByLower.clear();
        for (const f of localFiles) localByLower.set(f.path.toLowerCase(), f);

        // --- 3. Сравнение и скачивание изменённого ---
        for (const [path, entry] of remoteFiles) {
          const remoteM = entry.mtime;
          const raw = entry.raw;
          const key = path.toLowerCase();
          const local = localByLower.get(key) ?? null;
          const lastLocal = this.journal.local[key];
          const lastRemote = this.journal.remote[key];
          const known = lastLocal !== undefined && lastRemote !== undefined;

          if (!(local instanceof TFile)) {
            // локального файла нет — скачиваем в локальную папку
            if (await this.downloadFile(path, { raw, localPath: this.toLocalPath(path) })) {
              downloaded++;
              this.journal.remote[key] = remoteM;
              const fresh = this.app.vault.getAbstractFileByPath(this.toLocalPath(path));
              if (fresh instanceof TFile) this.journal.local[key] = fresh.stat.mtime;
            } else {
              // файла по этому пути на сервере больше нет — забываем,
              // чтобы не повторять неудачный запрос каждый цикл
              delete this.journal.remote[key];
            }
            continue;
          }

          const localM = local.stat.mtime;
          let localChanged = false;
          let remoteChanged = false;
          if (known) {
            localChanged = localM > lastLocal + TOL;
            remoteChanged = remoteM > lastRemote + TOL;
          } else {
            // первое знакомство с файлом: сравниваем времена напрямую
            if (Math.abs(remoteM - localM) > TOL) {
              if (remoteM > localM) remoteChanged = true;
              else localChanged = true;
            }
          }

          if (!localChanged && !remoteChanged) {
            // без изменений: фиксируем состояние
            this.journal.local[key] = Math.max(lastLocal ?? localM, localM);
            this.journal.remote[key] = Math.max(lastRemote ?? remoteM, remoteM);
            skipped++;
            continue;
          }

          if (localChanged && remoteChanged) {
            // Конфликт: менялись обе стороны — побеждает более новая версия,
            // проигравшая сохраняется в папку «Конфликты».
            conflicts++;
            if (remoteM >= localM) {
              const remoteData = await this.readRemoteBinary(path, raw);
              if (remoteData) {
                await this.saveConflictCopy(
                  local.path,
                  await this.app.vault.adapter.readBinary(local.path),
                  t('локальная'),
                );
                await this.app.vault.adapter.writeBinary(local.path, remoteData);
                downloaded++;
                this.journal.local[key] = local.stat.mtime;
                this.journal.remote[key] = remoteM;
              }
            } else {
              const remoteData = await this.readRemoteBinary(path, raw);
              if (remoteData) {
                await this.saveConflictCopy(local.path, remoteData, t('серверная'));
              }
              const data = await this.app.vault.adapter.readBinary(local.path);
              const res = await (raw
                ? this.davRequestRaw('PUT', raw, data)
                : this.davRequest('PUT', [this.davRoot(), ...local.path.split('/')], data));
              if (res.status === 200 || res.status === 201 || res.status === 204) {
                uploaded++;
                this.journal.local[key] = localM;
                this.journal.remote[key] = remoteM;
              } else {
                console.error(`[pCRM] не удалось загрузить ${local.path}: HTTP ${res.status}`);
                this.syncStatus = 'error';
              }
            }
            continue;
          }

          if (remoteChanged) {
            // Изменился только на сервере — скачиваем
            const remoteData = await this.readRemoteBinary(path, raw);
            if (remoteData) {
              await this.app.vault.adapter.writeBinary(local.path, remoteData);
              downloaded++;
              this.journal.local[key] = local.stat.mtime;
              this.journal.remote[key] = remoteM;
            } else {
              delete this.journal.remote[key];
            }
            continue;
          }

          // Изменился только локально — выгружаем по готовому href
          const data = await this.app.vault.adapter.readBinary(local.path);
          const res = await (raw
            ? this.davRequestRaw('PUT', raw, data)
            : this.davRequest('PUT', [this.davRoot(), ...local.path.split('/')], data));
          if (res.status === 200 || res.status === 201 || res.status === 204) {
            uploaded++;
            this.journal.local[key] = localM;
            this.journal.remote[key] = remoteM;
          } else {
            console.error(`[pCRM] не удалось загрузить ${local.path}: HTTP ${res.status}`);
            this.syncStatus = 'error';
          }
        }

        // --- 4. Локальные файлы, которых ещё нет на сервере: выгружаем ---
        for (const file of localFiles) {
          if (remoteByLower.has(file.path.toLowerCase())) continue;
          const dirChain = file.path.split('/').slice(0, -1).filter((d) => d.length > 0);
          if (!(await this.davEnsureRemoteDir(dirChain))) {
            this.syncStatus = 'error';
            continue;
          }
          const data = await this.app.vault.adapter.readBinary(file.path);
          const res = await this.davRequest(
            'PUT',
            [this.davRoot(), ...file.path.split('/')],
            data,
          );
          if (res.status === 200 || res.status === 201 || res.status === 204) {
            uploaded++;
            this.journal.local[file.path.toLowerCase()] = file.stat.mtime;
            this.journal.remote[file.path.toLowerCase()] = Date.now();
          } else {
            console.error(`[pCRM] не удалось загрузить ${file.path}: HTTP ${res.status}`);
            this.syncStatus = 'error';
          }
        }
      } else {
        // Односторонний режим: прежнее поведение — только выгрузка
        for (const file of localFiles) {
          if (this.journal.local[file.path] && file.stat.mtime <= this.journal.local[file.path]) {
            skipped++;
            continue;
          }
          const dirChain = file.path.split('/').slice(0, -1).filter((d) => d.length > 0);
          if (!(await this.davEnsureRemoteDir(dirChain))) {
            this.syncStatus = 'error';
            continue;
          }
          const data = await this.app.vault.adapter.readBinary(file.path);
          const res = await this.davRequest(
            'PUT',
            [this.davRoot(), ...file.path.split('/')],
            data,
          );
          if (res.status === 200 || res.status === 201 || res.status === 204) {
            uploaded++;
            this.journal.local[file.path] = file.stat.mtime;
            this.journal.remote[file.path] = Date.now();
          } else {
            console.error(`[pCRM] не удалось загрузить ${file.path}: HTTP ${res.status}`);
            this.syncStatus = 'error';
          }
        }
      }

      console.log(
        `[pCRM] синхронизация завершена: скачано ${downloaded}, выгружено ${uploaded}, ` +
          `без изменений ${skipped}, конфликтов ${conflicts}, удалено ${removed}`,
      );
      if (this.syncStatus !== 'error') this.syncStatus = 'ok';
      // Подавить эхо событий хранилища от скачанных файлов
      this.internalUntil = Math.max(this.internalUntil, Date.now() + 2000);
      await this.persistJournal();
      if (!silent) {
        const parts: string[] = [];
        if (downloaded > 0) parts.push(t('Скачано: {0}', downloaded));
        if (uploaded > 0) parts.push(t('Выгружено: {0}', uploaded));
        if (conflicts > 0) parts.push(t('Конфликтов: {0}', conflicts));
        if (removed > 0) parts.push(t('Удалено: {0}', removed));
        new Notice(parts.length > 0 ? parts.join(', ') : t('Синхронизация выполнена'));
      }
    } catch (e) {
      this.syncStatus = 'error';
      console.error('[pCRM] синхронизация не выполнена:', e);
      if (!silent) new Notice(t('Синхронизация не выполнена — проверьте соединение'));
    } finally {
      this.syncing = false;
    }
  }
}
