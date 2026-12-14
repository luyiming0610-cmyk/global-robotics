"use client";

import * as Dialog from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";

// Source-owned sheet built on Radix Dialog, in the shadcn composition style.
export const Sheet = Dialog.Root;
export const SheetTrigger = Dialog.Trigger;
export const SheetTitle = Dialog.Title;
export const SheetDescription = Dialog.Description;
export const SheetClose = Dialog.Close;
export function SheetContent({ className = "", children, ...props }: ComponentProps<typeof Dialog.Content>) {
  return <Dialog.Portal>
    <Dialog.Overlay className="gr-sheet-overlay" />
    <Dialog.Content className={`gr-sheet-content ${className}`} {...props}>{children}</Dialog.Content>
  </Dialog.Portal>;
}
