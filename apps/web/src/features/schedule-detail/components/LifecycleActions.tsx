import type { ScheduleStatus } from "@sta/contracts";
import type { LifecycleAction } from "@/services/schedules.service";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/shared/ui/alert-dialog";
import { Button, buttonVariants } from "@/shared/ui/button";
import { actionsFor } from "../lib/action-availability";

export interface LifecycleActionsProps {
  readonly status: ScheduleStatus;
  readonly pending: boolean;
  readonly onAction: (action: LifecycleAction) => void;
}

/** Only the actions the status allows (FR-024); Cancel asks first (FR-025). */
export function LifecycleActions({ status, pending, onAction }: LifecycleActionsProps) {
  const allowed = actionsFor(status);
  if (!allowed.pause && !allowed.resume && !allowed.cancel) return null;
  return (
    <div className="flex items-center gap-2">
      {allowed.pause && (
        <Button variant="outline" disabled={pending} onClick={() => onAction("pause")}>
          Pause
        </Button>
      )}
      {allowed.resume && (
        <Button variant="outline" disabled={pending} onClick={() => onAction("resume")}>
          Resume
        </Button>
      )}
      {allowed.cancel && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={pending}>
              Cancel
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel this schedule?</AlertDialogTitle>
              <AlertDialogDescription>This is final; pending runs will be cancelled.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep schedule</AlertDialogCancel>
              <AlertDialogAction
                className={buttonVariants({ variant: "destructive" })}
                onClick={() => onAction("cancel")}
              >
                Cancel schedule
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
