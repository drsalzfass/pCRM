import { App, requestUrl, normalizePath } from 'obsidian';
import type { ShelfBook, SyncReport } from './types';

/** Интерфейс хоста синхронизации: главное окно, настройки и список книг. */
export interface SyncHost {
  app: App;
  booksFolderPath(): string;
  getBooks(): ShelfBook[];
  librarySource: string;
  libraryUrl: string;
  libraryUser: string;
  libraryPassword: string;
}

/** Синхронизация библиотеки с Calibre-Web.
 *
 *  Два канала, потому что OPDS — протокол только для чтения:
 *  1. Забор серий и тегов — через OPDS-фиды (коллекции и категории),
 *     значения вливаются в frontmatter заметок без перезаписи.
 *  2. Отметка «прочитано» на сервере — через служебный REST-эндпоинт
 *     /ajax/editbook с той же Basic-парой и CSRF-токеном.
 */
export class CalibreSync {
  constructor(private host: SyncHost) {}

  async run(): Promise<SyncReport> {
    const base = (this.host.libraryUrl || '').replace(/\/+$/, '');
    const report: SyncReport = { synced: 0, series: 0, tags: 0, marked: 0, failed: 0 };
    if (!base) return report;

    const auth = this.basicAuth(this.host.libraryUser, this.host.libraryPassword);
    const books = this.host.getBooks();
    const byTitle = new Map<string, ShelfBook>();
    for (const b of books) byTitle.set(this.normalizeTitle(b.title), b);

    // --- канал 1: OPDS ---
    const seriesByBook = new Map<string, string>();
    const tagsByBook = new Map<string, Set<string>>();
    try {
      const seen = new Set<string>();
      await this.walkFeed(base + '/opds/new', auth, seen, seriesByBook, tagsByBook, base, 0);
    } catch (e) {
      console.error('[pCRM] OPDS-обход не удался', e);
    }

    for (const [calibreId, series] of seriesByBook) {
      const book = byTitle.get(this.normalizeTitle(calibreId));
      if (!book) continue;
      if (await this.mergeField(book, 'серия', series)) report.synced++;
    }
    report.series = seriesByBook.size;

    for (const [calibreId, tags] of tagsByBook) {
      const book = byTitle.get(this.normalizeTitle(calibreId));
      if (!book) continue;
      const before = book.tags.length;
      if (await this.mergeTags(book, [...tags])) report.tags += book.tags.length - before;
    }

    // --- канал 2: REST отметка «прочитано» ---
    const readBooks = books.filter((b) => b.status === 'прочитано');
    if (readBooks.length > 0) {
      const token = await this.csrfToken(base, auth);
      if (!token) {
        report.failed = readBooks.length;
      } else {
        for (const b of readBooks) {
          const id = this.bookIds.get(this.normalizeTitle(b.title));
          if (!id) {
            report.failed++;
            continue;
          }
          try {
            const body = new URLSearchParams({ csrf_token: token, id, read_status: '1' });
            const resp = await requestUrl({
              url: base + '/ajax/editbook',
              method: 'POST',
              headers: {
                'Authorization': 'Basic ' + auth,
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-CSRFToken': token,
              },
              body: body.toString(),
            });
            if (resp.status >= 200 && resp.status < 300) report.marked++;
            else report.failed++;
          } catch {
            report.failed++;
          }
        }
      }
    }
    return report;
  }

  private bookIds = new Map<string, string>();

