// Validates the api configuration and exits: 0 when valid, 78 (with every issue on stderr) when
// not. The container entrypoint runs it before `prisma migrate deploy` (research R11), so a bad
// configuration never reaches Prisma. A standalone entry point, so it may read process.env (FR-015).
import { apiSchema } from "@sta/infrastructure/config";
import { apiDirectories, loadConfigOrExit } from "./config/load-or-exit.js";

loadConfigOrExit("api", apiSchema, process.env, apiDirectories);
process.exit(0);
