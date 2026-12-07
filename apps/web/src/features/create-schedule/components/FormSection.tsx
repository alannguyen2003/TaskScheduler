import type { ReactNode } from "react";
import { Card } from "@/shared/ui/card";

export interface FormSectionProps {
  readonly number: number;
  readonly title: string;
  readonly description?: ReactNode | undefined;
  readonly children: ReactNode;
}

/** One numbered step of the create form: a card with a number badge, an `h2` and its fields. */
export function FormSection({ number, title, description, children }: FormSectionProps) {
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-6">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
        >
          {number}
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-base leading-7 font-semibold text-foreground">{title}</h2>
          {description !== undefined && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </Card>
  );
}
