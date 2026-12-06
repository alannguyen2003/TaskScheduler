import { Toaster as Sonner, type ToasterProps } from "sonner";

/** shadcn/ui toast host (sonner). Mounted once in `Providers`. */
export function Toaster(props: ToasterProps) {
  return <Sonner position="top-right" richColors closeButton {...props} />;
}

export { toast } from "sonner";
