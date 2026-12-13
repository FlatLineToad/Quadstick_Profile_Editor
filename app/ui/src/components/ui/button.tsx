// Based on the shadcn/ui button (MIT), with the configurator's look: visible focus (the one in
// index.css), desktop size and not relying on colour to tell that it is disabled.
// Disabled: grey background, dashed border and grey text, without opacity (opacity also lightens
// the text and leaves it below 4.5:1). All of them have a border, transparent if not seen, so that the
// button does not change size when disabled. `aria-disabled` looks the same as `disabled` but the button stays
// focusable (the changes bar uses it, as it cannot lose the focus while it works).
import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'cn'
import { Slot } from 'radix-ui'

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap select-none transition-colors duration-150 disabled:cursor-not-allowed disabled:border-dashed disabled:border-muted-foreground disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:border-muted-foreground aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-4',
  {
    variants: {
      variant: {
        default: 'border border-transparent bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover',
        secondary: 'border border-input bg-card text-foreground shadow-xs hover:bg-accent',
        danger: 'border border-destructive bg-card text-destructive shadow-xs hover:bg-error-surface',
        ghost: 'border border-transparent text-foreground hover:bg-accent',
        link: 'border border-transparent text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4',
        sm: 'h-8 px-3',
        lg: 'h-10 px-5',
        icon: 'size-9',
        'icon-sm': 'size-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  type,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : 'button'
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={asChild ? type : (type ?? 'button')}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button }
