/** Энциклопедия: указатель записей по алфавиту, поиск и создание записей.
 *  Записи — заметки в папке «Энциклопедия»; заголовок берётся из frontmatter
 *  «название», при отсутствии — из имени файла. Модель — ReflectionModule. */
import { App, Notice, TFile, moment } from 'obsidian';
import { ENCYCLOPEDIA_TEMPLATE, applyPlaceholders } from '../vault/templates';
import { t } from '../i18n';
import type { PcrmSettings } from '../ui/views/settings';

export interface EncyclopediaHost {
  app: App;
  settings: PcrmSettings;
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
}

export interface EncyclopediaEntry {
  file: TFile;
  title: string;
  letter: string;
}

/** Заголовок записи: frontmatter «название», иначе имя файла. */
export function entryTitle(file: TFile, cache: { frontmatter?: Record<string, unknown> } | null): string {
  const fm = cache && cache.frontmatter ? cache.frontmatter : null;
  const name = fm && typeof fm['название'] === 'string' ? (fm['название'] as string).trim() : '';
  return name || file.basename;
}

/** Буква указателя: первая буква заголовка; «Ё» → «Е», не-буквы → «Прочее». */
export function entryLetter(title: string): string {
  const ch = (title.trim()[0] ?? '').toUpperCase();
  if (!ch || !/[A-ZА-Я]/.test(ch)) return t('Прочее');
  return ch === 'Ё' ? 'Е' : ch;
}

/** Указатель: группы по букве, «Прочее» в конце, русская сортировка. */
export function buildIndex(
  entries: EncyclopediaEntry[],
): Array<{ letter: string; items: EncyclopediaEntry[] }> {
  const groups = new Map<string, EncyclopediaEntry[]>();
  for (const e of entries) {
    const key = entryLetter(e.title);
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  const misc = t('Прочее');
  const letters = [...groups.keys()].sort((a, b) => {
    if (a === misc) return 1;
    if (b === misc) return -1;
    return a.localeCompare(b, 'ru');
  });
  return letters.map((letter) => ({
    letter,
    items: (groups.get(letter) ?? []).sort((x, y) => x.title.localeCompare(y.title, 'ru')),
  }));
}

export class EncyclopediaModule {
  constructor(private host: EncyclopediaHost) {}

  folder(): string {
    return this.host.settings.folderEncyclopedia || 'Энциклопедия';
  }

  /** Список записей: обход папки, сортировка по заголовку (русская). */
  async getEntries(): Promise<EncyclopediaEntry[]> {
    const prefix = `${this.folder()}/`;
    const files = this.host.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(prefix));
    const entries: EncyclopediaEntry[] = [];
    for (const file of files) {
      entries.push({
        file,
        title: entryTitle(file, this.host.app.metadataCache.getFileCache(file)),
        letter: '',
      });
    }
    entries.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    for (const e of entries) e.letter = entryLetter(e.title);
    return entries;
  }

  /** Имя файла записи: запрещённые символы → пробел, обрезка до 120. */
  entryFileName(title: string): string {
    const name = title.replace(/[\\/:*?"<>|#^\[\]]/g, ' ').trim();
    return name.slice(0, 120).trim() || t('Без названия');
  }

  /** Свободный путь: при занятом имени добавляет суффикс 2, 3, … */
  async entryPath(title: string): Promise<string> {
    const base = this.entryFileName(title);
    let path = `${this.folder()}/${base}.md`;
    for (let i = 2; this.host.app.vault.getAbstractFileByPath(path); i++) {
      path = `${this.folder()}/${base} ${i}.md`;
    }
    return path;
  }

  /** Текст записи: шаблон из настроек, при недоступности — встроенный. */
  async entryContent(title: string): Promise<string> {
    let text = '';
    try {
      text = await this.host.app.vault.adapter.read(this.host.settings.templateEncyclopedia);
    } catch {
      text = '';
    }
    if (!text.trim()) text = ENCYCLOPEDIA_TEMPLATE;
    return applyPlaceholders(text, {
      'название': title,
      'дата создания': moment().format('YYYY-MM-DD HH:mm'),
    });
  }

  /** Открывает запись в активной вкладке. */
  async openEntry(file: TFile): Promise<void> {
    const leaf = this.host.app.workspace.getLeaf('tab');
    if (leaf) await leaf.openFile(file);
    this.host.scheduleSync();
  }

  /** Создаёт запись и открывает её; при ошибке — уведомление. */
  async createEntry(title: string): Promise<void> {
    const clean = title.trim();
    if (!clean) {
      new Notice(t('Укажите название'));
      return;
    }
    await this.host.ensureFolder(this.folder());
    const path = await this.entryPath(clean);
    try {
      const file = await this.host.app.vault.create(path, await this.entryContent(clean));
      await this.openEntry(file);
      new Notice(t('Запись создана'));
    } catch (e) {
      console.error(`[pCRM] не удалось создать запись энциклопедии ${path}:`, e);
      new Notice(t('Не удалось создать запись'));
    }
  }
}
