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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { actionsFor } from "../lib/action-availability";

export interface LifecycleActionsProps {
  readonly status: ScheduleStatus;
  readonly pending: boolean;
  readonly onAction: (action: LifecycleAction) => void;
}

/** What each action does, shown on hover and focus (006 research R10). */
const HINTS = {
  pause: "Stop planning new runs until resumed",
  resume: "Plan runs again from the next occurrence",
  cancel: "End this schedule for good; pending runs are cancelled",
} as const;

/** Only the actions the status allows (FR-024); Cancel asks first (FR-025). */
export function LifecycleActions({ status, pending, onAction }: LifecycleActionsProps) {
  const allowed = actionsFor(status);
  if (!allowed.pause && !allowed.resume && !allowed.cancel) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {allowed.pause && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" disabled={pending} onClick={() => onAction("pause")}>
              Pause
            </Button>
          </TooltipTrigger>
          <TooltipContent>{HINTS.pause}</TooltipContent>
        </Tooltip>
      )}
      {allowed.resume && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" disabled={pending} onClick={() => onAction("resume")}>
              Resume
            </Button>
          </TooltipTrigger>
          <TooltipContent>{HINTS.resume}</TooltipContent>
        </Tooltip>
      )}
      {allowed.cancel && (
        <AlertDialog>
          <Tooltip>
            <TooltipTrigger asChild>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" disabled={pending}>
                  Cancel
                </Button>
              </AlertDialogTrigger>
            </TooltipTrigger>
            <TooltipContent>{HINTS.cancel}</TooltipContent>
          </Tooltip>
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
