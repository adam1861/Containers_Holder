from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv


PROJECT_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(PROJECT_ROOT / ".env")

POSTGRES_BIN = os.environ.get("POSTGRES_BIN", r"C:\Program Files\PostgreSQL\18\bin")
_postgres_dll_directory = None
if os.name == "nt" and Path(POSTGRES_BIN).is_dir():
    os.environ["PATH"] = POSTGRES_BIN + os.pathsep + os.environ.get("PATH", "")
    if hasattr(os, "add_dll_directory"):
        _postgres_dll_directory = os.add_dll_directory(POSTGRES_BIN)

import psycopg
from psycopg.types.json import Jsonb


DEFAULT_MAP = PROJECT_ROOT / "initialisation_aleatoire.json"
GRID_CODE = re.compile(r"^X(\d+)-Y(\d+)$", re.IGNORECASE)


def require_object(value: Any, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"{label} must be an object.")
    return value


def require_array(value: Any, label: str) -> list[Any]:
    if not isinstance(value, list):
        raise ValueError(f"{label} must be an array.")
    return value


def require_number(value: Any, label: str, *, allow_null: bool = False) -> float | None:
    if allow_null and value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number" + (" or null." if allow_null else "."))
    return float(value)


def parse_map(payload: Any) -> dict[str, Any]:
    root = require_object(payload, "root")
    if root.get("units") != "mm":
        raise ValueError('The import expects coordinates and dimensions in millimeters ("units": "mm").')

    workspace_raw = require_object(root.get("workspace"), "workspace")
    dimensions_raw = require_object(root.get("container_dimensions"), "container_dimensions")
    layout_raw = require_object(root.get("layout"), "layout")
    transport_raw = require_object(root.get("transport_layout"), "transport_layout")
    raw_containers = require_array(root.get("containers"), "containers")
    raw_positions = require_array(root.get("stacks"), "stacks")
    raw_zones = require_array(root.get("zones"), "zones")
    raw_bays = require_array(root.get("truck_bays"), "truck_bays")
    raw_trucks = require_array(root.get("trucks"), "trucks")

    length_x = require_number(workspace_raw.get("length_x_mm"), "workspace.length_x_mm")
    width_y = require_number(workspace_raw.get("width_y_mm"), "workspace.width_y_mm")
    height_z = require_number(workspace_raw.get("height_z_mm"), "workspace.height_z_mm", allow_null=True)
    container_length = require_number(dimensions_raw.get("length_x_mm"), "container_dimensions.length_x_mm")
    container_width = require_number(dimensions_raw.get("width_y_mm"), "container_dimensions.width_y_mm")
    container_height = require_number(dimensions_raw.get("height_z_mm"), "container_dimensions.height_z_mm")
    columns = layout_raw.get("columns_x")
    rows = layout_raw.get("rows_y")
    max_levels = layout_raw.get("max_levels")
    if any(isinstance(value, bool) or not isinstance(value, int) or value <= 0 for value in (columns, rows, max_levels)):
        raise ValueError("layout.columns_x, rows_y, and max_levels must be positive integers.")
    if any(value is None or value <= 0 for value in (length_x, width_y, container_length, container_width, container_height)):
        raise ValueError("Workspace and container dimensions must be greater than zero.")
    if height_z is not None and height_z <= 0:
        raise ValueError("workspace.height_z_mm must be greater than zero or null.")

    zones: dict[str, dict[str, Any]] = {}
    for index, item in enumerate(raw_zones):
        record = require_object(item, f"zones[{index}]")
        code = record.get("code")
        if code not in ("STORAGE", "TRANSPORT") or code in zones:
            raise ValueError(f"zones[{index}].code must uniquely identify STORAGE or TRANSPORT.")
        origin_x = require_number(record.get("origin_x_mm"), f"zones[{index}].origin_x_mm")
        origin_y = require_number(record.get("origin_y_mm"), f"zones[{index}].origin_y_mm")
        zone_length = require_number(record.get("length_x_mm"), f"zones[{index}].length_x_mm")
        zone_width = require_number(record.get("width_y_mm"), f"zones[{index}].width_y_mm")
        name = record.get("name")
        if any(value is None or value < 0 for value in (origin_x, origin_y)):
            raise ValueError(f"{code} origins must be zero or greater.")
        if any(value is None or value <= 0 for value in (zone_length, zone_width)):
            raise ValueError(f"{code} dimensions must be greater than zero.")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"zones[{index}].name must be non-empty.")
        zones[code] = {
            "code": code,
            "name": name,
            "origin_x_mm": origin_x,
            "origin_y_mm": origin_y,
            "length_x_mm": zone_length,
            "width_y_mm": zone_width,
        }
    if set(zones) != {"STORAGE", "TRANSPORT"} or len(raw_zones) != 2:
        raise ValueError("The map must define exactly one STORAGE zone and one TRANSPORT zone.")
    storage = zones["STORAGE"]
    transport = zones["TRANSPORT"]
    if (storage["origin_x_mm"], storage["origin_y_mm"], transport["origin_y_mm"]) != (0, 0, 0):
        raise ValueError("The zones must start from the lower-left workspace origin.")
    if transport["origin_x_mm"] != storage["length_x_mm"]:
        raise ValueError("The transport zone must start where the storage zone ends.")
    if storage["width_y_mm"] != width_y or transport["width_y_mm"] != width_y:
        raise ValueError("Both zones must span the declared workspace width.")
    if storage["length_x_mm"] + transport["length_x_mm"] != length_x:
        raise ValueError("The zones must cover the declared workspace length exactly.")

    declared_positions = layout_raw.get("base_positions", len(raw_positions))
    if declared_positions != len(raw_positions) or len(raw_positions) != columns * rows:
        raise ValueError("The stack list must match the declared number of base positions and the grid size.")
    raw_z_bases = layout_raw.get("z_base_mm_by_level")
    if raw_z_bases is None:
        z_bases = [index * container_height for index in range(max_levels)]
    else:
        raw_z_bases = require_array(raw_z_bases, "layout.z_base_mm_by_level")
        z_bases = [require_number(value, f"layout.z_base_mm_by_level[{index}]") for index, value in enumerate(raw_z_bases)]
        if len(z_bases) > max_levels:
            raise ValueError("layout.z_base_mm_by_level contains more entries than max_levels.")
        z_bases.extend(index * container_height for index in range(len(z_bases), max_levels))
    if any(value is None or value < 0 for value in z_bases):
        raise ValueError("Level base heights must be zero or greater.")
    if any(current >= following for current, following in zip(z_bases, z_bases[1:])):
        raise ValueError("Level base heights must increase from the bottom level upward.")

    containers: list[str] = []
    for index, item in enumerate(raw_containers):
        record = require_object(item, f"containers[{index}]")
        code = record.get("id")
        if not isinstance(code, str) or not code.strip():
            raise ValueError(f"containers[{index}].id must be a non-empty string.")
        if code in containers:
            raise ValueError(f"Container code {code} appears more than once.")
        containers.append(code)
    known_containers = set(containers)
    assigned_containers: set[str] = set()

    positions: list[dict[str, Any]] = []
    position_codes: set[str] = set()
    grid_cells: set[tuple[int, int]] = set()
    for index, item in enumerate(raw_positions):
        record = require_object(item, f"stacks[{index}]")
        code = record.get("code")
        if not isinstance(code, str) or not code.strip() or code in position_codes:
            raise ValueError(f"stacks[{index}].code must be a unique non-empty string.")
        match = GRID_CODE.fullmatch(code)
        if not match:
            raise ValueError(f"Position code {code} must use the X01-Y01 format.")
        grid_column, grid_row = int(match.group(1)), int(match.group(2))
        if not 1 <= grid_column <= columns or not 1 <= grid_row <= rows:
            raise ValueError(f"Position {code} falls outside the declared grid.")
        if (grid_column, grid_row) in grid_cells:
            raise ValueError(f"Grid cell X{grid_column}-Y{grid_row} appears more than once.")
        position_codes.add(code)
        grid_cells.add((grid_column, grid_row))
        x_mm = require_number(record.get("x_mm"), f"stacks[{index}].x_mm")
        y_mm = require_number(record.get("y_mm"), f"stacks[{index}].y_mm")
        if (x_mm is None or y_mm is None or
                x_mm - container_length / 2 < storage["origin_x_mm"] or
                x_mm + container_length / 2 > storage["length_x_mm"] or
                y_mm - container_width / 2 < storage["origin_y_mm"] or
                y_mm + container_width / 2 > storage["width_y_mm"]):
            raise ValueError(f"Position {code} must fit inside the storage zone.")
        raw_levels = require_array(record.get("levels"), f"stacks[{index}].levels")
        if len(raw_levels) > max_levels:
            raise ValueError(f"Position {code} contains more levels than the workspace allows.")
        previous_was_empty = False
        for level_index, container_code in enumerate(raw_levels, start=1):
            if container_code is None:
                previous_was_empty = True
                continue
            if not isinstance(container_code, str) or not container_code.strip():
                raise ValueError(f"{code}, level {level_index} must contain a container code or null.")
            if previous_was_empty:
                raise ValueError(f"{code} has a container above an empty level.")
            if container_code not in known_containers:
                raise ValueError(f"{code} refers to unknown container {container_code}.")
            if container_code in assigned_containers:
                raise ValueError(f"Container {container_code} is assigned more than once.")
            assigned_containers.add(container_code)
        positions.append({
            "code": code,
            "grid_column": grid_column,
            "grid_row": grid_row,
            "x_mm": x_mm,
            "y_mm": y_mm,
            "levels": raw_levels,
        })

    gap_x = require_number(layout_raw.get("gap_x_mm", 0), "layout.gap_x_mm")
    gap_y = require_number(layout_raw.get("gap_y_mm", 0), "layout.gap_y_mm")
    margin_x = require_number(layout_raw.get("edge_margin_x_mm", 0), "layout.edge_margin_x_mm")
    margin_y = require_number(layout_raw.get("edge_margin_y_mm", 0), "layout.edge_margin_y_mm")
    if any(value is None or value < 0 for value in (gap_x, gap_y, margin_x, margin_y)):
        raise ValueError("Gaps and edge margins must be zero or greater.")

    truck_length = require_number(transport_raw.get("truck_length_x_mm"), "transport_layout.truck_length_x_mm")
    truck_width = require_number(transport_raw.get("truck_width_y_mm"), "transport_layout.truck_width_y_mm")
    deck_z = require_number(transport_raw.get("deck_z_mm"), "transport_layout.deck_z_mm")
    bay_count = transport_raw.get("truck_bay_count")
    if any(value is None or value <= 0 for value in (truck_length, truck_width)):
        raise ValueError("Truck footprint dimensions must be greater than zero.")
    if deck_z is None or deck_z < 0:
        raise ValueError("transport_layout.deck_z_mm must be zero or greater.")
    if isinstance(bay_count, bool) or not isinstance(bay_count, int) or bay_count <= 0 or len(raw_bays) != bay_count:
        raise ValueError("All truck bays declared by transport_layout.truck_bay_count must be present.")
    if truck_length > transport["length_x_mm"] or truck_width > transport["width_y_mm"]:
        raise ValueError("A truck must fit inside the transport zone.")

    bays: list[dict[str, Any]] = []
    bay_by_code: dict[str, dict[str, Any]] = {}
    bay_numbers: set[int] = set()
    for index, item in enumerate(raw_bays):
        record = require_object(item, f"truck_bays[{index}]")
        code = record.get("code")
        number = record.get("bay_number")
        if not isinstance(code, str) or not code.strip() or code in bay_by_code:
            raise ValueError(f"truck_bays[{index}].code must be a unique non-empty string.")
        if isinstance(number, bool) or not isinstance(number, int) or not 1 <= number <= bay_count or number in bay_numbers:
            raise ValueError(f"truck_bays[{index}].bay_number must be a unique number from 1 to {bay_count}.")
        x_mm = require_number(record.get("x_mm"), f"truck_bays[{index}].x_mm")
        y_mm = require_number(record.get("y_mm"), f"truck_bays[{index}].y_mm")
        if (x_mm is None or y_mm is None or
                x_mm - truck_length / 2 < transport["origin_x_mm"] or
                x_mm + truck_length / 2 > transport["origin_x_mm"] + transport["length_x_mm"] or
                y_mm - truck_width / 2 < transport["origin_y_mm"] or
                y_mm + truck_width / 2 > transport["width_y_mm"]):
            raise ValueError(f"{code} must fit inside the transport zone.")
        truck_id = record.get("truck_id")
        if truck_id is not None and (not isinstance(truck_id, str) or not truck_id.strip()):
            raise ValueError(f"{code}.truck_id must be a truck ID or null.")
        bay = {"code": code, "bay_number": number, "x_mm": x_mm, "y_mm": y_mm, "truck_id": truck_id}
        bays.append(bay)
        bay_by_code[code] = bay
        bay_numbers.add(number)

    for left_index, left in enumerate(bays):
        for right in bays[left_index + 1:]:
            if abs(left["x_mm"] - right["x_mm"]) < truck_length and abs(left["y_mm"] - right["y_mm"]) < truck_width:
                raise ValueError(f"Truck bays {left['code']} and {right['code']} overlap.")

    trucks: list[dict[str, Any]] = []
    truck_codes: set[str] = set()
    truck_bays_used: set[str] = set()
    for index, item in enumerate(raw_trucks):
        record = require_object(item, f"trucks[{index}]")
        code = record.get("id")
        bay_code = record.get("bay_code")
        if not isinstance(code, str) or not code.strip() or code in truck_codes:
            raise ValueError(f"trucks[{index}].id must be unique and non-empty.")
        if not isinstance(bay_code, str) or bay_code not in bay_by_code or bay_code in truck_bays_used:
            raise ValueError(f"{code} must be assigned to one unique declared bay.")
        if bay_by_code[bay_code]["truck_id"] != code:
            raise ValueError(f"{code} and {bay_code} must refer to each other.")
        container_code = record.get("container_id")
        if container_code is not None and (not isinstance(container_code, str) or container_code not in known_containers):
            raise ValueError(f"{code}.container_id must be a known container or null.")
        if container_code is not None:
            if container_code in assigned_containers:
                raise ValueError(f"Container {container_code} is assigned more than once.")
            assigned_containers.add(container_code)
        trucks.append({"code": code, "bay_code": bay_code, "container_id": container_code})
        truck_codes.add(code)
        truck_bays_used.add(bay_code)
    for bay in bays:
        if bay["truck_id"] is not None and bay["truck_id"] not in truck_codes:
            raise ValueError(f"{bay['code']} refers to truck {bay['truck_id']} which is not in the truck list.")

    coordinate_reference = layout_raw.get("xy_coordinate_reference", "center of container footprint")
    if not isinstance(coordinate_reference, str) or not coordinate_reference.strip():
        raise ValueError("layout.xy_coordinate_reference must be a non-empty string.")
    random_seed = root.get("random_seed")
    if random_seed is not None and (isinstance(random_seed, bool) or not isinstance(random_seed, (str, int, float))):
        raise ValueError("random_seed must be a string, number, or null.")

    return {
        "root": root,
        "workspace": {
            "name": root.get("name") if isinstance(root.get("name"), str) else "Initial workspace",
            "length_x_mm": length_x,
            "width_y_mm": width_y,
            "height_z_mm": height_z,
            "columns_x": columns,
            "rows_y": rows,
            "gap_x_mm": gap_x,
            "gap_y_mm": gap_y,
            "edge_margin_x_mm": margin_x,
            "edge_margin_y_mm": margin_y,
            "max_levels": max_levels,
            "xy_coordinate_reference": coordinate_reference,
        },
        "container_type": {
            "length_x_mm": container_length,
            "width_y_mm": container_width,
            "height_z_mm": container_height,
            "orientation": dimensions_raw.get("orientation", ""),
        },
        "zones": zones,
        "transport_layout": {
            "length_x_mm": truck_length,
            "width_y_mm": truck_width,
            "deck_z_mm": deck_z,
            "bay_count": bay_count,
        },
        "z_bases": z_bases,
        "containers": containers,
        "positions": positions,
        "bays": bays,
        "trucks": trucks,
    }


