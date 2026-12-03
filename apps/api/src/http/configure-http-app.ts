import type { NestExpressApplication } from "@nestjs/platform-express";
import {
  CORRELATION_CONTEXT,
  ID_GENERATOR,
  type CorrelationContext,
  type IdGenerator,
} from "@sta/application";
import type { ApiConfig } from "@sta/infrastructure";
import express from "express";
import { AllExceptionsFilter } from "./all-exceptions.filter.js";
import { createCorrelationMiddleware, createCorrelationRebind } from "./correlation.middleware.js";
import { setupOpenApi } from "./openapi.js";

/**
 * The HTTP pipeline, shared by `main.ts` and the e2e harness so tests exercise the real order
 * (research R6): correlation → request logging → JSON body → correlation rebind → routes.
 */
export function configureHttpApp(app: NestExpressApplication, config: ApiConfig): void {
  const context = app.get<CorrelationContext>(CORRELATION_CONTEXT);
  const ids = app.get<IdGenerator>(ID_GENERATOR);

  app.use(createCorrelationMiddleware(context, ids));
  // Request logging (pino-http) is registered here, before the body parser (T083).
  app.use(express.json({ limit: `${config.httpBodyLimitKb}kb` }));
  app.use(createCorrelationRebind(context));

  // No setGlobalPrefix: Nest mounts its not-found handler under the global prefix, so unknown paths
  // outside it would get Express's default HTML 404 instead of the envelope (FR-028). Business
  // controllers put `api/` in their own path (API_PREFIX); /health, /ready and /docs stay at root.
  // Resolved from DI so the filter gets its injected logger, context and status map (analysis M6).
  app.useGlobalFilters(app.get(AllExceptionsFilter));
  setupOpenApi(app);
}
