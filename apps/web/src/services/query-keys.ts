/** TanStack Query key factory (Constitution IX). */
export const systemKeys = {
  all: ["system"] as const,
  readiness: () => [...systemKeys.all, "readiness"] as const,
};
