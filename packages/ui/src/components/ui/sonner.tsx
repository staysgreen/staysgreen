"use client"

import { Toaster as Sonner, type ToasterProps } from "sonner"

/** Themed sonner toaster — colors map to the Geist design tokens via
 * `--sonner-*` CSS variables (see globals.css). Mounted once in the root layout. */
function Toaster({ ...props }: ToasterProps) {
  return <Sonner position="bottom-right" {...props} />
}

export { Toaster }
