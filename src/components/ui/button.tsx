import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

/**
 * Button variants over the classes the sheet already paints (ADR-004). The
 * variant API exists so call sites stop spelling out `btn btn--secondary` by
 * hand; it emits exactly the same class names, so nothing moves visually.
 */
const button = cva('btn', {
  variants: {
    variant: {
      primary: 'btn--primary',
      secondary: 'btn--secondary',
      quiet: 'btn--quiet',
    },
    size: {
      md: '',
      sm: 'btn--sm',
    },
  },
  defaultVariants: { variant: 'secondary', size: 'md' },
});

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>;

export function Button({ variant, size, className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cn(button({ variant, size }), className)} {...rest} />;
}
