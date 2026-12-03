import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";
import { OPENAPI_SCHEMAS } from "./openapi-schemas.js";

/** Builds the OpenAPI document: Nest's route scan plus the contract-generated components. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const info = new DocumentBuilder()
    .setTitle("Schedule Task Application API")
    .setDescription(
      "Every response carries X-Correlation-Id. Every error body is an ErrorEnvelope " +
        "(see docs/api-contract.md).",
    )
    .setVersion("0.1.0")
    .build();
  const document = SwaggerModule.createDocument(app, info);
  document.components = {
    ...document.components,
    schemas: {
      ...document.components?.schemas,
      ...(OPENAPI_SCHEMAS as OpenAPIObject["components"] & object),
    },
  };
  return document;
}

/** Serves Swagger UI at /docs and the JSON at /docs-json, at the root (FR-020). */
export function setupOpenApi(app: INestApplication): void {
  SwaggerModule.setup("docs", app, () => createOpenApiDocument(app), { jsonDocumentUrl: "docs-json" });
}
