import { z } from "zod";

export const CheckStatus = z.enum(["ok", "down"]);
export type CheckStatus = z.infer<typeof CheckStatus>;

export const EngineName = z.enum(["bullmq", "db"]);
export type EngineName = z.infer<typeof EngineName>;

/** `GET /health` 200 body: the process can serve HTTP (FR-016). */
export const LivenessResponseSchema = z.strictObject({
  status: z.literal("ok"),
});
export type LivenessResponse = z.infer<typeof LivenessResponseSchema>;

/** `GET /ready` 200 body (FR-017). The 503 answer is an ErrorEnvelope (FR-019). */
export const ReadinessResponseSchema = z.strictObject({
  status: z.literal("ready"),
  checks: z.strictObject({
    database: CheckStatus,
    engine: z.strictObject({
      name: EngineName,
      status: CheckStatus,
    }),
  }),
});
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;
