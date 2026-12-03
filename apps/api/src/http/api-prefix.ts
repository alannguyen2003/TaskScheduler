/**
 * Path prefix for business endpoints (docs/api-contract.md: base path `/api`). Controllers use it
 * explicitly, e.g. `@Controller(\`${API_PREFIX}/schedules\`)`, instead of Nest's global prefix,
 * which would leave unknown non-prefixed routes outside the error envelope (see configure-http-app.ts).
 */
export const API_PREFIX = "api";
