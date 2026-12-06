import { describeError } from "@/shared/lib/error-message";
import { cn } from "@/shared/lib/utils";
import { Button } from "./button";

export interface ErrorStateProps {
  readonly error: unknown;
  readonly onRetry?: () => void;
  readonly retrying?: boolean;
  readonly className?: string;
}

/** An error in plain words with its code and correlation id, and Retry (FR-004, FR-005). */
export function ErrorState({ error, onRetry, retrying = false, className }: ErrorStateProps) {
  const { message, code, correlationId } = describeError(error);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-4 text-sm",
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium text-red-900">{message}</p>
        <p className="text-xs text-red-800">
          Code <span className="font-mono">{code}</span>
          {correlationId !== undefined && (
            <>
              {" · "}Reference <span className="font-mono">{correlationId}</span>
            </>
          )}
        </p>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          Retry
        </Button>
      )}
    </div>
  );
}
