#!/bin/sh
# Entrypoint for the API image.  Roles:  api | worker | migrate | create-admin | <any other command>
set -eu
case "${1:-api}" in
  api)
    # Migrations are applied by the dedicated one-shot "migrate" service; RUN_MIGRATIONS=true is for single-container installs.
    if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then node_modules/.bin/prisma migrate deploy; fi
    exec node dist/main.js ;;
  worker)
    exec node dist/worker.js ;;
  migrate)
    exec node_modules/.bin/prisma migrate deploy ;;
  create-admin)
    exec node dist/cli/create-admin.js ;;
  *)
    exec "$@" ;;
esac
