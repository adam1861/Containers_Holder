# Containers Holder

A Next.js, React, and Three.js viewer for a container workspace. It visualizes storage and transport zones, seven truck bays, containers, and container moves in 3D. Run it locally with PostgreSQL or deploy it with a hosted PostgreSQL database.

## Deploy to Vercel

The app needs a remotely hosted PostgreSQL database for saved imports and moves. The local `DATABASE_URL` in `.env` points to `127.0.0.1` and cannot be used by Vercel.

Follow [the Vercel deployment guide](docs/vercel-deployment.md) to provision the database, apply the SQL migrations, configure `DATABASE_URL`, and load the initial map. Vercel detects this as a Next.js project and uses the existing `npm run build` script.

## Features

- Import an initial workspace JSON file into PostgreSQL.
- Select containers and destinations by clicking the map or entering their codes.
- Move blockers above a selected container to the nearest available storage positions before moving the selected container.
- Animate every move in 3D and save the ordered movement steps and final placements to PostgreSQL.
- Show two optional live camera feeds beside the 3D yard view, with controls to focus either angle.
- Keep workspace state and movement history in PostgreSQL; the local setup also supports offline use.

## Yard cameras

Select **Connect cameras** to grant this browser access to cameras connected to the computer. If the cameras provide network streams, set `NEXT_PUBLIC_CAMERA_1_URL` and `NEXT_PUBLIC_CAMERA_2_URL` before starting or building the app; optional labels and coverage names are in `.env.example`. These URLs are delivered to the browser, so use browser-playable MJPEG or video URLs. HLS playback depends on native browser support, and raw RTSP streams need a browser-compatible gateway first. Rebuild after changing `NEXT_PUBLIC_` settings.

## Run locally on Windows

Requirements: Node.js, Python 3, and PostgreSQL 18.

```powershell
npm ci
.\database\setup-local.ps1
npm run dev
```

Open <http://localhost:3000>. The setup script creates a local `.env` file with database credentials, initializes PostgreSQL under your user profile, and imports `initialisation_aleatoire.json` if no active workspace has been imported yet. The `.env` file and database files are excluded from Git.

Use the JSON file picker to import another workspace. With PostgreSQL running, the selected map becomes the active database workspace. If import cannot connect to PostgreSQL, the app can still show the file as a browser-only preview, but moves in that preview are not persisted.

To start or stop the database later, run `database/start-postgres.ps1` or `database/stop-postgres.ps1`.
