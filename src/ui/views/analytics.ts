// pCRM analytics view — окно аналитики практики
import { ItemView, WorkspaceLeaf } from "obsidian";
import { VIEW_TYPE_PCRM_ANALYTICS } from "../../constants";
import type PcrmPlugin from "../../main";
import { t } from "../../i18n";
import { Aggregate, StaleClient, OverloadStats,
  lastNMonths, monthLabel, aggregateConsultations, staleClients, overloadStats,
  formatMoney, formatCompact } from "../../analytics/collect";
import { gatherConsultations, reflectionByMonth } from "../../analytics/gather";

export class AnalyticsView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: PcrmPlugin) { super(leaf); }

  getViewType(): string { return VIEW_TYPE_PCRM_ANALYTICS; }
  getDisplayText(): string { return t("Аналитика"); }
  getIcon(): string { return "bar-chart-3"; }

  async onOpen(): Promise<void> {
    const now = new Date();
    const s = this.plugin.settings;
    const records = gatherConsultations({
      vault: this.app.vault, metadata: this.app.metadataCache,
      consultDir: `${s.folderPractice}/${s.subfolderConsultations}`
    });
    const agg = aggregateConsultations(records, now);
    const stale = staleClients(records, now, s.analyticsStaleDays);
    const load = overloadStats(records, s.analyticsLoadLimit);
    const months = lastNMonths(12, now);
    const refl = reflectionByMonth(this.app.vault.getMarkdownFiles(),
      `${s.folderPractice}/${s.subfolderReflection}`, months);

    const root = this.contentEl;
    root.empty();
    root.addClass("pcrm-analytics");
    root.createEl("h2", { text: t("Аналитика") });

    const summary = root.createDiv({ cls: "pcrm-analytics-summary" });
    const delta = agg.thisMonth - agg.prevMonth;
    const cards = [
      { label: t("Всего консультаций"), value: String(agg.total), cls: "", sub: "" },
      { label: t("За месяц"), value: String(agg.thisMonth),
        cls: delta >= 0 ? "pcrm-up" : "pcrm-down",
        sub: `${delta > 0 ? "+" : ""}${delta} ${t("к прошлому месяцу")}` },
      { label: t("Доход за месяц"), value: formatMoney(agg.incomeThisMonth),
        cls: agg.incomeThisMonth >= agg.incomePrevMonth ? "pcrm-up" : "pcrm-down",
        sub: agg.incomePrevMonth > 0
          ? `${agg.incomeThisMonth >= agg.incomePrevMonth ? "+" : "−"}${formatCompact(Math.abs(agg.incomeThisMonth - agg.incomePrevMonth))} ${t("к прошлому месяцу")}`
          : "" },
      { label: t("Активных клиентов"), value: String(agg.topClients.length), cls: "", sub: "" },
      { label: t("Эпизодов рефлексии"),
        value: String([...refl.values()].reduce((a, b) => a + b, 0)), cls: "", sub: "" }
    ];
    for (const c of cards) {
      const card = summary.createDiv({ cls: "pcrm-analytics-card " + c.cls });
      card.createEl("div", { cls: "pcrm-analytics-card-label", text: c.label });
      card.createEl("div", { cls: "pcrm-analytics-card-value", text: c.value });
      if (c.sub) card.createEl("div", { cls: "pcrm-analytics-card-sub", text: c.sub });
    }

    const secDyn = root.createDiv({ cls: "pcrm-analytics-section" });
    secDyn.createEl("h3", { text: t("Динамика за 12 месяцев") });
    const bars = secDyn.createDiv({ cls: "pcrm-analytics-bars" });
    const maxCount = Math.max(1, ...agg.months.map(m => m.count));
    for (const m of agg.months) {
      const col = bars.createDiv({ cls: "pcrm-analytics-bar-col" });
      col.setAttribute("title", `${m.label}: ${m.count}`);
      col.createDiv({ cls: "pcrm-analytics-bar" })
        .style.height = `${Math.round((m.count / maxCount) * 100)}%`;
      col.createDiv({ cls: "pcrm-analytics-bar-label", text: m.label });
      col.createDiv({ cls: "pcrm-analytics-bar-value", text: String(m.count) });
    }

    if (agg.incomeTotal > 0) {
      const secI = root.createDiv({ cls: "pcrm-analytics-section" });
      secI.createEl("h3", { text: t("Доход: за 12 месяцев") });
      const barsI = secI.createDiv({ cls: "pcrm-analytics-bars pcrm-analytics-bars-income" });
      const maxIncome = Math.max(1, ...agg.months.map(m => m.income));
      for (const m of agg.months) {
        const col = barsI.createDiv({ cls: "pcrm-analytics-bar-col" });
        col.setAttribute("title", `${m.label}: ${formatMoney(m.income)}`);
        col.createDiv({ cls: "pcrm-analytics-bar pcrm-analytics-bar-income" })
          .style.height = `${Math.round((m.income / maxIncome) * 100)}%`;
        col.createDiv({ cls: "pcrm-analytics-bar-label", text: m.label });
        col.createDiv({ cls: "pcrm-analytics-bar-value", text: formatCompact(m.income) });
      }
      secI.createDiv({ cls: "pcrm-analytics-income-total",
        text: `${t("Итого")}: ${formatMoney(agg.incomeTotal)}` });
    } else {
      const secI = root.createDiv({ cls: "pcrm-analytics-section pcrm-analytics-income-hint" });
      secI.createEl("h3", { text: t("Доход: за 12 месяцев") });
      secI.createDiv({ cls: "pcrm-analytics-income-hint-text",
        text: t("Укажите стоимость консультации в заметках — и здесь появится доход") });
    }

    if (agg.types.length) {
      const secT = root.createDiv({ cls: "pcrm-analytics-section" });
      secT.createEl("h3", { text: t("Типы консультаций") });
      for (const tp of agg.types) {
        const row = secT.createDiv({ cls: "pcrm-analytics-type-row" });
        row.createDiv({ cls: "pcrm-analytics-type-label", text: tp.type })
          .setAttribute("title", `${tp.type}: ${tp.count} (${tp.pct}%)`);
        row.createDiv({ cls: "pcrm-analytics-type-track" })
          .createDiv({ cls: "pcrm-analytics-type-fill" }).style.width = `${tp.pct}%`;
        row.createDiv({ cls: "pcrm-analytics-type-pct", text: `${tp.pct}%` });
      }
    }

    if (agg.topClients.length) {
      const secC = root.createDiv({ cls: "pcrm-analytics-section" });
      secC.createEl("h3", { text: t("По клиентам") });
      for (const c of agg.topClients) {
        const row = secC.createDiv({ cls: "pcrm-analytics-client-row" });
        row.createSpan({ text: c.client });
        row.createSpan({ cls: "pcrm-analytics-client-meta",
          text: `${c.count} ${t("сессий")} · ${t("последняя")}: ${c.lastDate || "—"}` });
        row.onClickEvent(() => this.plugin.openClient(c.client));
      }
    }

    if (stale.length) {
      const secS = root.createDiv({ cls: "pcrm-analytics-section pcrm-analytics-stale" });
      secS.createEl("h3", { text: t("Давно не были на связи") });
      secS.createDiv({ cls: "pcrm-analytics-stale-sub",
        text: t("Порог: {d} дней").replace("{d}", String(s.analyticsStaleDays)) });
      for (const c of stale) {
        const row = secS.createDiv({ cls: "pcrm-analytics-client-row pcrm-stale-row" });
        row.createSpan({ text: c.client });
        row.createSpan({ cls: "pcrm-analytics-client-meta pcrm-stale-days",
          text: `${t("последняя")}: ${c.lastDate || "—"} · ${c.days} ${t("дн.")}` });
        row.onClickEvent(() => this.plugin.openClient(c.client));
      }
    }

    if (load.overLimit.length || load.peakDay) {
      const secL = root.createDiv({ cls: "pcrm-analytics-section pcrm-analytics-load" });
      secL.createEl("h3", { text: t("Нагрузка") });
      if (load.peakDay)
        secL.createDiv({ cls: "pcrm-analytics-load-peak",
          text: `${t("Пик")}: ${load.peakDay.date} — ${load.peakDay.count}` });
      if (load.overLimit.length) {
        secL.createDiv({ cls: "pcrm-analytics-load-sub",
          text: t("Дни, где сессий больше лимита ({n})").replace("{n}", String(s.analyticsLoadLimit)) + ":" });
        for (const d of load.overLimit)
          secL.createDiv({ cls: "pcrm-analytics-load-row", text: `${d.date} — ${d.count}` });
      }
    }

    const reflTotal = [...refl.values()].reduce((a, b) => a + b, 0);
    if (reflTotal) {
      const secR = root.createDiv({ cls: "pcrm-analytics-section" });
      secR.createEl("h3", { text: t("Рефлексия") });
      const barsR = secR.createDiv({ cls: "pcrm-analytics-bars pcrm-analytics-bars-sm" });
      const maxR = Math.max(1, ...refl.values());
      for (const k of months) {
        const col = barsR.createDiv({ cls: "pcrm-analytics-bar-col" });
        col.setAttribute("title", `${monthLabel(k)}: ${refl.get(k) ?? 0}`);
        col.createDiv({ cls: "pcrm-analytics-bar" })
          .style.height = `${Math.round(((refl.get(k) ?? 0) / maxR) * 100)}%`;
        col.createDiv({ cls: "pcrm-analytics-bar-label", text: monthLabel(k) });
      }
    }
  }

  async onClose(): Promise<void> { /* нечего освобождать */ }
}
