/** Ежедневник и заметки покупок: открытие и создание заметок по шаблону,
 *  оформление вкладок покупок. Вынесено из main.ts без изменения логики. */
import { App, TFile, moment } from 'obsidian';
import { t } from '../i18n';
import type { PcrmSettings } from '../ui/views/settings';
import { DAILY_TEMPLATE, PURCHASE_TEMPLATE, applyPlaceholders, ensureDailyCssClass } from '../vault/templates';

export interface DailyNotesHost {
  app: App;
  settings: PcrmSettings;
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
}

export class DailyNotesModule {
  constructor(private host: DailyNotesHost) {}

  /** Открывает заметку дня в «Ежедневнике»; при отсутствии — создаёт по шаблону. */
  async openDailyNote(date: string): Promise<void> {
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    const folder = `${this.host.settings.folderJournal}/${year}/${month}`;
    await this.host.ensureFolder(folder);
    const path = `${folder}/${date}.md`;
    let file = this.host.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      try {
        file = await this.host.app.vault.create(path, await this.dailyNoteContent(date));
      } catch (e) {
        console.error(`[pCRM] не удалось создать заметку дня ${path}:`, e);
        return;
      }
    }
    const leaf = this.host.app.workspace.getLeaf('tab');
    if (leaf && file instanceof TFile) await leaf.openFile(file);
    this.host.scheduleSync();
  }

  /** Текст заметки дня: шаблон из настроек, при недоступности — встроенный.
   *  Класс pcrm-daily добавляется в frontmatter, если его там нет, —
   *  иначе оформление списка задач из styles.css не применяется. */
  async dailyNoteContent(date: string): Promise<string> {
    let text = '';
    try {
      text = await this.host.app.vault.adapter.read(this.host.settings.templateDaily);
    } catch {
      text = '';
    }
    if (!text.trim()) text = DAILY_TEMPLATE;
    text = applyPlaceholders(text, {
      'дата': date,
      'дата создания': moment().format('YYYY-MM-DD HH:mm'),
    });
    return ensureDailyCssClass(text);
  }

  // ---------- Покупки ----------

  /** Путь заметки покупки: «Покупки/ГГГГ/ММ/ГГГГ-ММ-ДД.md». */
  purchasePath(date: string): string {
    const folder = this.host.settings.folderPurchases || 'Покупки';
    return `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
  }

  /** Открывает заметку покупки; при отсутствии — создаёт по шаблону. */
  async openPurchaseNote(date: string): Promise<void> {
    const path = this.purchasePath(date);
    await this.host.ensureFolder(path.slice(0, path.lastIndexOf('/')));
    let file = this.host.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      try {
        file = await this.host.app.vault.create(path, await this.purchaseNoteContent(date));
      } catch (e) {
        console.error(`[pCRM] не удалось создать заметку покупки ${path}:`, e);
        return;
      }
    }
    const leaf = this.host.app.workspace.getLeaf('tab');
    if (leaf && file instanceof TFile) await leaf.openFile(file);
    this.host.scheduleSync();
  }

  /** Текст заметки покупки: шаблон из настроек, при недоступности — встроенный.
   *  Класс pcrm-daily в frontmatter не добавляется: для вкладок покупок
   *  оформление ставится в рантайме на контейнер вкладки. */
  async purchaseNoteContent(date: string): Promise<string> {
    let text = '';
    try {
      text = await this.host.app.vault.adapter.read(this.host.settings.templatePurchases);
    } catch {
      text = '';
    }
    if (!text.trim()) text = PURCHASE_TEMPLATE;
    return applyPlaceholders(text, {
      'дата': date,
      'дата создания': moment().format('YYYY-MM-DD HH:mm'),
    });
  }

  /** Ставит класс pcrm-daily на контейнер вкладки, открытой из папки покупок,
   *  и снимает его со всех вкладок, оформленных раньше. frontmatter не трогаем. */
  applyPurchaseStyling(): void {
    document.querySelectorAll('[data-pcrm-purchase-styled]').forEach((el) => {
      el.classList.remove('pcrm-daily');
      el.removeAttribute('data-pcrm-purchase-styled');
    });
    const leaf = (this.host.app.workspace as any).activeLeaf;
    const view = leaf && leaf.view;
    if (!view || typeof view.getViewType !== 'function') return;
    const file = view.file;
    const folder = this.host.settings.folderPurchases || 'Покупки';
    if (!file || typeof file.path !== 'string' || !file.path.startsWith(`${folder}/`)) return;
    const el = view.containerEl;
    if (!el) return;
    el.classList.add('pcrm-daily');
    el.setAttribute('data-pcrm-purchase-styled', '1');
  }

  /** Снимает покупочное оформление со всех вкладок (при выгрузке плагина). */
  removePurchaseStyling(): void {
    document.querySelectorAll('[data-pcrm-purchase-styled]').forEach((el) => {
      el.classList.remove('pcrm-daily');
      el.removeAttribute('data-pcrm-purchase-styled');
    });
  }
}
