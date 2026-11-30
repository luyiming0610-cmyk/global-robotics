"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import SignOutButton from "@/components/admin/SignOutButton";
import { hasAdminPermission, type AdminPermission } from "@/lib/admin-permissions";

type Item = { label: string; href: string };
type Module = { name: string; icon: string; permission: AdminPermission; href?: string; items?: Item[] };
const modules: Module[] = [
  { name: "Dashboard", icon: "?", permission: "dashboard.view", href: "/admin" },
  { name: "Products", icon: "?", permission: "products.manage", items: [{ label: "Products", href: "/admin/products" }] },
  { name: "CRM", icon: "?", permission: "crm.manage", items: [{ label: "Customers", href: "/admin/customers" }, { label: "Inquiries", href: "/admin/inquiries" }, { label: "Work Queue", href: "/admin/work-queue" }] },
  { name: "Sales", icon: "?", permission: "sales.manage", items: [{ label: "Orders", href: "/admin/orders" }] },
  { name: "Analytics", icon: "?", permission: "analytics.view", href: "/admin/analytics" },
  { name: "Marketing", icon: "?", permission: "users.manage" },
  { name: "System", icon: "?", permission: "users.manage", items: [{ label: "Users & Roles", href: "/admin/system/users" }] },
];
export default function AdminShell({ children, role, userId }: { children: ReactNode; role: string; userId: string }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setCollapsed(localStorage.getItem(`admin-sidebar:${userId}`) === "collapsed"); }, [userId]);
  function toggleSidebar() { setCollapsed(value => { localStorage.setItem(`admin-sidebar:${userId}`, value ? "expanded" : "collapsed"); return !value; }); setOpen(null); }
  const visible = modules.filter(item => hasAdminPermission(role, item.permission));
  const nav = (compact: boolean) => <nav aria-label="Admin navigation" className="space-y-1 p-2">{visible.map(item => {
    const active = item.href === pathname || item.items?.some(child => pathname === child.href || pathname.startsWith(child.href + "/"));
    const base = `flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium ${active ? "bg-blue-800 text-white" : "text-slate-200 hover:bg-slate-800"}`;
    if (!item.href && !item.items) return <div key={item.name} title={item.name} className="flex h-11 items-center gap-3 px-3 text-sm text-slate-500"><span aria-hidden="true" className="w-5 text-center text-lg">{item.icon}</span>{!compact && item.name}</div>;
    if (item.href) return <Link key={item.name} title={compact ? item.name : undefined} href={item.href} onClick={() => setDrawer(false)} className={base}><span aria-hidden="true" className="w-5 text-center text-lg">{item.icon}</span>{!compact && item.name}</Link>;
    return <div key={item.name} className="relative"><button type="button" title={compact ? item.name : undefined} aria-expanded={open === item.name} onClick={() => setOpen(open === item.name ? null : item.name)} className={base}><span aria-hidden="true" className="w-5 text-center text-lg">{item.icon}</span>{!compact && <><span className="flex-1">{item.name}</span><span aria-hidden="true">{open === item.name ? "?" : "+"}</span></>}</button>{open === item.name && <div className={compact ? "absolute left-full top-0 z-50 ml-2 w-48 rounded-lg bg-slate-800 p-2 shadow-xl" : "ml-7 space-y-1 py-1"}>{item.items?.map(child => <Link key={child.href} href={child.href} onClick={() => { setDrawer(false); setOpen(null); }} className="block rounded px-3 py-2 text-sm text-slate-200 hover:bg-blue-800">{child.label}</Link>)}</div>}</div>;
  })}</nav>;
  return <div className="min-h-screen bg-[#f4f7fb] md:flex"><aside className={`sticky top-0 hidden h-screen shrink-0 bg-[#102a43] transition-[width] md:block ${collapsed ? "w-16" : "w-60"}`}><div className="flex h-16 items-center justify-between px-3 text-white">{!collapsed && <span className="font-bold">Global Robotics</span>}<button type="button" onClick={toggleSidebar} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="rounded p-2 hover:bg-slate-700">?</button></div>{nav(collapsed)}{!collapsed && <div className="absolute bottom-4 left-3"><SignOutButton /></div>}</aside>
    <div className="min-w-0 flex-1"><div className="flex h-14 items-center bg-[#102a43] px-4 text-white md:hidden"><button type="button" onClick={() => setDrawer(true)} aria-label="Open navigation" className="rounded p-2">?</button><span className="ml-3 font-semibold">Global Robotics</span></div>{children}</div>
    {drawer && <div className="fixed inset-0 z-50 md:hidden"><button type="button" aria-label="Close navigation" onClick={() => setDrawer(false)} className="absolute inset-0 bg-black/50" /><aside className="relative h-full w-60 overflow-y-auto bg-[#102a43]"><div className="flex h-16 items-center justify-between px-4 font-bold text-white">Global Robotics<button type="button" aria-label="Close navigation" onClick={() => setDrawer(false)} className="p-2">?</button></div>{nav(false)}<div className="p-3"><SignOutButton /></div></aside></div>}
  </div>;
}
