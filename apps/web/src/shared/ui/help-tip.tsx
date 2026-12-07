import { CircleQuestionMark } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface HelpTipProps {
  /** Lower case: the button is named "About <term>". */
  readonly term: string;
  readonly children: ReactNode;
}

/**
 * A "?" button that opens a short explanation (006 research R7). Click or Enter opens it; Escape,
 * an outside click or a second click closes it. Render it beside a label, never inside one.
 */
export function HelpTip({ term, children }: HelpTipProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`About ${term}`}
          className="size-6 text-muted-foreground hover:text-foreground"
        >
          <CircleQuestionMark className="size-4" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent>{children}</PopoverContent>
    </Popover>
  );
}
