/** Оформление проводника: иконки и счётчики рабочих папок, аккордеон, виртуальная
 *  папка «Теги» и скрытие служебных папок кнопкой-глазом. Вынесено из main.ts
 *  без изменения логики; общается с плагином только через ExplorerHost. */
import { App, getAllTags, setIcon } from 'obsidian';
import { t } from '../i18n';
import type { PcrmSettings } from '../ui/views/settings';

export interface ExplorerHost {
  app: App;
  settings: PcrmSettings;
  /** Состояние свёрнутости виртуальной папки «Теги» (persist в data.json). */
  getTagsCollapsed(): boolean;
  setTagsCollapsed(v: boolean): void;
  saveAll(): Promise<void>;
  /** Открывает страницу «Заметки по тегу» на главной вьюхе. */
  openTagResults(tag: string): void;
  registerDomEvent: (
    instance: HTMLElement | Document | Window,
    type: string,
    callback: (evt: any) => any,
    options?: boolean | AddEventListenerOptions,
  ) => void;
}

export class ExplorerModule {
  private explorerObserver: MutationObserver | null = null;
  private iconTimer: number | null = null;
  private accordionBound = false;
  private tagsTimer: number | null = null;
  private tagsSignature = '';

  constructor(private host: ExplorerHost) {}

  /** Регистрирует декорирование и наблюдателей; вызывается один раз из onLayoutReady. */
  init(): void {
    this.decorateExplorer();
    this.watchExplorer();
    this.refreshServiceFolders();
  }

  /** Полная очистка: таймеры, наблюдатель и следы в DOM. */
  dispose(): void {
    if (this.iconTimer !== null) {
      window.clearTimeout(this.iconTimer);
      this.iconTimer = null;
    }
    if (this.tagsTimer !== null) {
      window.clearTimeout(this.tagsTimer);
      this.tagsTimer = null;
    }
    this.explorerObserver?.disconnect();
    this.explorerObserver = null;
    document.body.removeClass('pcrm-hide-service-folders');
    document.querySelectorAll('.pcrm-explorer-toggle').forEach((el) => el.remove());
    document.querySelectorAll('.pcrm-tags').forEach((el) => el.remove());
    document.querySelectorAll('.pcrm-folder-count').forEach((el) => el.remove());
  }

  /** Служебные папки, скрываемые кнопкой-глазом: папка шаблонов и вложений. */
  private serviceFolders(): string[] {
    return [t('_ШАБЛОНЫ'), this.host.settings.folderFiles].filter((n) => n.trim().length > 0);
  }
  // ---------- Иконки папок ----------

  /** Иконки папок в проводнике; вся графика — в styles.css.
   *  Служебные папки — без иконок.
   *  parent — привязка по полному пути (для подпапок),
   *  без parent — по имени папки на любом уровне. */
  private readonly FOLDER_ICONS: Array<{
    get: (s: PcrmSettings) => string;
    cls: string; // CSS-класс вида pcrm-folder-icon-<cls>
    parent?: (s: PcrmSettings) => string;
  }> = [
    { get: (s) => s.folderPractice, cls: 'practice' },
    { get: (s) => s.subfolderClients, cls: 'clients', parent: (s) => s.folderPractice },
    {
      get: (s) => s.subfolderConsultations,
      cls: 'consultations',
      parent: (s) => s.folderPractice,
    },
    {
      get: (s) => s.subfolderReflection,
      cls: 'reflection',
      parent: (s) => s.folderPractice,
    },
    { get: (s) => s.folderProjects, cls: 'projects' },
    { get: (s) => s.folderEncyclopedia, cls: 'encyclopedia' },
    { get: (s) => s.folderJournal, cls: 'journal' },
    { get: (s) => s.folderPurchases, cls: 'purchases' },
    { get: (s) => s.folderNotes, cls: 'notes' },
    { get: (s) => s.folderBooks, cls: 'books' },
    { get: (s) => s.folderLearning, cls: 'learning' },
    { get: (s) => s.subfolderLectures, cls: 'lectures', parent: (s) => s.folderLearning },
    { get: (s) => s.subfolderSeminars, cls: 'seminars', parent: (s) => s.folderLearning },
    { get: (s) => s.subfolderTrainings, cls: 'trainings', parent: (s) => s.folderLearning },
  ];

