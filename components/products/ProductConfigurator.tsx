"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CPQ_CURRENCIES, validateCpqConfiguration, type CpqDefinition, type CpqCurrency, type CpqSelection, type CpqIssue } from "@/lib/cpq-configuration";
import { readInquiryList, writeInquiryList } from "@/lib/inquiry-list";
import { trackConsentedEvent } from "@/lib/traffic-client";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { optionAvailability } from "@/lib/cpq-option-ui";
import { Button, buttonClass } from "@/components/ui/button";

type Estimate = { key: string; refresh: number; total: string | null; currency: string | null };

function issueText(issue: CpqIssue, def: CpqDefinition, english: boolean) {
  if (english) {
    const group = def.groups.find(g => g.key === issue.key);
    if (issue.code === "GROUP_SELECTION_RANGE" && group?.maxSelections === 1) return `${group.label}: choose one option. To switch, deselect the current option first.`;
    return issue.message;
  }
  const option = def.options.find(o => o.key === issue.key);
  const related = def.options.find(o => o.key === issue.relatedKey);
  const group = def.groups.find(g => g.key === issue.key);
  switch (issue.code) {
    case "QUANTITY_RANGE": return `采购数量须为 ${def.minQuantity}–${def.maxQuantity} 的整数。`;
    case "SELECTION_LIMIT": return "选配项目数量超过限制。";
    case "GROUP_SELECTION_RANGE": return group ? `${group.label}：请选择 ${group.minSelections}–${group.maxSelections} 个不同选项。` : "请检查选配组数量。";
    case "OPTION_RANGE": return option ? `${option.label}：每台数量须为 ${option.minUnits}–${option.maxUnits}。` : "请检查配件数量。";
    case "REQUIRES": return `${option?.label ?? issue.key} 需要同时选择 ${related?.label ?? issue.relatedKey}。`;
    case "EXCLUDES": return `${option?.label ?? issue.key} 与 ${related?.label ?? issue.relatedKey} 不可同时选择。`;
    default: return "当前配置无效，请检查选项或联系团队。";
  }
}

