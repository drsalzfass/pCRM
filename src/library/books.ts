import { App, Notice, TFile, TFolder, normalizePath, requestUrl } from 'obsidian';
import type { ShelfBook } from './types';
import type PcrmPlugin from '../main';
import { BOOK_TEMPLATE } from '../vault/templates';
import { addQuoteToBook, createQuoteMeeting } from './quotes';
import { parseGoodreadsCsv } from './import';
import { t } from '../i18n';
import type {
  BookHit,
  GoodreadsRow,
  ReadStatsMonth,
  ReadingPlan,
  ReadingPlanItem,
} from './types';

/** Хост модуля библиотеки: доступ к приложению и настройкам плагина. */
export interface LibraryHost {
  app: App;
  settings: PcrmPlugin['settings'];
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
}

/** Подстановка плейсхолдеров {{ключ}} в шаблон. */
function applyVars(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([^}]+)\}\}/g, (_m, k: string) => vars[k.trim()] ?? '');
}

/** Безопасное имя файла. */
function safeName(s: string): string {
  return (s || '').replace(/[\\/:*?"<>|#^\[\]]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Модуль «Библиотека»: поиск книг и план чтения. */
export class LibraryModule {
  constructor(private host: LibraryHost) {}

  /** Поиск по источникам; ошибки каждого источника изолированы. */
  async search(query: string): Promise<BookHit[]> {
    const q = query.trim();
    if (!q) return [];
    const src = this.host.settings.librarySource;
    const jobs: Array<Promise<BookHit[]>> = [];
    const all = src === 'both' || src === 'all';
    if (all || src === 'openlibrary') jobs.push(this.searchOpenLibrary(q));
    if (all || src === 'calibre') jobs.push(this.searchCalibre(q));
    if (all || src === 'google') jobs.push(this.searchGoogle(q));
    if (all || src === 'litres') jobs.push(this.searchLitres(q));
    const settled = await Promise.allSettled(jobs);
    const hits: BookHit[] = [];
    for (const r of settled) {
      if (r.status !== 'fulfilled') continue;
      for (const h of r.value) {
        if (h.title && !hits.some((x) => x.title === h.title && x.author === h.author)) hits.push(h);
      }
    }
    return hits;
  }

  /** Open Library: открытый каталог, ключи не нужны. */
  private async searchOpenLibrary(q: string): Promise<BookHit[]> {
    const url =
      'https://openlibrary.org/search.json?limit=20&fields=title,author_name,first_publish_year,key,cover_i&q=' +
      encodeURIComponent(q);
    const resp = await requestUrl({ url, method: 'GET' });
    const docs = (resp.json && resp.json.docs) || [];
    const out: BookHit[] = [];
    for (const d of docs) {
      out.push({
        source: 'openlibrary',
        title: String(d.title || ''),
        author: Array.isArray(d.author_name) ? d.author_name.join(', ') : String(d.author_name || ''),
        year: d.first_publish_year ? String(d.first_publish_year) : '',
        coverUrl: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-L.jpg' : '',
        fileUrl: '',
        detailUrl: d.key ? 'https://openlibrary.org' + d.key : '',
      });
    }
    return out;
  }

  /** Calibre-Web через OPDS: поиск с Basic-аутентификацией (если заданы логин и пароль). */
  private async searchCalibre(q: string): Promise<BookHit[]> {
    const s = this.host.settings;
    const base = (s.libraryUrl || '').replace(/\/+$/, '');
    if (!base) return [];
    const url = base + '/opds/search?query=' + encodeURIComponent(q);
    const headers: Record<string, string> = {};
    if (s.libraryUser) {
      const raw = s.libraryUser + ':' + (s.libraryPassword || '');
      const bytes = new TextEncoder().encode(raw);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      headers['Authorization'] = 'Basic ' + window.btoa(bin);
    }
    const resp = await requestUrl({ url, method: 'GET', headers });
    const xml = new DOMParser().parseFromString(resp.text, 'application/xml');
    const entries = Array.from(xml.getElementsByTagName('entry'));
    const out: BookHit[] = [];
    for (const e of entries) {
      const title = e.getElementsByTagName('title')[0]?.textContent || '';
      const author = Array.from(e.getElementsByTagName('author'))
        .map((a) => a.getElementsByTagName('name')[0]?.textContent || '')
        .filter(Boolean)
        .join(', ');
      let coverUrl = '';
      let fileUrl = '';
      for (const l of Array.from(e.getElementsByTagName('link'))) {
        const rel = l.getAttribute('rel') || '';
        const type = l.getAttribute('type') || '';
        const href = this.abs(base, l.getAttribute('href') || '');
        if (type.startsWith('image/')) coverUrl = coverUrl || href;
        if (rel.indexOf('acquisition') !== -1) fileUrl = fileUrl || href;
      }
      out.push({ source: 'calibre', title, author, year: '', coverUrl, fileUrl, detailUrl: '' });
    }
    return out;
  }

  /** Google Books: открытый API, ключ не нужен (базовая квота по IP). */
  private async searchGoogle(q: string): Promise<BookHit[]> {
    const url = 'https://www.googleapis.com/books/v1/volumes?maxResults=20&q=' + encodeURIComponent(q);
    const resp = await requestUrl({ url, method: 'GET' });
    const items = (resp.json && resp.json.items) || [];
    const out: BookHit[] = [];
    for (const it of items) {
      const v = (it && it.volumeInfo) || {};
      const imgs = v.imageLinks || {};
      const thumb: string = imgs.thumbnail || imgs.smallThumbnail || '';
      out.push({
        source: 'google',
        title: String(v.title || ''),
        author: Array.isArray(v.authors) ? v.authors.join(', ') : '',
        year: v.publishedDate ? String(v.publishedDate).slice(0, 4) : '',
        coverUrl: thumb.replace('http://', 'https://'),
        fileUrl: '',
        detailUrl: String(v.infoLink || ''),
      });
    }
    return out;
  }

  /** ЛитРес: публичный XML-эндпоинт поиска (не документирован официально,
   *  может перестать отвечать — ошибки изолированы, результат пуст). */
  private async searchLitres(q: string): Promise<BookHit[]> {
    const url =
      'https://robot.litres.ru/pages/catalit_browser/?checkpoint=2000-01-02&search=' +
      encodeURIComponent(q) +
      '&limit=0,20';
    const resp = await requestUrl({ url, method: 'GET' });
    const xml = new DOMParser().parseFromString(resp.text, 'text/xml');
    const books = Array.from(xml.getElementsByTagName('fb2-book'));
    const out: BookHit[] = [];
    for (const b of books) {
      const ti = b.getElementsByTagName('title-info')[0];
      if (!ti) continue;
      const title = ti.getElementsByTagName('book-title')[0]?.textContent || '';
      const author = Array.from(ti.getElementsByTagName('author'))
        .map((a) => {
          const ln = a.getElementsByTagName('last-name')[0]?.textContent || '';
          const fn = a.getElementsByTagName('first-name')[0]?.textContent || '';
          const mn = a.getElementsByTagName('middle-name')[0]?.textContent || '';
          return (ln + ' ' + fn + ' ' + mn).trim();
        })
        .filter(Boolean)
        .join(', ');
      const hub = b.getAttribute('hub_id') || '';
      out.push({
        source: 'litres',
        title,
        author,
        year: '',
        coverUrl: '',
        fileUrl: '',
        detailUrl: hub
          ? 'https://www.litres.ru/pages/biblio_book/?art=' + encodeURIComponent(hub)
          : 'https://www.litres.ru/pages/rmd_search/?q=' + encodeURIComponent(q),
      });
    }
    return out;
  }

  private abs(base: string, u: string): string {
    if (!u) return '';
    if (/^https?:/i.test(u)) return u;
    return base + (u.startsWith('/') ? '' : '/') + u;
  }

  /** Имя папки книг по настройкам (на текущем языке). */
  private booksFolder(): string {
    return this.host.settings.folderBooks || t('Книги');
  }

  /** Создаёт заметку книги по шаблону; при необходимости скачивает обложку и файл. */
  async addBookToPlan(hit: BookHit): Promise<TFile | null> {
    const s = this.host.settings;
    const folder = this.booksFolder();
    await this.host.ensureFolder(folder);
    const name = safeName(hit.title || t('Не указан'));
    const authorPart = hit.author ? ' - ' + safeName(hit.author).slice(0, 80) : '';
    let path = normalizePath(folder + '/' + name + authorPart + '.md');
    let i = 2;
    while (this.host.app.vault.getAbstractFileByPath(path)) {
      path = normalizePath(folder + '/' + name + authorPart + ' (' + i + ').md');
      i++;
    }

    // обложка: скачиваем заранее, чтобы вставить в заметку.
    // Имя файла обложки совпадает с именем заметки (без .md) — так полка
    // находит её по basename. Вставка — полным путём от корня волта:
    // резолвится всегда, не зависит от языка интерфейса.
    let coverEmbed = '';
    if (s.libraryDownloadCovers && hit.coverUrl) {
      try {
        const coversFolder = folder + '/' + t('Обложки');
        const coverBase = name + authorPart;
        await this.host.ensureFolder(coversFolder);
        const resp = await requestUrl({ url: hit.coverUrl, method: 'GET' });
        if (resp.status === 200) {
          const cpath = normalizePath(coversFolder + '/' + coverBase + '.jpg');
          await this.host.app.vault.createBinary(cpath, resp.arrayBuffer);
          coverEmbed = '![[' + coversFolder + '/' + coverBase + '.jpg]]\n\n';
        }
      } catch (e) {
        console.error('[pCRM] не удалось скачать обложку', e);
      }
    }

    const vars: Record<string, string> = {
      название: hit.title || '',
      автор: hit.author || '',
      год: hit.year || '',
      источник: hit.detailUrl || hit.fileUrl || '',
      'дата добавления': new Date().toISOString().slice(0, 10),
    };
    const body = applyVars(BOOK_TEMPLATE, vars) + '\n' + coverEmbed;
    const file = await this.host.app.vault.create(path, body);

    // файл книги
    if (s.libraryDownloadFiles && hit.fileUrl) {
      try {
        const filesFolder = '_ФАЙЛЫ/' + folder;
        await this.host.ensureFolder(filesFolder);
        const resp = await requestUrl({ url: hit.fileUrl, method: 'GET' });
        if (resp.status === 200) {
          const ext = ((hit.fileUrl.split('?')[0] || '').split('.').pop() || 'pdf').toLowerCase().slice(0, 6);
          const allowed = ['pdf', 'epub', 'fb2', 'mobi', 'azw', 'djvu', 'cbr', 'cbz'];
          if (allowed.indexOf(ext) !== -1) {
            const fpath = normalizePath(filesFolder + '/' + name + authorPart + '.' + ext);
            await this.host.app.vault.createBinary(fpath, resp.arrayBuffer);
          }
        }
      } catch (e) {
        console.error('[pCRM] не удалось скачать файл книги', e);
      }
    }

    this.host.scheduleSync();
    return file;
  }

  /** Сводка плана чтения по заметкам папки книг. */
  collectPlan(): ReadingPlan {
    const folder = this.host.app.vault.getAbstractFileByPath(this.booksFolder());
    const plan: ReadingPlan = { plan: 0, reading: 0, done: 0, readingFiles: [], planFiles: [], doneFiles: [] };
    if (!(folder instanceof TFolder)) return plan;
    for (const f of folder.children) {
      if (!(f instanceof TFile) || f.extension !== 'md') continue;
      const cache = this.host.app.metadataCache.getFileCache(f);
      const fm = (cache && cache.frontmatter) || {};
      const title = String(fm['название'] || f.basename);
      const author = String(fm['автор'] || '');
      const status = String(fm['статус'] || 'план');
      const progress = Math.max(0, Math.min(100, Number(fm['прогресс']) || 0));
      const item: ReadingPlanItem = { file: f, title, author, progress };
      if (status === 'прочитано') {
        plan.done++;
        plan.doneFiles.push(item);
        // статус «прочитано» без даты — проставляем сегодня один раз
        if (!fm['дата прочтения']) void this.patchReadDate(f);
      } else if (status === 'читаю') {
        plan.reading++;
        plan.readingFiles.push(item);
      } else {
        plan.plan++;
        plan.planFiles.push(item);
      }
    }
    // сортировка по автору, затем по названию — не по mtime
    const byAuthor = (a: ReadingPlanItem, b: ReadingPlanItem): number =>
      (a.author || '').localeCompare(b.author || '', 'ru') ||
      a.title.localeCompare(b.title, 'ru');
    plan.readingFiles.sort(byAuthor);
    plan.planFiles.sort(byAuthor);
    plan.doneFiles.sort(byAuthor);
    return plan;
  }

  /** Проставляет «дата прочтения» в frontmatter заметки, если статуса даты нет.
   *  Fire-and-forget: ошибки не мешают отрисовке главной. */
  private async patchReadDate(file: TFile): Promise<void> {
    try {
      const text = await this.host.app.vault.read(file);
      if (!/^---/m.test(text)) return;
      if (/^дата прочтения:\s*\S/m.test(text)) return;
      const lines = text.split('\n');
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---') {
          const today = new Date().toISOString().slice(0, 10);
          lines.splice(i, 0, 'дата прочтения: ' + today);
          await this.host.app.vault.modify(file, lines.join('\n'));
          return;
        }
      }
    } catch (e) {
      console.error('[pCRM] не удалось проставить дату прочтения', e);
    }
  }

  /** Статистика чтения: сколько книг прочитано по месяцам за последние
   *  12 месяцев. Считает по полю «дата прочтения» заметок со статусом
   *  «прочитано»; месяцы без книг дают ноль, чтобы оси были ровными. */
  collectReadStats(): ReadStatsMonth[] {
    const folder = this.host.app.vault.getAbstractFileByPath(this.booksFolder());
    const counts: Record<string, number> = {};
    if (folder instanceof TFolder) {
      for (const f of folder.children) {
        if (!(f instanceof TFile) || f.extension !== 'md') continue;
        const cache = this.host.app.metadataCache.getFileCache(f);
        const fm = (cache && cache.frontmatter) || {};
        const status = String(fm['статус'] || 'план');
        if (status !== 'прочитано') continue;
        const raw = String(fm['дата прочтения'] || '');
        const m = raw.match(/^(\d{4})-(\d{2})/);
        if (!m) continue;
        const key = m[1] + '-' + m[2];
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    const now = new Date();
    const out: ReadStatsMonth[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      out.push({ key, label: t(months[d.getMonth()]), count: counts[key] || 0 });
    }
    return out;
  }

  /** Публичный путь к папке книг — для модуля синхронизации. */
  booksFolderPath(): string {
    return this.booksFolder();
  }

  /** Полка: заметки книг верхнего уровня с frontmatter, тегами и обложкой.
   *  Обложка ищется в подпапке обложек по имени заметки — имена совпадают
   *  с момента 1.21.1 (обложка сохраняется как «Название - Автор.jpg»). */
  listBooksForShelf(): ShelfBook[] {
    const folder = this.host.app.vault.getAbstractFileByPath(this.booksFolder());
    const out: ShelfBook[] = [];
    if (folder instanceof TFolder) {
      const covers = this.host.app.vault
        .getAbstractFileByPath(this.booksFolder() + '/' + t('Обложки'));
      const coverMap: Record<string, TFile> = {};
      if (covers instanceof TFolder) {
        for (const c of covers.children) {
          if (c instanceof TFile && ['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(c.extension)) {
            coverMap[c.basename] = c;
          }
        }
      }
      for (const f of folder.children) {
        if (!(f instanceof TFile) || f.extension !== 'md') continue;
        const cache = this.host.app.metadataCache.getFileCache(f);
        const fm = (cache && cache.frontmatter) || {};
        const tagSet = new Set<string>();
        for (const tg of (cache && cache.tags) || []) tagSet.add(tg.tag.replace(/^#/, ''));
        const front = fm['tags'];
        if (Array.isArray(front)) for (const tg of front) tagSet.add(String(tg).replace(/^#/, ''));
        out.push({
          path: f.path,
          title: fm['название'] ? String(fm['название']) : f.basename,
          author: fm['автор'] ? String(fm['автор']) : '',
          tags: [...tagSet],
          status: String(fm['статус'] || 'план'),
          cover: coverMap[f.basename] ? coverMap[f.basename].path : '',
        });
      }
    }
    return out;
  }

  /** Записывает цитату в раздел «Цитаты» и, при желании, создаёт
   *  напоминание-встречу в календаре. */
  async addQuote(
    file: TFile,
    quote: string,
    page: number,
    withMeeting: boolean,
    meetingDate: string,
    meetingTime: string,
  ): Promise<boolean> {
    const s = this.host.settings;
    const ok = await addQuoteToBook(this.host.app, file, quote, page);
    if (ok && withMeeting) {
      await createQuoteMeeting(this.host.app, {
        folder: `${s.folderBooks || t('Книги')}/${s.folderBookQuotes || t('Встречи по цитатам')}`,
        ensureFolder: (path) => this.host.ensureFolder(path),
        book: file.basename,
        quote,
        page,
        date: meetingDate,
        time: meetingTime,
      });
      this.host.scheduleSync();
    }
    return ok;
  }

  /** Импорт выгрузки Goodreads: создаёт заметки книг пачкой по шаблону «Книга». */
  async importGoodreads(rows: GoodreadsRow[]): Promise<number> {
    const folder = this.booksFolder();
    await this.host.ensureFolder(folder);
    let created = 0;
    for (const r of rows) {
      if (!r.shelf) continue;
      const status = r.shelf === 'to-read' ? 'план' : r.shelf === 'currently-reading' ? 'читаю' : 'прочитано';
      const name = safeName(r.title || t('Не указан'));
      const authorPart = r.author ? ' - ' + safeName(r.author).slice(0, 80) : '';
      let path = normalizePath(folder + '/' + name + authorPart + '.md');
      let i = 2;
      while (this.host.app.vault.getAbstractFileByPath(path)) {
        path = normalizePath(folder + '/' + name + authorPart + ' (' + i + ').md');
        i++;
      }
      const vars: Record<string, string> = {
        название: r.title || '',
        автор: r.author || '',
        год: '',
        источник: 'Goodreads',
        'дата добавления': r.dateAdded || new Date().toISOString().slice(0, 10),
      };
      let body = applyVars(BOOK_TEMPLATE, vars);
      body = body.replace(/^статус: план$/m, 'статус: ' + status);
      if (r.dateRead) body = body.replace(/^дата прочтения: ""$/m, 'дата прочтения: "' + r.dateRead + '"');
      const extra: string[] = [];
      if (r.pages) extra.push('страниц: ' + r.pages);
      if (r.rating) extra.push('оценка: ' + r.rating);
      if (extra.length) {
        const close = body.indexOf('\n---');
        if (close !== -1) body = body.slice(0, close) + '\n' + extra.join('\n') + body.slice(close);
      }
      await this.host.app.vault.create(path, body);
      created++;
    }
    if (created) this.host.scheduleSync();
    return created;
  }
}
