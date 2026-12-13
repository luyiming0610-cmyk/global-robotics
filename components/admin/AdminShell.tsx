"use client";

import { t as adminUiTranslate } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { LayoutDashboard, Package, Users, ShoppingCart, ChartNoAxesCombined, Megaphone, Settings, PanelLeftClose, PanelLeftOpen, ChevronDown, ChevronRight, Menu, X, type LucideIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import SignOutButton from "@/components/admin/SignOutButton";
import { hasAdminPermission, type AdminPermission } from "@/lib/admin-permissions";
import { LanguageSwitch, t, useLanguage, type TranslationKey } from "@/components/i18n/LanguageProvider";

type Item = { label: string; href: string };
type Module = { name: string; icon: LucideIcon; permission: AdminPermission; href?: string; items?: Item[] };
const modules: Module[] = [
  { name: "Dashboard", icon: LayoutDashboard, permission: "dashboard.view", href: "/admin" },
  { name: "Products", icon: Package, permission: "products.manage", items: [{ label: "Products", href: "/admin/products" }, { label: "Product Demand", href: "/admin/product-demand" }] },
  { name: "CRM", icon: Users, permission: "crm.read", items: [{ label: "Companies", href: "/admin/customers" }, { label: "Contacts", href: "/admin/contacts" }, { label: "Leads & Scoring", href: "/admin/leads" }, { label: "Follow-ups", href: "/admin/followups" }] },
  { name: "Sales", icon: ShoppingCart, permission: "inquiries.manage", items: [{ label: "Work Queue", href: "/admin/work-queue" }, { label: "RFQ Inquiries", href: "/admin/inquiries" }] },
  { name: "Analytics", icon: ChartNoAxesCombined, permission: "analytics.view", href: "/admin/analytics" },
  { name: "Marketing", icon: Megaphone, permission: "marketing.manage", items: [{ label: "SEO Configuration", href: "/admin/marketing/seo" }, { label: "GEO Checks", href: "/admin/marketing/geo" }, { label: "Keywords", href: "/admin/marketing/keywords" }, { label: "Content", href: "/admin/marketing/content" }, { label: "Campaign Links", href: "/admin/marketing/campaigns" }] },
  { name: "CPQ", icon: Package, permission: "users.manage", href: "/admin/cpq" },
  { name: "System", icon: Settings, permission: "users.manage", items: [{ label: "Users & Roles", href: "/admin/system/users" }, { label: "System Status", href: "/admin/system/status" }] },
];
export default function AdminShell({ children, role, userId }: { children: ReactNode; role: string; userId: string }) {
  const pathname = usePathname();
  const { locale } = useLanguage();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setCollapsed(localStorage.getItem(`admin-sidebar:${userId}`) === "collapsed"); }, [userId]);
  function toggleSidebar() { setCollapsed(value => { localStorage.setItem(`admin-sidebar:${userId}`, value ? "expanded" : "collapsed"); return !value; }); setOpen(null); }
  const visible = modules.filter(item => hasAdminPermission(role, item.permission) || (item.name === "Sales" && hasAdminPermission(role, "orders.read"))).map(item => item.name === "Sales" ? {...item, items: [...(hasAdminPermission(role,"inquiries.manage") ? (item.items ?? []) : []), ...(hasAdminPermission(role,"orders.read") ? [{label:"Orders",href:"/admin/orders"}] : [])]} : item);
  const nav = (compact: boolean) => <nav aria-label={adminUiTranslate("Admin navigation", locale)} className="space-y-1 p-2">{visible.map(item => {
    const active = item.href === pathname || item.items?.some(child => pathname === child.href || pathname.startsWith(child.href + "/"));
    const base = `flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium ${active ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-100"}`;
    if (!item.href && !item.items) return <div key={item.name} title={item.name} className="flex h-11 items-center gap-3 px-3 text-sm text-slate-500"><item.icon aria-hidden="true" size={20} className="shrink-0" />{!compact && t(item.name as TranslationKey, locale)}</div>;
    if (item.href) return <Link key={item.name} title={compact ? item.name : undefined} href={item.href} onClick={() => setDrawer(false)} className={base}><item.icon aria-hidden="true" size={20} className="shrink-0" />{!compact && t(item.name as TranslationKey, locale)}</Link>;
    return <div key={item.name} className="relative"><button type="button" title={compact ? item.name : undefined} aria-expanded={open === item.name} onClick={() => setOpen(open === item.name ? null : item.name)} className={base}><item.icon aria-hidden="true" size={20} className="shrink-0" />{!compact && <><span className="flex-1">{t(item.name as TranslationKey, locale)}</span>{open === item.name ? <ChevronDown aria-hidden="true" size={16} /> : <ChevronRight aria-hidden="true" size={16} />}</>}</button>{open === item.name && <div className={compact ? "absolute left-full top-0 z-50 ml-2 w-48 rounded-lg border border-slate-200 bg-white p-2 shadow-xl" : "ml-7 space-y-1 py-1"}>{item.items?.map(child => <Link key={child.href} href={child.href} onClick={() => { setDrawer(false); setOpen(null); }} className="block rounded px-3 py-2 text-sm text-slate-600 hover:bg-blue-50 hover:text-blue-700">{t(child.label as TranslationKey, locale)}</Link>)}</div>}</div>;
  })}</nav>;
  return <div className="admin-shell min-h-screen bg-[#f5f8fc] md:flex"><aside className={`sticky top-0 hidden h-screen shrink-0 border-r border-slate-200 bg-white transition-[width] md:block ${collapsed ? "w-16" : "w-60"}`}><div className="flex h-16 items-center justify-between px-3 text-slate-800">{!collapsed && <span className="font-bold">Global Robotics</span>}<button type="button" onClick={toggleSidebar} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="rounded p-2 hover:bg-blue-50">{collapsed ? <PanelLeftOpen aria-hidden="true" size={20} /> : <PanelLeftClose aria-hidden="true" size={20} />}</button></div>{nav(collapsed)}{!collapsed && <div className="absolute bottom-4 left-3"><SignOutButton /></div>}</aside>
    <div className="min-w-0 flex-1"><div className="flex h-14 items-center border-r border-slate-200 bg-white px-4 text-slate-800 md:hidden"><button type="button" onClick={() => setDrawer(true)} aria-label={adminUiTranslate("Open navigation", locale)} className="rounded p-2"><Menu aria-hidden="true" size={20} /></button><span className="ml-3 flex-1 font-semibold">Global Robotics</span><LanguageSwitch /></div><div className="hidden justify-end border-b border-slate-200 bg-white px-5 py-2 md:flex"><LanguageSwitch /></div>{children}</div>
    {drawer && <div className="fixed inset-0 z-50 md:hidden"><button type="button" aria-label={adminUiTranslate("Close navigation", locale)} onClick={() => setDrawer(false)} className="absolute inset-0 bg-black/50" /><aside className="relative h-full w-60 overflow-y-auto border-r border-slate-200 bg-white"><div className="flex h-16 items-center justify-between px-4 font-bold text-slate-800">Global Robotics<button type="button" aria-label={adminUiTranslate("Close navigation", locale)} onClick={() => setDrawer(false)} className="p-2"><X aria-hidden="true" size={20} /></button></div>{nav(false)}<div className="p-3"><SignOutButton /></div></aside></div>}
  </div>;
}
