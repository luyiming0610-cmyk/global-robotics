"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
const primary = [["/products","Products","产品"],["/solutions","Solutions","解决方案"],["/about","About","关于我们"]] as const;
const links = [["/product-selection","Product selection","产品选型"],["/showcase","Concepts","概念展示"],["/industries","Industries","行业"],["/resources","Resources","资源"],["/contact","Contact","联系我们"]] as const;
export default function V2MoreMenu() {
  const ref=useRef<HTMLDetailsElement>(null);
  const { locale }=useLanguage();
  useEffect(()=>{const node=ref.current;if(!node)return;node.dataset.grMenuReady="true";return ()=>{delete node.dataset.grMenuReady;};},[]);
  return <nav className="gr-header-compact-nav" aria-label={locale==="en"?"Desktop navigation":"桌面导航"}>
    {primary.map(([href,en,zh])=><Link key={href} href={href}>{locale==="en"?en:zh}</Link>)}
    <details ref={ref} className="gr-header-more" onKeyDown={e=>{if(e.key==="Escape"&&ref.current?.open){ref.current.open=false;ref.current.querySelector("summary")?.focus();}}}>
      <summary>{locale==="en"?"More":"更多"} <span aria-hidden="true">⌄</span></summary>
      <div className="gr-header-more-list">{links.map(([href,en,zh])=><Link key={href} href={href} onClick={()=>{if(ref.current)ref.current.open=false;}}>{locale==="en"?en:zh}</Link>)}</div>
    </details>
  </nav>;
}