  /** Рекурсивный обход OPDS-фидов (глубина 2): собирает серии из фида
   *  /opds/series и теги из фида /opds/tag и самих записей. */
  private async walkFeed(
    url: string,
    auth: string,
    seen: Set<string>,
    seriesByBook: Map<string, string>,
    tagsByBook: Map<string, Set<string>>,
    base: string,
    depth: number,
  ): Promise<void> {
    if (depth > 2 || seen.has(url)) return;
    seen.add(url);
    let xml = '';
    try {
      const resp = await requestUrl({
        url,
        method: 'GET',
        headers: auth ? { Authorization: 'Basic ' + auth } : {},
      });
      xml = String(resp.text || '');
    } catch {
      return;
    }
    if (!xml) return;

    // серии: фид /opds/series/<id> содержит книги одной серии, заголовок фида — имя серии
    const feedTitle = (xml.match(/<title[^>]*>([^<]+)<\/title>/) || [])[1] || '';
    const isSeriesFeed = /\/opds\/series\//.test(url);
    const isTagFeed = /\/opds\/tag\//.test(url);

    const entries = xml.split('<entry>').slice(1);
    for (const raw of entries) {
      const id = (raw.match(/<id>([^<]+)<\/id>/) || [])[1] || '';
      const m = id.match(/calibre:book:(\d+)/);
      const title = (raw.match(/<title[^>]*>([^<]+)<\/title>/) || [])[1] || '';
      if (m && title) {
        this.bookIds.set(this.normalizeTitle(title), m[1]);
        if (isSeriesFeed && feedTitle) seriesByBook.set(m[1], feedTitle);
        if (isTagFeed && feedTitle) {
          if (!tagsByBook.has(m[1])) tagsByBook.set(m[1], new Set());
          tagsByBook.get(m[1])!.add(feedTitle);
        }
        for (const cat of raw.matchAll(/<category[^>]*term="([^"]+)"/g)) {
          if (!tagsByBook.has(m[1])) tagsByBook.set(m[1], new Set());
          tagsByBook.get(m[1])!.add(cat[1]);
        }
      }
    }
    // навигация: ссылки на вложенные фиды
    for (const link of xml.matchAll(/<link[^>]*type="application\/atom\+xml"[^>]*href="([^"]+)"/g)) {
      await this.walkFeed(this.abs(base, link[1]), auth, seen, seriesByBook, tagsByBook, base, depth + 1);
    }
  }

  private abs(base: string, href: string): string {
    if (/^https?:\/\//.test(href)) return href;
    return base + (href.startsWith('/') ? '' : '/') + href;
  }

  private normalizeTitle(s: string): string {
    return s.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  private basicAuth(user: string, pass: string): string {
    if (!user) return '';
    return btoa(String(new TextEncoder().encode(user + ':' + pass)));
  }

  private async csrfToken(base: string, auth: string): Promise<string> {
    try {
      const resp = await requestUrl({
        url: base + '/',
        method: 'GET',
        headers: auth ? { Authorization: 'Basic ' + auth } : {},
      });
      const html = String(resp.text || '');
      const m = html.match(/name=["']csrf_token["'][^>]*value=["']([^"']+)["']/);
      return m ? m[1] : '';
    } catch {
      return '';
    }
  }

  /** Вливает значение в поле frontmatter, не затирая существующее. */
  private async mergeField(book: ShelfBook, field: string, value: string): Promise<boolean> {
    if (!value) return false;
    const path = normalizePath(book.path);
    const file = this.host.app.vault.getAbstractFileByPath(path);
    if (!file) return false;
    const text = await this.host.app.vault.read(file);
    if (new RegExp('^' + field + ':\\s*\\S', 'm').test(text)) return false;
    const lines = text.split('\n');
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        lines.splice(i, 0, field + ': ' + value);
        await this.host.app.vault.modify(file, lines.join('\n'));
        return true;
      }
    }
    return false;
  }

  /** Вливает теги в frontmatter-список tags без дублей. */
  private async mergeTags(book: ShelfBook, incoming: string[]): Promise<boolean> {
    if (incoming.length === 0) return false;
    const path = normalizePath(book.path);
    const file = this.host.app.vault.getAbstractFileByPath(path);
    if (!file) return false;
    const text = await this.host.app.vault.read(file);
    const existing = new Set(book.tags.map((t) => t.toLowerCase()));
    const fresh = incoming.filter((t) => !existing.has(t.toLowerCase()));
    if (fresh.length === 0) return false;
    const lines = text.split('\n');
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        lines.splice(i, 0, 'tags: [' + fresh.map((t) => t).join(', ') + ']');
        await this.host.app.vault.modify(file, lines.join('\n'));
        return true;
      }
    }
    return false;
  }
}
