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
    if (!clients.length) {
      new Notice(t('Сначала создайте клиента'));
      await this.host.createNewClient();
      return;
    }
    clients.sort((a, b) => a.basename.localeCompare(b.basename, 'ru'));
    const api: ConsultationPluginApi = {
      settings: this.host.settings,
      readPreviousConsultation: (client) => this.readPreviousConsultation(client),
    };
    new ConsultationFormModal(this.host.app, api, clients, (client, data) =>
      void this.writeConsultation(client, data),
    ).open();
  }

  private async writeConsultation(client: TFile, data: ConsultationFormData): Promise<void> {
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
    await this.host.ensureFolder(dir);
    const file = await this.host.app.vault.create(path, content);
    const leaf = this.host.app.workspace.getLeaf('tab');
    if (leaf) await leaf.openFile(file);
    new Notice(t('Создана консультация'));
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
