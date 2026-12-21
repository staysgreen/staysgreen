import type { CSSProperties } from "react"
import { cn } from "../lib/utils"

/**
 * Suspense loading block matching the Geist design system: muted block with a
 * shimmer sweep, see .skeleton in globals.css.
 */
export function Skeleton({
  className,
  style,
}: {
  className?: string
  style?: CSSProperties
}) {
  return (
    <div
      aria-hidden="true"
      className={cn("skeleton", className)}
      style={style}
    />
  )
}