def import_map(source: Path, workspace_code: str, source_filename: str | None = None) -> None:
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RuntimeError("DATABASE_URL is missing. Copy .env.example to .env and set the local database password.")

    payload = json.load(sys.stdin) if str(source) == "-" else json.loads(source.read_text(encoding="utf-8-sig"))
    parsed = parse_map(payload)
    workspace = parsed["workspace"]
    container_type = parsed["container_type"]
    transport_layout = parsed["transport_layout"]
    root = parsed["root"]
    seed = root.get("random_seed")
    seed_text = None if seed is None else str(seed)
    schema_version = root.get("schema_version", 1)
    if isinstance(schema_version, bool) or not isinstance(schema_version, int) or schema_version < 2:
        raise ValueError("The current importer requires a version 2 initial map with storage and transport zones.")
    imported_filename = source_filename or ("initial-map.json" if str(source) == "-" else source.name)

    with psycopg.connect(database_url) as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO workspaces (
                    code, name, length_x_mm, width_y_mm, height_z_mm,
                    columns_x, rows_y, gap_x_mm, gap_y_mm,
                    edge_margin_x_mm, edge_margin_y_mm, max_levels, units,
                    xy_coordinate_reference
                ) VALUES (
                    %(code)s, %(name)s, %(length_x_mm)s, %(width_y_mm)s, %(height_z_mm)s,
                    %(columns_x)s, %(rows_y)s, %(gap_x_mm)s, %(gap_y_mm)s,
                    %(edge_margin_x_mm)s, %(edge_margin_y_mm)s, %(max_levels)s, 'mm',
                    %(xy_coordinate_reference)s
                )
                ON CONFLICT (code) DO UPDATE SET
                    name = EXCLUDED.name,
                    length_x_mm = EXCLUDED.length_x_mm,
                    width_y_mm = EXCLUDED.width_y_mm,
                    height_z_mm = EXCLUDED.height_z_mm,
                    columns_x = EXCLUDED.columns_x,
                    rows_y = EXCLUDED.rows_y,
                    gap_x_mm = EXCLUDED.gap_x_mm,
                    gap_y_mm = EXCLUDED.gap_y_mm,
                    edge_margin_x_mm = EXCLUDED.edge_margin_x_mm,
                    edge_margin_y_mm = EXCLUDED.edge_margin_y_mm,
                    max_levels = EXCLUDED.max_levels,
                    xy_coordinate_reference = EXCLUDED.xy_coordinate_reference,
                    updated_at = now()
                RETURNING id
                """,
                {"code": workspace_code, **workspace},
            )
            workspace_id = cursor.fetchone()[0]

            cursor.execute(
                """
                INSERT INTO container_types (code, name, length_x_mm, width_y_mm, height_z_mm, orientation_description)
                VALUES ('STANDARD', 'Standard container', %(length_x_mm)s, %(width_y_mm)s, %(height_z_mm)s, %(orientation)s)
                ON CONFLICT (code) DO UPDATE SET
                    length_x_mm = EXCLUDED.length_x_mm,
                    width_y_mm = EXCLUDED.width_y_mm,
                    height_z_mm = EXCLUDED.height_z_mm,
                    orientation_description = EXCLUDED.orientation_description,
                    updated_at = now()
                RETURNING id
                """,
                container_type,
            )
            container_type_id = cursor.fetchone()[0]

            zone_ids: dict[str, int] = {}
            for zone in parsed["zones"].values():
                cursor.execute(
                    """
                    INSERT INTO workspace_zones (workspace_id, code, name, origin_x_mm, origin_y_mm, length_x_mm, width_y_mm)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (workspace_id, code) DO UPDATE SET
                        name = EXCLUDED.name,
                        origin_x_mm = EXCLUDED.origin_x_mm,
                        origin_y_mm = EXCLUDED.origin_y_mm,
                        length_x_mm = EXCLUDED.length_x_mm,
                        width_y_mm = EXCLUDED.width_y_mm
                    RETURNING id
                    """,
                    (workspace_id, zone["code"], zone["name"], zone["origin_x_mm"], zone["origin_y_mm"], zone["length_x_mm"], zone["width_y_mm"]),
                )
                zone_ids[zone["code"]] = cursor.fetchone()[0]

            cursor.execute(
                """
                INSERT INTO truck_types (code, name, length_x_mm, width_y_mm, deck_z_mm, max_containers)
                VALUES ('STANDARD-TRUCK', 'Standard transport truck', %s, %s, %s, 1)
                ON CONFLICT (code) DO UPDATE SET
                    length_x_mm = EXCLUDED.length_x_mm,
                    width_y_mm = EXCLUDED.width_y_mm,
                    deck_z_mm = EXCLUDED.deck_z_mm,
                    max_containers = EXCLUDED.max_containers,
                    updated_at = now()
                RETURNING id
                """,
                (transport_layout["length_x_mm"], transport_layout["width_y_mm"], transport_layout["deck_z_mm"]),
            )
            truck_type_id = cursor.fetchone()[0]

            cursor.execute("UPDATE workspace_imports SET is_active = FALSE WHERE workspace_id = %s", (workspace_id,))
            cursor.execute(
                """
                INSERT INTO workspace_imports (
                    workspace_id, source_filename, map_name, schema_version, random_seed, is_active, source_payload
                ) VALUES (%s, %s, %s, %s, %s, FALSE, %s)
                RETURNING id
                """,
                (workspace_id, imported_filename, workspace["name"], schema_version, seed_text, Jsonb(root)),
            )
            import_id = cursor.fetchone()[0]

            cursor.execute("DELETE FROM placements WHERE workspace_id = %s", (workspace_id,))
            cursor.execute("UPDATE positions SET is_active = FALSE WHERE workspace_id = %s", (workspace_id,))
            cursor.execute("UPDATE truck_bays SET is_active = FALSE WHERE workspace_id = %s", (workspace_id,))
            cursor.execute("UPDATE trucks SET is_active = FALSE WHERE workspace_id = %s", (workspace_id,))
            cursor.execute("UPDATE containers SET is_active = FALSE WHERE workspace_id = %s", (workspace_id,))

            for level_number, z_base_mm in enumerate(parsed["z_bases"], start=1):
                cursor.execute(
                    """
                    INSERT INTO workspace_levels (workspace_id, level_number, z_base_mm)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (workspace_id, level_number) DO UPDATE SET z_base_mm = EXCLUDED.z_base_mm
                    """,
                    (workspace_id, level_number, z_base_mm),
                )

            position_ids: dict[str, int] = {}
            for position in parsed["positions"]:
                cursor.execute(
                    """
                    INSERT INTO positions (
                        workspace_id, zone_id, code, grid_column, grid_row, x_mm, y_mm, is_active
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, TRUE)
                    RETURNING id
                    """,
                    (
                        workspace_id,
                        zone_ids["STORAGE"],
                        position["code"],
                        position["grid_column"],
                        position["grid_row"],
                        position["x_mm"],
                        position["y_mm"],
                    ),
                )
                position_ids[position["code"]] = cursor.fetchone()[0]

            container_ids: dict[str, int] = {}
            for code in parsed["containers"]:
                cursor.execute(
                    """
                    INSERT INTO containers (workspace_id, type_id, code, is_active)
                    VALUES (%s, %s, %s, TRUE)
                    ON CONFLICT (workspace_id, code) DO UPDATE SET
                        type_id = EXCLUDED.type_id,
                        is_active = TRUE
                    RETURNING id
                    """,
                    (workspace_id, container_type_id, code),
                )
                container_ids[code] = cursor.fetchone()[0]

            truck_ids: dict[str, int] = {}
            for truck in parsed["trucks"]:
                cursor.execute(
                    """
                    INSERT INTO trucks (workspace_id, type_id, code, is_active)
                    VALUES (%s, %s, %s, TRUE)
                    ON CONFLICT (workspace_id, code) DO UPDATE SET
                        type_id = EXCLUDED.type_id,
                        is_active = TRUE
                    RETURNING id
                    """,
                    (workspace_id, truck_type_id, truck["code"]),
                )
                truck_ids[truck["code"]] = cursor.fetchone()[0]

            bay_codes: dict[str, int] = {}
            for bay in parsed["bays"]:
                cursor.execute(
                    """
                    INSERT INTO truck_bays (
                        workspace_id, zone_id, code, bay_number, x_mm, y_mm,
                        length_x_mm, width_y_mm, truck_id, is_active
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, TRUE)
                    RETURNING id
                    """,
                    (
                        workspace_id,
                        zone_ids["TRANSPORT"],
                        bay["code"],
                        bay["bay_number"],
                        bay["x_mm"],
                        bay["y_mm"],
                        transport_layout["length_x_mm"],
                        transport_layout["width_y_mm"],
                        truck_ids.get(bay["truck_id"]) if bay["truck_id"] else None,
                    ),
                )
                bay_codes[bay["code"]] = cursor.fetchone()[0]

            placement_count = 0
            for position in parsed["positions"]:
                for level_number, code in enumerate(position["levels"], start=1):
                    if code is None:
                        continue
                    cursor.execute(
                        """
                        INSERT INTO placements (container_id, workspace_id, position_id, level_number, truck_id)
                        VALUES (%s, %s, %s, %s, NULL)
                        """,
                        (container_ids[code], workspace_id, position_ids[position["code"]], level_number),
                    )
                    placement_count += 1
            for truck in parsed["trucks"]:
                code = truck["container_id"]
                if code is None:
                    continue
                cursor.execute(
                    """
                    INSERT INTO placements (container_id, workspace_id, position_id, level_number, truck_id)
                    VALUES (%s, %s, NULL, NULL, %s)
                    """,
                    (container_ids[code], workspace_id, truck_ids[truck["code"]]),
                )
                placement_count += 1

            cursor.execute("UPDATE workspace_imports SET is_active = TRUE WHERE id = %s", (import_id,))

    print(
        f"Imported {imported_filename}: {len(parsed['positions'])} storage positions, "
        f"{len(parsed['containers'])} containers, {len(parsed['trucks'])} trucks in "
        f"{len(parsed['bays'])} bays, {placement_count} placements."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Import an initial workspace JSON map into local PostgreSQL.")
    parser.add_argument("map_file", nargs="?", type=Path, default=DEFAULT_MAP)
    parser.add_argument("--workspace-code", default="ROBOTIC-MAIN")
    parser.add_argument("--source-filename")
    args = parser.parse_args()
    source = args.map_file if str(args.map_file) == "-" else args.map_file.resolve()
    import_map(source, args.workspace_code, args.source_filename)


if __name__ == "__main__":
    main()