  /** Расставляет иконки рабочих папок в проводнике. */
  private decorateExplorer(): void {
    const leaf = this.host.app.workspace.getLeavesOfType('file-explorer')[0];
    if (!leaf) return;
    const container = leaf.view.containerEl;
    this.applyServiceFolderHiding(container);
    this.applyFolderCounts(container);
    this.ensureExplorerAccordion(container);
    this.renderTagsFolder(container);
    const iconByPath = new Map<string, string>();
    for (const item of this.FOLDER_ICONS) {
      const name = item.get(this.host.settings).trim();
      if (!name) continue;
      if (item.parent) {
        const parent = item.parent(this.host.settings).replace(/\/+$/g, '');
        if (parent) iconByPath.set(`${parent}/${name}`.toLowerCase(), item.cls);
      } else {
        // Имя без родителя: совпадение по последнему сегменту пути
        iconByPath.set('>' + name.toLowerCase(), item.cls);
      }
    }
    const titles = container.querySelectorAll<HTMLElement>('.nav-folder-title');
    titles.forEach((el) => {
      const path = (el.getAttribute('data-path') || '').toLowerCase();
      const base = '>' + (path.split('/').pop() || '');
      const cls = iconByPath.get(path) ?? iconByPath.get(base);
      let holder = el.querySelector<HTMLElement>(':scope > .pcrm-folder-icon');
      if (!this.host.settings.showFolderIcons) {
        if (holder) holder.remove(); // иконки отключены в настройках
        return;
      }
      if (!cls) {
        if (holder) holder.remove(); // папка перестала быть рабочей
        return;
      }
      if (!holder) {
        holder = el.createSpan({ cls: 'pcrm-folder-icon' });
        el.prepend(holder);
      }
      // Вид иконки целиком задаёт CSS-класс; смена типа — замена класса
      const wantCls = `pcrm-folder-icon-${cls}`;
      if (holder.dataset.pcrmIcon !== wantCls) {
        holder.dataset.pcrmIcon = wantCls;
        holder.className = `pcrm-folder-icon ${wantCls}`;
      }
    });
  }

