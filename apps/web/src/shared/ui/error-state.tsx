import { describeError } from "@/shared/lib/error-message";
import { Alert } from "./alert";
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
    <Alert
      tone="error"
      role="alert"
      className={className}
      title={message}
      action={
        onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
            Retry
          </Button>
        )
      }
    >
      <p className="text-xs">
        Code <span className="font-mono">{code}</span>
        {correlationId !== undefined && (
          <>
            {" · "}Reference <span className="font-mono break-all">{correlationId}</span>
          </>
        )}
      </p>
    </Alert>
  );
}
