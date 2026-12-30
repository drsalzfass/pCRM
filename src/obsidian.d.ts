// Временная заглушка типов Obsidian для офлайн-сборки.
// Автоматически удаляется build.sh, когда установлен официальный пакет
// obsidian (npm install). Подписи выверены по официальному obsidian.d.ts.
declare module 'obsidian' {
  export const moment: any;

  export function setIcon(parent: HTMLElement, iconId: string): void;
  export function normalizePath(path: string): string;
  export function requestUrl(options: Record<string, unknown>): Promise<any>;
  export function getAllTags(cache: unknown): string[];

  export interface FileStats {
    ctime: number;
    mtime: number;
    size: number;
  }

  export class TAbstractFile {
    name: string;
    path: string;
    parent: TFolder | null;
    [key: string]: any;
  }

  export class TFile extends TAbstractFile {
    basename: string;
    extension: string;
    stat: FileStats;
  }

  export class TFolder extends TAbstractFile {
    children: TAbstractFile[];
    isRoot(): boolean;
  }

  export class Vault {
    adapter: any;
    getAbstractFileByPath(path: string): TAbstractFile | null;
    getFiles(): TFile[];
    getMarkdownFiles(): TFile[];
    getRoot(): TFolder;
    read(file: TAbstractFile): Promise<string>;
    cachedRead(file: TFile): Promise<string>;
    readBinary(file: TAbstractFile): Promise<ArrayBuffer>;
    create(path: string, data: string): Promise<TFile>;
    createBinary(path: string, data: ArrayBuffer): Promise<TFile>;
    modify(file: TAbstractFile, data: string): Promise<void>;
    process(file: TAbstractFile, fn: (data: string) => string): Promise<void>;
    delete(file: TAbstractFile, force?: boolean): Promise<void>;
    createFolder(path: string): Promise<TFolder>;
    on(name: string, cb: (...args: any[]) => any): any;
    [key: string]: any;
  }

  export class Workspace {
    getLeaf(type?: string | boolean): WorkspaceLeaf;
    getLeavesOfType(type: string): WorkspaceLeaf[];
  iterateAllLeaves(cb: (leaf: WorkspaceLeaf) => void): void;
    getActiveFile(): TFile | null;
    getActiveViewOfType<T extends ItemView>(type: { new (leaf: WorkspaceLeaf): T }): T | null;
    detachLeavesOfType(type: string): void;
    on(name: string, cb: (...args: any[]) => any): any;
    onLayoutReady(cb: () => any): void;
    [key: string]: any;
  }

  export class MetadataCache {
    getFileCache(file: TFile): CachedMetadata | null;
    getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
    on(name: string, cb: (...args: any[]) => any): any;
    [key: string]: any;
  }

  export interface CachedMetadata {
    frontmatter?: Record<string, unknown>;
    tags?: Array<{ tag: string; position: unknown }>;
    [key: string]: any;
  }

  export class WorkspaceLeaf {
    view: View;
    setViewState(state: unknown, e?: unknown): Promise<void>;
    openFile(file: TFile, options?: unknown): Promise<any>;
    open(view: any): Promise<any>;
    [key: string]: any;
  }

  export class Component {
    onload?(): any;
    onunload?(): any;
    [key: string]: any;
  }

  export class View extends Component {
    constructor(leaf: WorkspaceLeaf);
    leaf: WorkspaceLeaf;
    app: App;
    contentEl: HTMLElement;
    containerEl: HTMLElement;
    getViewType(): string;
  file?: TFile | null;
    getDisplayText(): string;
    getIcon?(): string;
    [key: string]: any;
  }

  export class ItemView extends View {}

  export class App {
    vault: Vault;
    workspace: Workspace;
    metadataCache: MetadataCache;
    fileManager: any;
    [key: string]: any;
  }

  export class Notice {
    constructor(message: string | DocumentFragment, timeoutMs?: number);
    setMessage(message: string | DocumentFragment): this;
    hide(): void;
  }

  export class Menu {
    addItem(cb: (item: any) => any): this;
    addSeparator(): this;
    showAtMouseEvent(evt: MouseEvent): void;
    [key: string]: any;
  }

  export class Modal {
    app: App;
    contentEl: HTMLElement;
    titleEl: HTMLElement;
    modalEl: HTMLElement;
    shouldRestoreSelection: boolean;
    constructor(app: App);
    open(): void;
    close(): void;
    onOpen(): void;
    onClose(): void;
    [key: string]: any;
  }

  export class FuzzySuggestModal<T> extends Modal {
    constructor(app: App);
    getItems(): T[];
    getItemText(item: T): string;
    onChooseItem(item: T, evt: MouseEvent | KeyboardEvent): void;
    setPlaceholder(text: string): this;
    [key: string]: any;
  }


  export class TextComponent {
    inputEl: HTMLInputElement;
    constructor(container: HTMLElement);
    setValue(value: string): this;
    getValue(): string;
    setPlaceholder(text: string): this;
    onChange(cb: (value: string) => any): this;
    onChanged(cb: (value: string) => any): this;
    [key: string]: any;
  }

  export class TextAreaComponent {
    inputEl: HTMLTextAreaElement;
    constructor(container: HTMLElement);
    setValue(value: string): this;
    getValue(): string;
    setPlaceholder(text: string): this;
    onChange(cb: (value: string) => any): this;
    [key: string]: any;
  }

