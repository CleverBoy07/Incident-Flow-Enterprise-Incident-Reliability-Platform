#!/usr/bin/env sh
# Run once by the deployment controller, never by application replicas.
# Container equivalent: the `migrate` service in docker-compose.yml.
set -eu

for service in auth incident notification analytics audit file ai billing; do
  echo "Applying reviewed migrations for ${service}-service"
  pnpm --filter "@incident/${service}-service" prisma:deploy
done
