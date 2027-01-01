import type { CSSProperties, ReactNode } from 'react'

export type MiniTooltipSide = 'below' | 'above' | 'start' | 'end'
export type MiniTooltipAlign = 'center' | 'end'

export function MiniButtonTooltip({
  label,
  side = 'below',
  align = 'center',
  className,
  style,
  suppressed = false,
  children,
}: {
  label: string
  side?: MiniTooltipSide
  align?: MiniTooltipAlign
  className?: string
  style?: CSSProperties
  suppressed?: boolean
  children: ReactNode
}) {
  return (
    <span
      className={[
        'mini-tooltip',
        `mini-tooltip--${side}`,
        align === 'end' ? 'mini-tooltip--align-end' : null,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      style={style}
      data-suppressed={suppressed ? 'true' : undefined}
    >
      {children}
      <span className="mini-tooltip__bubble" aria-hidden="true">
        {label}
      </span>
    </span>
  )
}
