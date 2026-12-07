import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { useReadiness } from "../hooks/use-readiness";

/** Shows whether the API can serve traffic; never a blank state (spec edge case). */
export function ReadinessIndicator() {
  const { data, isPending, isError, isFetching, refetch } = useReadiness();

  let badge;
  if (isPending) {
    badge = <Badge variant="outline">Checking API…</Badge>;
  } else if (isError) {
    badge = <Badge variant="destructive">API unreachable</Badge>;
  } else if (data.ready) {
    badge = (
      <Badge variant="success" title={`Engine: ${data.engine}`}>
        API ready
      </Badge>
    );
  } else {
    badge = (
      <span className="flex flex-col items-start gap-1">
        <Badge variant="warning">API not ready</Badge>
        <span className="text-xs break-words text-muted-foreground">down: {data.down.join(", ")}</span>
      </span>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2" aria-live="polite">
      {badge}
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => void refetch()}
        disabled={isFetching}
      >
        Recheck
      </Button>
    </div>
  );
}
