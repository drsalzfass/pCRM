import { App, Modal } from 'obsidian';
import { t } from '../../i18n';

export interface SettingsSection {
  id: string;
  title: string;
  desc: string;
  render: (containerEl: HTMLElement, rerender: () => void) => void;
}

export class SettingsSectionModal extends Modal {
  private section: SettingsSection;
  private onExit: () => void;

  constructor(app: App, section: SettingsSection, onExit: () => void) {
    super(app);
    this.section = section;
    this.onExit = onExit;
  }

  onOpen(): void {
    this.modalEl.addClass('pcrm-section-modal');
    this.rerender();
  }

  rerender(): void {
    this.contentEl.empty();

    const header = this.contentEl.createEl('div', { cls: 'pcrm-section-header' });
    const back = header.createEl('button', { cls: 'pcrm-section-back', text: '← ' + t('Назад') });
    back.addEventListener('click', () => this.close());
    header.createEl('div', { cls: 'pcrm-section-title', text: this.section.title });

    const body = this.contentEl.createEl('div', { cls: 'pcrm-section-body' });
    this.section.render(body, () => this.rerender());
  }

  onClose(): void {
    this.contentEl.empty();
    this.onExit();
  }
}

export function openSettingsSection(
  app: App,
  section: SettingsSection,
  onExit: () => void,
): void {
  new SettingsSectionModal(app, section, onExit).open();
}
