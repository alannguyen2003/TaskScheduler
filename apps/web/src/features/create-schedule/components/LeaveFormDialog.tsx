import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";

/**
 * The leave-guard confirmation (FR-040). "Stay" and Esc close it through `onOpenChange`; "Leave"
 * is a plain button so it never also triggers "Stay" (a blocker settles exactly once).
 */
export function LeaveFormDialog(props: { open: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <AlertDialog open={props.open} onOpenChange={(open) => !open && props.onStay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave this form?</AlertDialogTitle>
          <AlertDialogDescription>
            What you entered has not been sent and will be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay</AlertDialogCancel>
          <Button onClick={props.onLeave}>Leave</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
