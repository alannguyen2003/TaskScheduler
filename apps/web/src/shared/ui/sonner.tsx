import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * shadcn/ui toast host (sonner). Mounted once in `Providers`. Bottom-right, because at the top
 * right it covered the 006 page-header actions (Resume right after "Schedule paused").
 */
export function Toaster(props: ToasterProps) {
  return <Sonner position="bottom-right" richColors closeButton {...props} />;
}

export { toast } from "sonner";