  export class ToggleComponent {
    toggleEl: HTMLInputElement;
    constructor(container: HTMLElement);
    setValue(value: boolean): this;
    getValue(): boolean;
    onChange(cb: (value: boolean) => any): this;
    [key: string]: any;
  }

  export class DropdownComponent {
    selectEl: HTMLSelectElement;
    constructor(container: HTMLElement);
    addOption(value: string, display: string): this;
    addOptions(options: Record<string, string>): this;
    setValue(value: string): this;
    getValue(): string;
    onChange(cb: (value: string) => any): this;
    [key: string]: any;
  }

  export class ButtonComponent {
    buttonEl: HTMLButtonElement;
    constructor(container: HTMLElement);
    setButtonText(text: string): this;
    setIcon(icon: string): this;
    setCta(): this;
    setWarning(): this;
    setDisabled(disabled: boolean): this;
    setTooltip(tooltip: string): this;
    onClick(cb: (evt: MouseEvent) => any): this;
    [key: string]: any;
  }

  export class SearchComponent {
    inputEl: HTMLInputElement;
    constructor(container: HTMLElement);
    setValue(value: string): this;
    getValue(): string;
    setPlaceholder(text: string): this;
    onChange(cb: (value: string) => any): this;
    [key: string]: any;
  }

  export class SliderComponent {
    sliderEl: HTMLInputElement;
    constructor(container: HTMLElement);
    setValue(value: number): this;
    getValue(): number;
    setLimits(min: number, max: number, step: number): this;
    setDynamicTooltip(cb?: (value: number) => string): this;
    onChange(cb: (value: number) => any): this;
    [key: string]: any;
  }

  export class ExtraButtonComponent {
    extraSettingsEl: HTMLElement;
    constructor(container: HTMLElement);
    setIcon(icon: string): this;
    setTooltip(tooltip: string): this;
    onClick(cb: (evt: MouseEvent) => any): this;
    [key: string]: any;
  }

  export class Setting {
    constructor(container: HTMLElement);
    setName(name: string | DocumentFragment): this;
    setDesc(desc: string | DocumentFragment): this;
    setClass(cls: string): this;
    setTooltip(tooltip: string | HTMLElement): this;
    addText(cb: (c: TextComponent) => any): this;
    addTextArea(cb: (c: TextAreaComponent) => any): this;
    addToggle(cb: (c: ToggleComponent) => any): this;
    addDropdown(cb: (c: DropdownComponent) => any): this;
    addButton(cb: (c: ButtonComponent) => any): this;
    addExtraButton(cb: (c: ExtraButtonComponent) => any): this;
    addSearch(cb: (c: SearchComponent) => any): this;
    addSlider(cb: (c: SliderComponent) => any): this;
    addMomentFormat(cb: (c: TextComponent) => any): this;
    [key: string]: any;
  }

  export class Plugin {
    app: App;
    manifest: { id: string; name: string; version: string; [k: string]: any };
    data: any;
    addCommand(cmd: { id: string; name: string; callback?: () => any; hotkeys?: unknown[]; [k: string]: any }): any;
    addRibbonIcon(icon: string, title: string, cb: (evt: MouseEvent) => any): HTMLElement;
    addSettingTab(tab: PluginSettingTab): void;
    registerView(type: string, ctor: (leaf: WorkspaceLeaf) => View): void;
    registerDomEvent(el: unknown, type: string, cb: (...args: any[]) => any, options?: unknown): void;
    registerEvent(ref: unknown): void;
    registerInterval(id: number): number;
    loadData(): Promise<any>;
    saveData(data: any): Promise<void>;
    [key: string]: any;
  }

  export class PluginSettingTab {
    app: App;
    plugin: unknown;
    containerEl: HTMLElement;
    constructor(app: App, plugin: unknown);
    display(): void;
    hide(): void;
    [key: string]: any;
  }
}

interface Element {
  createDiv(className?: string, opts?: { cls?: string; text?: string; attr?: Record<string, string>; title?: string }): HTMLDivElement;
  createDiv(opts: { cls?: string; text?: string; attr?: Record<string, string>; title?: string }): HTMLDivElement;
  createSpan(className?: string, opts?: { cls?: string; text?: string; attr?: Record<string, string>; title?: string }): HTMLSpanElement;
  createSpan(opts: { cls?: string; text?: string; attr?: Record<string, string>; title?: string }): HTMLSpanElement;
  createEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    opts?: { cls?: string; text?: string; attr?: Record<string, string>; type?: string; placeholder?: string; value?: string; href?: string; title?: string },
  ): HTMLElementTagNameMap[K];
  empty(): void;
  addClass(...classes: string[]): void;
  removeClass(...classes: string[]): void;
  toggleClass(cls: string, value: boolean): void;
  hasClass(cls: string): boolean;
  setText(text: string | DocumentFragment): void;
  appendText(text: string): void;
  setAttr(qualifiedName: string, value: string | number | boolean): void;
  setAttrs(attrs: Record<string, string | number | boolean>): void;
  getAttr(qualifiedName: string): string | null;
  toggle(show?: boolean): void;
  show(): void;
  hide(): void;
  detach(): void;
  onClickEvent(cb: (evt: MouseEvent) => any): void;
}