  /** Счётчик файлов справа от имени каждой папки: суммарно по всем вложенным.
   *  Считает по данным хранилища, а не по DOM: свёрнутую папку Obsidian детей
   *  не рендерит, и DOM-подсчёт показывал ноль у свёрнутых папок. Значение
   *  перезаписывается только при изменении — наблюдатель мутаций не
   *  зацикливается на собственных правках DOM. */
  private applyFolderCounts(container: HTMLElement): void {
    if (!this.host.settings.showFolderCounts) {
      container.querySelectorAll('.pcrm-folder-count').forEach((el) => el.remove());
      return;
    }
    const prefix = new Map<string, number>();
    for (const f of this.host.app.vault.getFiles()) {
      const parts = f.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        const key = parts.slice(0, i).join('/');
        prefix.set(key, (prefix.get(key) || 0) + 1);
      }
    }
    const titles = container.querySelectorAll<HTMLElement>('.nav-folder-title');
    titles.forEach((title) => {
      const files = prefix.get(title.getAttribute('data-path') || '') || 0;
      let badge = title.querySelector<HTMLElement>(':scope > .pcrm-folder-count');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'pcrm-folder-count';
        title.appendChild(badge);
      }
      const text = String(files);
      if (badge.textContent !== text) badge.textContent = text;
    });
  }

  /** Аккордеон: при разворачивании папки остальные папки того же уровня
   *  сворачиваются. Обработчик в фазе захвата: в момент клика папка ещё
   *  свёрнута — так разворот отличим от сворачивания, а клик по уже
   *  раскрытой папке никого не трогает. Соседей сворачивает штатный API
   *  проводника setCollapsed: Obsidian сам ведёт классы свёрнутости и своё
   *  внутреннее состояние, поэтому после любой перерисовки вид совпадает с
   *  состоянием. Прямая замена классов этого не делала — Obsidian при
   *  перерисовке возвращал «свёрнутым» папкам развёрнутый вид. Снимается
   *  сам при отключении плагина (registerDomEvent). */
  private ensureExplorerAccordion(container: HTMLElement): void {
    if (this.accordionBound) return;
    this.accordionBound = true;
    const doc = container.ownerDocument ?? document;
    this.host.registerDomEvent(
      doc,
      'click',
      (evt: MouseEvent) => {
        if (evt.button !== 0) return;
        const path = evt.composedPath() as EventTarget[];
        const title = path.find(
          (n) => n instanceof HTMLElement && (n as HTMLElement).classList.contains('nav-folder-title'),
        );
        if (!(title instanceof HTMLElement)) return;
        const folder = title.closest('.nav-folder');
        if (!folder || !folder.classList.contains('is-collapsed')) return;
        // это разворот: после нативной обработки сворачиваем соседей
        window.setTimeout(() => {
          const holder = folder.parentElement;
          if (!holder) return;
          for (const sib of Array.from(holder.children)) {
            if (sib === folder || !(sib instanceof HTMLElement)) continue;
            if (!sib.classList.contains('nav-folder') || !sib.classList.contains('is-expanded')) continue;
            const sibPath =
              sib.querySelector<HTMLElement>('.nav-folder-title[data-path]')?.getAttribute('data-path') || '';
            if (this.collapseViaApi(sibPath)) continue;
            // запасной путь: классами, если API проводника недоступен
            sib.classList.remove('is-expanded');
            sib.classList.add('is-collapsed');
          }
        }, 0);
      },
      true,
    );
  }

  /** Сворачивает папку штатным API проводника; false — API недоступен. */
  private collapseViaApi(vaultPath: string): boolean {
    if (!vaultPath) return false;
    const leaf = this.host.app.workspace.getLeavesOfType('file-explorer')[0];
    const view = leaf?.view as unknown as { setCollapsed?: (p: string, collapsed: boolean) => void };
    if (!view || typeof view.setCollapsed !== 'function') return false;
    view.setCollapsed(vaultPath, true);
    return true;
  }

  scheduleIconDecorate(): void {
    if (this.iconTimer !== null) window.clearTimeout(this.iconTimer);
    this.iconTimer = window.setTimeout(() => {
      this.iconTimer = null;
      this.addExplorerButton();
      this.decorateExplorer();
      this.watchExplorer();
    }, 150);
  }

  /** Наблюдает за проводником: новые/переименованные папки получают иконки. */
  private watchExplorer(): void {
    const leaf = this.host.app.workspace.getLeavesOfType('file-explorer')[0];
    if (!leaf) return;
    this.explorerObserver?.disconnect();
    const container = leaf.view.containerEl;
    this.explorerObserver = new MutationObserver(() => this.scheduleIconDecorate());
    this.explorerObserver.observe(container, { childList: true, subtree: true });
  }

  // ---------- Виртуальная папка «Теги» ----------

  /** Пересчитывает теги и перерисовывает виртуальную папку с задержкой:
   *  400 мс — ждём, пока обновится кэш метаданных после правки файла. */
  scheduleTagsRender(): void {
    if (this.tagsTimer !== null) window.clearTimeout(this.tagsTimer);
    this.tagsTimer = window.setTimeout(() => {
      this.tagsTimer = null;
      const leaf = this.host.app.workspace.getLeavesOfType('file-explorer')[0];
      if (leaf) this.renderTagsFolder(leaf.view.containerEl);
    }, 400);
  }

  /** Собирает карту «тег → число файлов» по всем заметкам хранилища: теги
   *  берутся из кэша метаданных (frontmatter tags/tag и инлайн #теги),
   *  в одном файле тег считается один раз, регистр не учитывается. */
  private collectTags(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const f of this.host.app.vault.getMarkdownFiles()) {
      const cache = this.host.app.metadataCache.getFileCache(f);
      if (!cache) continue;
      const seen = new Set<string>();
      const tagList = getAllTags(cache) ?? [];
      for (const tag of tagList) {
        const name = tag.replace(/^#/, '').trim().toLowerCase();
        if (name) seen.add(name);
      }
      for (const name of seen) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return counts;
  }

  /** Виртуальная папка «Теги» внизу проводника — после всех реальных папок.
   *  Перерисовка только при реальном изменении списка (подпись сравнивается
   *  заранее), поэтому наблюдатель мутаций не зацикливается. */
  private renderTagsFolder(container: HTMLElement): void {
    // плашка живёт внутри прокручиваемого списка файлов: снаружи она
    // сжимает список и ломает прокрутку проводника
    const scroll =
      container.querySelector<HTMLElement>('.nav-files-container') ?? container;
    // остатки старой сборки снаружи списка убираем
    container
      .querySelectorAll<HTMLElement>(':scope > .pcrm-tags')
      .forEach((el) => el.remove());
    const existing = scroll.querySelector<HTMLElement>(':scope > .pcrm-tags');
    if (!this.host.settings.showTags) {
      existing?.remove();
      return;
    }
    const items = Array.from(this.collectTags().entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    if (items.length === 0) {
      existing?.remove();
      this.tagsSignature = '';
      return;
    }
    const sign = items.map(([n, c]) => `${n}:${c}`).join('|');
    const badge = existing?.querySelector<HTMLElement>('.pcrm-folder-count');
    // перерисовка и при смене подписи, и когда плашку убрал счётчик папок
    if (existing && sign === this.tagsSignature && badge) {
      const text = String(items.length);
      if (badge.textContent !== text) badge.textContent = text;
      return;
    }
    this.tagsSignature = sign;
    let box: HTMLElement | undefined = existing ?? undefined;
    if (!box) {
      box = scroll.createDiv({ cls: 'pcrm-tags' });
      const title = box.createEl('div', { cls: 'pcrm-tags-title' });
      title.createSpan({ cls: 'pcrm-tags-chevron' });
      title.createSpan({ cls: 'pcrm-folder-icon pcrm-folder-icon-tags' });
      title.createEl('span', { cls: 'pcrm-tags-label', text: t('Теги') });
      title.createEl('span', { cls: 'pcrm-folder-count' });
      const tagBox: HTMLElement = box;
      title.addEventListener('click', (evt: MouseEvent) => {
        if (evt.button !== 0) return;
        this.host.setTagsCollapsed(!this.host.getTagsCollapsed());
        tagBox.classList.toggle('pcrm-tags-collapsed', this.host.getTagsCollapsed());
        void this.host.saveAll();
      });
    }
    box.classList.toggle('pcrm-tags-collapsed', this.host.getTagsCollapsed());
    const countBadge = box.querySelector<HTMLElement>('.pcrm-folder-count');
    if (countBadge) countBadge.textContent = String(items.length);
    let list = box.querySelector<HTMLElement>(':scope > .pcrm-tags-list');
    if (!list) list = box.createEl('div', { cls: 'pcrm-tags-list' });
    list.replaceChildren();
    for (const [name, count] of items) {
      const item = list.createEl('div', { cls: 'pcrm-tags-item' });
      item.createEl('span', { cls: 'pcrm-tags-name', text: `#${name}` });
      item.createEl('span', { cls: 'pcrm-folder-count', text: String(count) });
      item.addEventListener('click', () => this.host.openTagResults(name));
    }
    // держим плашку последним элементом прокручиваемого списка; перенос
    // только при реальном изменении порядка — наблюдатель не зациклится
    if (box !== scroll.lastElementChild) scroll.appendChild(box);
  }

  /** Переводит иконки заново — вызывается из настроек при смене имён папок. */
  refreshFolderIcons(): void {
    this.decorateExplorer();
    this.scheduleTagsRender();
  }

  // ---------- Служебные папки в проводнике ----------

  /** Добавляет кнопку скрытия/показа служебных папок в шапку проводника. */
  private addExplorerButton(): void {
    if (!this.host.settings.showServiceFolderButton) {
      // переключатель выключен: кнопки не добавляем, существующие удаляем
      document.querySelectorAll('.pcrm-explorer-toggle').forEach((el) => el.remove());
      return;
    }
    for (const leaf of this.host.app.workspace.getLeavesOfType('file-explorer')) {
      const view = leaf.view as unknown as { containerEl?: HTMLElement };
      const actions = view.containerEl?.querySelector<HTMLElement>(
        '.nav-action-buttons, .nav-buttons-container',
      );
      if (!actions || actions.querySelector('.pcrm-explorer-toggle')) continue;
      const btn = actions.createDiv('clickable-icon nav-action-button pcrm-explorer-toggle');
      btn.addEventListener('click', () => this.toggleServiceFolders());
      this.updateExplorerButtons();
    }
  }

  /** Переключает видимость служебных папок и запоминает состояние. */
  private toggleServiceFolders(): void {
    this.host.settings.hideServiceFolders = !this.host.settings.hideServiceFolders;
    void this.host.saveAll();
    this.refreshServiceFolders();
  }

  /** Применяет переключатель: класс на body, пометка папок и иконки кнопок. */
  refreshServiceFolders(): void {
    document.body.toggleClass('pcrm-hide-service-folders', this.host.settings.hideServiceFolders);
    this.addExplorerButton();
    this.decorateExplorer();
    this.updateExplorerButtons();
  }

  /** Ставит иконку, подпись и подсветку на все кнопки в открытых проводниках. */
  private updateExplorerButtons(): void {
    const icon = this.host.settings.hideServiceFolders ? 'eye-off' : 'eye';
    const key = this.host.settings.hideServiceFolders
      ? 'Показать служебные папки'
      : 'Скрыть служебные папки';
    document.querySelectorAll<HTMLElement>('.pcrm-explorer-toggle').forEach((btn) => {
      setIcon(btn, icon);
      btn.setAttribute('aria-label', t(key));
      btn.toggleClass('pcrm-toggle-active', this.host.settings.hideServiceFolders);
    });
  }

  /** Помечает служебные папки классом; саму видимость управляет CSS. */
  private applyServiceFolderHiding(container: HTMLElement): void {
    const names = new Set(this.serviceFolders().map((n) => n.toLowerCase()));
    container.querySelectorAll<HTMLElement>('.nav-folder-title[data-path]').forEach((el) => {
      const item = (el.closest('.tree-item') ?? el.closest('.nav-folder')) as HTMLElement | null;
      const target = item ?? el;
      target.toggleClass(
        'pcrm-service-folder',
        names.has((el.getAttribute('data-path') || '').toLowerCase()),
      );
    });
  }
}
