/** Домен «Консультации»: создание и запись консультаций, чтение предыдущей.
 *  Вынесено из main.ts без изменения логики; общается с плагином через ConsultationsHost. */
import { App, Notice, TFile, TFolder, moment } from 'obsidian';
import { t } from '../i18n';
import type { PcrmSettings } from '../ui/views/settings';
import { ConsultationFormData, ConsultationFormModal, ConsultationPluginApi } from '../ui/modals';
import { CONSULTATION_TEMPLATE, yamlValue, applyPlaceholders, frontmatterValue, sectionText } from '../vault/templates';

export interface ConsultationsHost {
  app: App;
  settings: PcrmSettings;
  sub(kind: 'clients' | 'consultations' | 'lectures' | 'seminars' | 'trainings'): string;
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
  /** Фолбэк: если в практике ещё нет ни одного клиента. */
  createNewClient(): Promise<void>;
  /** Быстрое создание клиента (имя + телефон) — для формы консультации. */
  createClientQuick(name: string, phone: string): Promise<TFile | null>;
}

export class ConsultationsModule {
  constructor(private host: ConsultationsHost) {}

  async createConsultation(): Promise<void> {
    const dir = `${this.host.settings.folderPractice}/${this.host.sub('clients')}`;
    const folder = this.host.app.vault.getAbstractFileByPath(dir);
    const clients =
      folder instanceof TFolder
        ? folder.children.filter((c): c is TFile => c instanceof TFile && c.extension === 'md')
        : [];
    clients.sort((a, b) => a.basename.localeCompare(b.basename, 'ru'));
    const api: ConsultationPluginApi = {
      settings: this.host.settings,
      readPreviousConsultation: (client) => this.readPreviousConsultation(client),
      createClientQuick: (name, phone) => this.host.createClientQuick(name, phone),
    };
    // форма открывается и при пустом списке: клиента можно создать прямо в ней
    new ConsultationFormModal(this.host.app, api, clients, (client, data) =>
      void this.writeConsultation(client, data),
    ).open();
  }

  private async writeConsultation(client: TFile | null, data: ConsultationFormData): Promise<void> {
    const date = data.дата || moment().format('YYYY-MM-DD');
    const time = data.время || moment().format('HH:mm');
    const name = `${date} ${time.replace(':', '-')}`;
    // Консультации раскладываются по годам и месяцам: «Консультации/ГГГГ/ММ/…»
    const dir = `${this.host.settings.folderPractice}/${this.host.sub('consultations')}/${date.slice(0, 4)}/${date.slice(5, 7)}`;
    let path = `${dir}/${name}.md`;
    let n = 2;
    while (this.host.app.vault.getAbstractFileByPath(path) instanceof TFile) {
      path = `${dir}/${name}-${n}.md`;
      n++;
    }
    let content = applyPlaceholders(CONSULTATION_TEMPLATE, {
      клиент: client ? client.basename : '',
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
    if (!client) {
      // запись без клиента: вместо ссылки — пустое поле клиента и имя
      content = content.replace('клиент: "[[]]"', `клиент: ""\nимя: "${yamlValue(data.имя)}"`);
    }
    await this.host.ensureFolder(dir);
    const file = await this.host.app.vault.create(path, content);
    const leaf = this.host.app.workspace.getLeaf('tab');
    if (leaf) await leaf.openFile(file);
    new Notice(t('Создана консультация'));
    this.host.scheduleSync();
  }

  /** Привязывает консультацию без клиента к клиенту: поле «имя» заменяется ссылкой. */
  async linkToClient(file: TFile, clientName: string): Promise<void> {
    const link = `клиент: "[[${clientName}]]"`;
    let text = await this.host.app.vault.read(file);
    if (/^имя:/im.test(text)) {
      text = text.replace(/^имя:.*$/im, link);
    } else if (/^клиент:\s*""\s*$/im.test(text)) {
      text = text.replace(/^клиент:\s*""\s*$/im, link);
    } else {
      text = text.replace(/^---\n/, `---\n${link}\n`);
    }
    await this.host.app.vault.modify(file, text);
    this.host.scheduleSync();
  }

  /** Последняя консультация клиента: запрос и ожидаемый результат из неё. */
  async readPreviousConsultation(client: TFile): Promise<{ request: string; result: string }> {
    const dir = `${this.host.settings.folderPractice}/${this.host.sub('consultations')}`;
    const folder = this.host.app.vault.getAbstractFileByPath(dir);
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
        const text = await this.host.app.vault.cachedRead(f);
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
}
