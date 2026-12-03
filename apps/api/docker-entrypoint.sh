#!/bin/sh
# api container start-up (research R11): validate, migrate, then serve. The worker never migrates.
set -e

# Invalid configuration exits 78 here, listing every bad variable, before Prisma ever runs (US4).
node dist/check-config.js

# Apply pending migrations with the Prisma CLI shipped inside @sta/infrastructure.
(cd node_modules/@sta/infrastructure && ./node_modules/.bin/prisma migrate deploy)

exec node dist/main.js
