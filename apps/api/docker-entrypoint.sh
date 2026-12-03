#!/bin/sh
# api container start-up (research R11): migrate, then serve. The worker never migrates.
set -e

# Apply pending migrations with the Prisma CLI shipped inside @sta/infrastructure.
(cd node_modules/@sta/infrastructure && ./node_modules/.bin/prisma migrate deploy)

exec node dist/main.js
