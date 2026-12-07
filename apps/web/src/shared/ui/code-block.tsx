import { useState } from "react";
import { cn } from "@/shared/lib/utils";
import { Button } from "./button";

/** Longer than this, the block starts collapsed (spec edge case "Large results or input"). */
const COLLAPSE_AFTER_CHARS = 600;

export interface CodeBlockProps {
  /** Plain text only: it is rendered as a text node, never as markup (FR-009). */
  readonly text: string;
  readonly label?: string;
  readonly className?: string;
}

/** A scrollable, collapsible `<pre>` for schedule content (research R12). */
export function CodeBlock({ text, label, className }: CodeBlockProps) {
  const long = text.length > COLLAPSE_AFTER_CHARS;
  const [expanded, setExpanded] = useState(!long);
  return (
    <figure className={cn("flex flex-col gap-1", className)}>
      {label !== undefined && (
        <figcaption className="text-xs font-medium text-muted-foreground">{label}</figcaption>
      )}
      <pre
        className={cn(
          "overflow-auto rounded-md border border-border bg-surface-muted p-3 font-mono text-xs " +
            "whitespace-pre-wrap break-all text-foreground",
          expanded ? "max-h-96" : "max-h-24",
        )}
      >
        {text}
      </pre>
      {long && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "Show less" : "Show all"}
        </Button>
      )}
    </figure>
  );
}
