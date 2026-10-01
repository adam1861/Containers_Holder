# Local PostgreSQL database

The database stores workspaces, their STORAGE and TRANSPORT zones, storage positions, levels, containers, truck types, current trucks, fixed truck bays, placements, imports, and movement jobs with their steps.

`placements` assigns a container to exactly one storage level or to one truck. A database constraint limits each truck to one container. Empty truck bays are stored as bays with no assigned truck. JSON imports preserve the original file and deactivate the previous positions and trucks while retaining import and movement history.

## First setup on Windows

PostgreSQL 18 must be installed. From the project root, run:

```powershell
.\database\setup-local.ps1
```

The setup script initializes a per-user database under `%LOCALAPPDATA%`, creates the local `robotic` database and `robotic_app` role, applies schema migrations `001_initial_schema.sql` and `002_transport_zone_trucks.sql`, installs the Python importer dependencies, then loads `initialisation_aleatoire.json`. It generates random local passwords in the ignored `.env` file. The server listens on `127.0.0.1` only.

If PowerShell blocks the script, run it with `powershell -ExecutionPolicy Bypass -File .\database\setup-local.ps1`.

## Start, stop, and import

```powershell
.\database\start-postgres.ps1
.\database\stop-postgres.ps1
```

To import another version 2 initialization file, start PostgreSQL and run:

```powershell
.\.venv\Scripts\python.exe .\database\import_initial_map.py .\path\to\map.json
```

The map must provide all seven truck bays and list only trucks currently present. Each bay either names its truck or has a null `truck_id`; each truck names its bay and may contain a `container_id` or null.

## Viewer and movement history

Start local PostgreSQL and the Next.js viewer to load the active map from the database. A completed simulation is saved as one `move_jobs` record with an ordered `move_steps` list; the current container placements are committed in the same database transaction. Containers above the selected one are staged on the nearest storage piles with room before the selected container is sent to its destination.

When PostgreSQL is running, the JSON file picker imports the selected map as the active database workspace. If the database is unavailable, the app falls back to a browser-only preview; movements from that preview are not persisted.

## Offline use

The PostgreSQL installer, Node and Python runtimes, and package dependencies must be installed before disconnecting. PostgreSQL, the viewer API, and the importer use local files and `127.0.0.1` after setup.

The database is stored outside the repository. Back up `%LOCALAPPDATA%\Robotic\PostgreSQL\data` before moving this installation to another computer.
