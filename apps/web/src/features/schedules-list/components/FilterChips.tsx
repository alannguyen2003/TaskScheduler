import { X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { filterChips } from "../lib/filter-chips";
import type { ListChange, ListParams } from "../lib/list-params";

export interface FilterChipsProps {
  readonly params: ListParams;
  readonly onChange: (change: ListChange) => void;
  readonly onClear: () => void;
}

/**
 * Every applied filter as a removable chip, then the one "Clear filters" button (FR-032, I-3).
 * Nothing renders when no filter is applied.
 */
export function FilterChips({ params, onChange, onClear }: FilterChipsProps) {
  const chips = filterChips(params);
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => {
        const text = `${chip.label}: ${chip.value}`;
        return (
          <span
            key={chip.key}
            className="inline-flex max-w-full items-center gap-1 rounded-sm border border-border-strong bg-surface py-0.5 pr-0.5 pl-2 text-xs"
          >
            <span className="max-w-56 truncate" title={text}>
              {text}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label={`Remove ${text}`}
              onClick={() => onChange(chip.clear)}
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </span>
        );
      })}
      <Button variant="ghost" size="sm" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}
