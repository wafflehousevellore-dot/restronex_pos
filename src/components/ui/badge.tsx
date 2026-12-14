import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide transition-colors",
  {
    variants: {
      variant: {
        default: "bg-primary/12 text-primary border border-primary/25",
        secondary: "bg-surface-secondary text-foreground border border-border",
        accent: "bg-accent/15 text-accent-foreground border border-accent/30",
        success: "bg-success/12 text-[var(--success-text)] border border-success/25",
        warning: "bg-warning/14 text-[var(--warning-text)] border border-warning/30",
        destructive: "bg-destructive/12 text-[var(--destructive-text)] border border-destructive/25",
        muted: "bg-surface-secondary text-muted-foreground border border-border",
      },
    },
    defaultVariants: { variant: "default" },
  }
);

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}
