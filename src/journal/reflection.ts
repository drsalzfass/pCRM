/** Рефлексия: открытие и создание заметок по шаблону.
 *  Путь: «Практика/Рефлексия/ГГГГ/ММ/ГГГГ-ММ-ДД.md».
 *  Модель — DailyNotesModule, без изменения логики ежедневника. */
import { App, TFile, moment } from 'obsidian';
import { REFLECTION_TEMPLATE, applyPlaceholders } from '../vault/templates';
import type { PcrmSettings } from '../ui/views/settings';

export interface ReflectionHost {
  app: App;
  settings: PcrmSettings;
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
}

export class ReflectionModule {
  constructor(private host: ReflectionHost) {}

  /** Путь заметки рефлексии: «Практика/Рефлексия/ГГГГ/ММ/ГГГГ-ММ-ДД.md». */
  reflectionPath(date: string): string {
    const practice = this.host.settings.folderPractice || 'Практика';
    const sub = this.host.settings.subfolderReflection || 'Рефлексия';
    return `${practice}/${sub}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
  }

  /** Открывает заметку рефлексии; при отсутствии — создаёт по шаблону. */
  async openReflectionNote(date: string): Promise<void> {
    const path = this.reflectionPath(date);
    await this.host.ensureFolder(path.slice(0, path.lastIndexOf('/')));
    let file = this.host.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      try {
        file = await this.host.app.vault.create(path, await this.reflectionContent(date));
      } catch (e) {
        console.error(`[pCRM] не удалось создать заметку рефлексии ${path}:`, e);
        return;
      }
    }
    const leaf = this.host.app.workspace.getLeaf('tab');
    if (leaf && file instanceof TFile) await leaf.openFile(file);
    this.host.scheduleSync();
  }

  /** Текст заметки рефлексии: шаблон из настроек, при недоступности — встроенный. */
  async reflectionContent(date: string): Promise<string> {
    let text = '';
    try {
      text = await this.host.app.vault.adapter.read(this.host.settings.templateReflection);
    } catch {
      text = '';
    }
    if (!text.trim()) text = REFLECTION_TEMPLATE;
    return applyPlaceholders(text, {
      'дата': date,
      'дата создания': moment().format('YYYY-MM-DD HH:mm'),
    });
  }
}
