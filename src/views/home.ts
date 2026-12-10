import {
  ItemView,
  Notice,
  TFile,
  TFolder,
  WorkspaceLeaf,
  moment,
  setIcon,
} from 'obsidian';
import { VIEW_TYPE_PCRM_HOME } from '../constants';
import { t } from '../i18n';
import { ClientPickerModal } from '../modals';
import type PcrmPlugin from '../main';

export class HomeView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: PcrmPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_PCRM_HOME;
  }

  getDisplayText(): string {
    return t('Главная');
  }

  getIcon(): string {
    return 'layout-dashboard';
  }

  async onOpen(): Promise<void> {
    await this.render();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  private async render(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('pcrm-home');

    const h = moment().hour();
    const greeting =
      h < 12 ? t('Доброе утро') : h < 18 ? t('Добрый день') : t('Добрый вечер');
    root.createDiv({ cls: 'pcrm-home-greeting', text: greeting });
    root.createDiv({
      cls: 'pcrm-home-sub',
      text: t('Частная практика — всё в одном месте'),
    });

    const actions = [
      {
        icon: 'file-plus',
        label: t('Новая консультация'),
        run: () => void this.plugin.createConsultation(),
      },
      {
        icon: 'users',
        label: t('Клиенты'),
        run: () =>
          new ClientPickerModal(this.app, this.plugin, (file) => {
            const leaf = this.app.workspace.getLeaf('tab');
            if (leaf) void leaf.openFile(file);
          }).open(),
      },
      {
        icon: 'calendar',
        label: t('Календарь'),
        run: () => {
          if (!this.plugin.settings.useCalendar) {
            new Notice(t('Календарь отключён в настройках'));
            return;
          }
          void this.plugin.activateCalendarView();
        },
      },
      {
        icon: 'notebook-pen',
        label: t('Ежедневник'),
        run: () => void this.plugin.openDailyNote(moment().format('YYYY-MM-DD')),
      },
      {
        icon: 'refresh-cw',
        label: t('Синхронизировать сейчас'),
        run: () => void this.plugin.syncNow(true),
      },
    ];

    const grid = root.createDiv({ cls: 'pcrm-home-actions' });
    for (const a of actions) {
      const el = grid.createDiv({ cls: 'pcrm-home-action' });
      setIcon(el.createSpan({ cls: 'pcrm-home-action-icon' }), a.icon);
      el.createSpan({ cls: 'pcrm-home-action-label', text: a.label });
      el.addEventListener('click', a.run);
    }

    // статистика
    const clientsDir = this.app.vault.getAbstractFileByPath(
      `${this.plugin.settings.folderPractice}/Клиенты`,
    );
    let clientCount = 0;
    if (clientsDir instanceof TFolder) {
      clientCount = clientsDir.children.filter((c) => c instanceof TFile).length;
    }
    const consDir = this.app.vault.getAbstractFileByPath(
      `${this.plugin.settings.folderPractice}/Консультации`,
    );
    const monthPrefix = moment().format('YYYY-MM');
    let consCount = 0;
    if (consDir instanceof TFolder) {
      consCount = consDir.children.filter(
        (c) => c instanceof TFile && c.basename.startsWith(monthPrefix),
      ).length;
    }
    const last = this.plugin.lastSyncAt
      ? moment(this.plugin.lastSyncAt).format('DD.MM HH:mm')
      : t('ещё не было');

    const stats = root.createDiv({ cls: 'pcrm-home-stats' });
    stats.createSpan().setText(`${t('Клиентов')}: ${clientCount}`);
    stats.createSpan().setText(`${t('Консультаций за месяц')}: ${consCount}`);
    stats.createSpan().setText(`${t('Последняя синхронизация')}: ${last}`);
  }
}

// ---------- Календарь ----------
