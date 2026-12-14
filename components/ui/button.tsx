import type { ComponentProps } from "react";

/** Local, shadcn-style source component; native form and keyboard semantics. */
export function buttonClass(variant: "primary" | "outline" = "primary") {
  return `gr-button gr-button-${variant}`;
}
export function Button({ variant = "primary", className = "", type = "button", ...props }: ComponentProps<"button"> & { variant?: "primary" | "outline" }) {
  return <button type={type} className={`${buttonClass(variant)} ${className}`} {...props} />;
}
