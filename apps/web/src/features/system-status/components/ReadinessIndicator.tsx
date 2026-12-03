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
      <span className="flex items-center gap-2">
        <Badge variant="warning">API not ready</Badge>
        <span className="text-xs text-neutral-500">down: {data.down.join(", ")}</span>
      </span>
    );
  }

  return (
    <div className="flex items-center gap-2" aria-live="polite">
      {badge}
      <Button variant="ghost" size="sm" onClick={() => void refetch()} disabled={isFetching}>
        Recheck
      </Button>
    </div>
  );
}
