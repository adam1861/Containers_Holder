# Vercel deployment

## Current production deployment

- Project: `robotic-workspace-viewer`
- URL: <https://robotic-workspace-viewer.vercel.app>
- Database: Neon PostgreSQL, connected to the Production environment
- The two SQL migrations are applied, and `initialisation_aleatoire.json` is loaded as the active map.
- Vercel Authentication protects the deployment. Visitors need access through the Vercel team.

The local checkout is linked to this Vercel project. From the repository root, deploy the current checkout with:

```powershell
npx.cmd vercel deploy --prod
```

This deploys the current local files. Git push deployments are not configured.

## Database setup

The app needs a hosted PostgreSQL database with TLS. Vercel injects `DATABASE_URL` for runtime connections and `DATABASE_URL_UNPOOLED` for migrations. Keep both server-only; do not use a `NEXT_PUBLIC_` prefix.

For a new database, apply these files in order using its direct connection URL:

1. `database/migrations/001_initial_schema.sql`
2. `database/migrations/002_transport_zone_trucks.sql`

In PowerShell, set `MIGRATION_DATABASE_URL` to the provider's direct/admin URL and run:

```powershell
psql "$env:MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/001_initial_schema.sql
psql "$env:MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/002_transport_zone_trucks.sql
```

Do not use the local `127.0.0.1` URL from `.env` on Vercel. The current Neon resource is connected to Production only; configure a separate database before enabling persistent Preview deployments.

## Access control

The app has no application accounts. The current production deployment is protected by Vercel Authentication. If deployment protection is changed, anyone who can reach the app can replace the active map and submit movements to the shared database. Add application authentication before making it public.

## Runtime notes

- Vercel functions use Node.js. The JSON importer writes through `pg` and does not need the local Python virtual environment.
- `.vercelignore` excludes environment files, PDFs, and TypeScript build metadata from deployment uploads.
- The local Windows setup and Python importer remain available for local PostgreSQL development.
- Never commit `.env` or paste database credentials into client-side code. Environment files are ignored by Git.
