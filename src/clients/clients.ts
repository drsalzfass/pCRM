/** Домен «Клиенты»: анкета нового клиента и создание карточки.
 *  Вынесено из main.ts без изменения логики; общается с плагином через ClientsHost. */
import { App, Notice, TFile, moment } from 'obsidian';
import { t } from '../i18n';
import type { PcrmSettings } from '../ui/views/settings';
import { ClientFormModal } from '../ui/modals';
import { CLIENT_TEMPLATE, applyPlaceholders } from '../vault/templates';

export interface ClientsHost {
  app: App;
  settings: PcrmSettings;
  sub(kind: 'clients' | 'consultations' | 'lectures' | 'seminars' | 'trainings'): string;
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
}

export class ClientsModule {
  constructor(private host: ClientsHost) {}

  /** Форма нового клиента: анкета, затем создание файла. */
  async createNewClient(): Promise<void> {
    new ClientFormModal(this.host.app, async (data) => {
      const fio = [data.имя, data.отчество, data.фамилия]
        .filter((p) => p)
        .join(' ')
        .trim();
      if (!fio) {
        new Notice(t('Укажите имя или фамилию'));
        return;
      }
      const dir = `${this.host.settings.folderPractice}/${this.host.sub('clients')}`;
      const tail = data['дата рождения'] ? ` ${data['дата рождения']}` : '';
      let path = `${dir}/${fio}${tail}.md`;
      let n = 2;
      while (this.host.app.vault.getAbstractFileByPath(path) instanceof TFile) {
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
      await this.host.ensureFolder(dir);
      const file = await this.host.app.vault.create(path, content);
      const leaf = this.host.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(file);
      this.host.scheduleSync();
    }).open();
  }

  /** Быстрое создание клиента: имя и телефон, без анкеты и без открытия вкладки. */
  async createClientQuick(name: string, phone: string): Promise<TFile> {
    const dir = `${this.host.settings.folderPractice}/${this.host.sub('clients')}`;
    let path = `${dir}/${name}.md`;
    let n = 2;
    while (this.host.app.vault.getAbstractFileByPath(path) instanceof TFile) {
      path = `${dir}/${name}-${n}.md`;
      n++;
    }
    const content = applyPlaceholders(CLIENT_TEMPLATE, {
      фио: name,
      имя: name,
      отчество: '',
      фамилия: '',
      'дата рождения': '',
      'место рождения': '',
      пол: '',
      'семейное положение': '',
      'контактный телефон': phone,
      'в терапии': 'да',
      дата: moment().format('YYYY-MM-DD'),
    });
    await this.host.ensureFolder(dir);
    const file = await this.host.app.vault.create(path, content);
    this.host.scheduleSync();
    return file;
  }
}