export default function ProductConfigurator({ id, model, name }: { id: string; model: string; name: string }) {
  const { locale } = useLanguage();
  const english = locale === "en";
  const l = (en: string, zh: string) => english ? en : zh;
  const [def, setDef] = useState<CpqDefinition | null>(null);
  const [selections, setSelections] = useState<CpqSelection[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [currency, setCurrency] = useState<CpqCurrency>("USD");
  const [notice, setNotice] = useState<"saved" | "failed" | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [docked, setDocked] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const previousTotal = useRef<{ key: string; total: string; currency: string } | null>(null);
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const observer = new IntersectionObserver(entries => setDocked(entries.some(entry => entry.isIntersecting)), { threshold: 0 });
    observer.observe(section);
    return () => observer.disconnect();
  }, [def]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/cpq/${id}`, { cache: "no-store", signal: controller.signal })
      .then(async r => r.ok ? (await r.json()).configuration : null)
      .then((data: CpqDefinition | null) => {
        if (!controller.signal.aborted && data) { setDef(data); setQuantity(data.minQuantity); }
      }).catch(() => {});
    return () => controller.abort();
  }, [id]);
  const issues = def ? validateCpqConfiguration(def, selections, quantity) : [];
  const configuration = def ? { configurationId: def.id, currency, selections } : null;
  const requestKey = configuration ? JSON.stringify({ quantity, configuration }) : "";
  const valid = !!def && issues.length === 0;
  // Debounced public estimate; no customer ID, prices, or totals are submitted by the browser.
  // Invalidate old responses when options, quantity, currency, or explicit refresh changes.
  useEffect(() => {
    if (!valid || !requestKey) return;
    const controller = new AbortController();
    let feedbackTimer: number | undefined;
    const timer = window.setTimeout(async () => {
      let total: string | null = null;
      let code: string | null = null;
      try {
        const response = await fetch(`/api/cpq/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: requestKey, signal: controller.signal });
        const data = await response.json();
        if (response.ok && typeof data.price?.total === "string" && /^\d+\.\d{2}$/.test(data.price.total) && CPQ_CURRENCIES.includes(data.price.currency)) {
          total = data.price.total;
          code = data.price.currency;
        }
      } catch { /* A quotation remains available when indicative pricing is not. */ }
      if (!controller.signal.aborted) {
        const prior = previousTotal.current;
        const changed = !!(total && code && prior && prior.key !== requestKey && prior.currency === code && prior.total !== total);
        setEstimate({ key: requestKey, refresh, total, currency: code });
        setFeedback(changed);
        if (total && code) previousTotal.current = { key: requestKey, total, currency: code };
        if (changed) feedbackTimer = window.setTimeout(() => setFeedback(false), 1500);
      }
    }, 750);
    return () => { window.clearTimeout(timer); window.clearTimeout(feedbackTimer); controller.abort(); };
  }, [id, requestKey, valid, refresh]);
  if (!def || !configuration) return null;
  const current = estimate?.key === requestKey && estimate.refresh === refresh ? estimate : null;
  const toggle = (option: CpqDefinition["options"][number], checked: boolean) => {
    setNotice(null);
    setEstimate(null);
    setSelections(current => checked ? [...current.filter(s => s.key !== option.key), { key: option.key, units: option.minUnits }] : current.filter(s => s.key !== option.key));
  };
  function add() {
    if (!valid || !configuration || !def) return;
    const items = readInquiryList();
    const previous = items.find(x => x.productId === id);
    const next = { productId: id, product: model, name, quantity, requirements: previous?.requirements ?? "", configuration, configurationSummary: selections.map(s => `${def.options.find(o => o.key === s.key)?.label ?? s.key} × ${s.units}`) };
    const saved = writeInquiryList(previous ? items.map(x => x.productId === id ? next : x) : [...items, next]);
    setNotice(saved ? "saved" : "failed");
    if (saved && (!previous || JSON.stringify(previous.configuration) !== JSON.stringify(configuration) || previous.quantity !== quantity)) trackConsentedEvent("rfq_list", "/products");
  }
  return <section ref={sectionRef} data-docked={docked} data-expanded={expanded} id="product-configuration" className="gr-cpq" aria-label={l("Product configuration", "产品配置")}>
    <div className="gr-cpq-header"><p className="gr-kicker">{l("Configuration & quotation", "配置与报价")}</p><h2>{l("Configure your product", "配置产品")}</h2><p>{l("Choose compatible options and your purchase quantity. Save the configuration to request a formal quotation.", "选择兼容的选配件和采购数量，将配置加入询价清单后申请正式报价。")}</p></div>
    <div className="gr-cpq-grid">
      <div className="gr-cpq-fields">
        {def.groups.map(group => <fieldset key={group.key} className="gr-card gr-cpq-fieldset">
          <legend>{group.label} ({group.minSelections}–{group.maxSelections})</legend>
          {def.options.filter(o => o.groupKey === group.key).map(o => {
            const chosen = selections.find(s => s.key === o.key);
            const availability = optionAvailability(def, selections, o.key, quantity);
            const blocked = !chosen && availability.reasons.length > 0;
            const reasonId = `cpq-${id}-${o.key}-reason`;
            return <div key={o.key} data-selected={!!chosen} data-blocked={blocked} className="gr-cpq-option">
              <label><input type="checkbox" checked={!!chosen} disabled={blocked} aria-describedby={blocked ? reasonId : undefined} title={blocked ? availability.reasons.map(r => issueText(r, def, english)).join("; ") : undefined} onChange={e => toggle(o, e.target.checked)} /><span>{o.label}</span></label>
              {chosen && <span className="gr-cpq-selected" aria-hidden="true"><span className="gr-status-dot" />{l("SELECTED", "已选")}</span>}
              {chosen && o.minUnits !== o.maxUnits && <label>{l("Units per product", "每台数量")}<input aria-label={`${o.label} ${l("units", "数量")}`} type="number" min={o.minUnits} max={o.maxUnits} value={chosen.units} onChange={e => { setNotice(null); setEstimate(null); setSelections(v => v.map(s => s.key === o.key ? { ...s, units: Number(e.target.value) } : s)); }} /></label>}
              <div className="gr-cpq-option-details">
                {blocked && <div id={reasonId} className="gr-cpq-reason">{availability.reasons.map((reason, index) => <p key={index}>{issueText(reason, def, english)}</p>)}</div>}
                <p>{l("LEAD TIME: TBD ON RFQ", "交期：询价后确认")} · {l("MASS DELTA: N/A", "重量增量：暂无数据")}</p>
                {blocked && availability.bundle && <Button variant="outline" onClick={() => { setSelections(availability.bundle!); setEstimate(null); setNotice(null); }}>{l("Select with required options", "同时选择所需配件")}</Button>}
              </div>
            </div>;
          })}
        </fieldset>)}
        <div className="gr-card gr-cpq-inputs">
          <label>{l("Purchase quantity", "采购数量")}<input type="number" min={def.minQuantity} max={def.maxQuantity} value={quantity} onChange={e => { setQuantity(Number(e.target.value)); setEstimate(null); setNotice(null); }} /></label>
          <label>{l("Currency", "币种")}<select value={currency} onChange={e => { setCurrency(e.target.value as CpqCurrency); setEstimate(null); setNotice(null); }}>{CPQ_CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        </div>
      </div>
      <aside className="gr-card gr-cpq-summary">
        <button type="button" className="gr-cpq-tablet-toggle" aria-controls={`cpq-summary-${id}`} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}><span>{l("Pricing summary", "核价清单")} · {current?.total ? `${current.currency} ${current.total}` : l("Request a quote", "申请报价")}</span><span className="gr-cpq-toggle-action">{expanded ? l("Close details", "收起明细") : l("Configure / Quote", "配置 / 报价")} <span aria-hidden="true">{expanded ? "−" : "+"}</span></span></button>
        <div id={`cpq-summary-${id}`} className="gr-cpq-summary-content">
        <h3>{l("Selected options", "已选配置")}</h3><p className="gr-cpq-model">{model} · {quantity} {l("units", "台")}</p>
        {selections.length === 0 ? <p className="gr-cpq-price-note" style={{ paddingBlock: 16 }}>{l("No options selected", "未选择选项")}</p> : <ul>{selections.map(s => <li key={s.key}><span>{def.options.find(o => o.key === s.key)?.label ?? s.key}</span><span>× {s.units}</span></li>)}</ul>}
        {issues.length > 0 ? <div role="status" className="gr-cpq-issues"><span className="gr-status-dot" data-state="conflict" aria-hidden="true" />{issues.map((issue, i) => <p key={i}>{issueText(issue, def, english)}</p>)}</div> : <p role="status" className="gr-cpq-valid"><span className="gr-status-dot" aria-hidden="true" />{l("Configuration is compatible.", "配置兼容。")}</p>}
        <div className="gr-cpq-price" aria-live="polite">
          <div className="gr-cpq-price-value">{valid ? current ? <p className="gr-cpq-price-output">{current.total ? `${l("Estimated total", "预估总价")} ${current.currency} ${current.total}` : l("Request a quotation for current pricing.", "请提交询价获取当前价格。")}</p> : <p className="gr-cpq-price-note">{l("Checking indicative price…", "正在获取参考价格…")}</p> : <p className="gr-cpq-price-note">{l("Complete compatible selections to check pricing.", "完成兼容配置后可查询参考价格。")}</p>}</div>
          <p className="gr-price-feedback" role="status">{valid && current?.total && feedback ? l("PRICE UPDATED", "价格已更新") : ""}</p>
          <p className="gr-cpq-price-note">{l("Indicative pricing only. Final pricing, shipping and delivery require confirmation.", "价格仅供参考，最终价格、运输及交期须经确认。")}</p>
        </div>
        <div className="space-y-2">
          <Button variant="outline" disabled={!valid} onClick={() => { setEstimate(null); setRefresh(v => v + 1); }}>{l("Check indicative price", "查看参考价")}</Button>
          <Button disabled={!valid} onClick={add}>{l("Add configuration to inquiry", "将配置加入询价")}</Button>
          <Link href="/rfq?list=1" className={buttonClass("outline")}>{l("Open inquiry list", "打开询价清单")}</Link>
        </div>
        {notice && <p role={notice === "saved" ? "status" : "alert"} data-gr-banner="true" className="gr-cpq-notice">{notice === "saved" ? l("Configuration saved to inquiry list.", "配置已加入询价清单。") : l("Unable to save inquiry list (maximum 10 products).", "无法保存询价清单（最多10种产品）。")}</p>}
        </div>
      </aside>
    </div>
  </section>;
}
