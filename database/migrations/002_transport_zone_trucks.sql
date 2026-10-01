BEGIN;

CREATE TABLE workspace_zones (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    code TEXT NOT NULL CHECK (code IN ('STORAGE', 'TRANSPORT')),
    name TEXT NOT NULL,
    origin_x_mm NUMERIC(10, 2) NOT NULL CHECK (origin_x_mm >= 0),
    origin_y_mm NUMERIC(10, 2) NOT NULL CHECK (origin_y_mm >= 0),
    length_x_mm NUMERIC(10, 2) NOT NULL CHECK (length_x_mm > 0),
    width_y_mm NUMERIC(10, 2) NOT NULL CHECK (width_y_mm > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, code),
    UNIQUE (workspace_id, id)
);

INSERT INTO workspace_zones (workspace_id, code, name, origin_x_mm, origin_y_mm, length_x_mm, width_y_mm)
SELECT id, 'STORAGE', 'Storage zone', 0, 0, length_x_mm - 200, width_y_mm
FROM workspaces
WHERE length_x_mm > 200;

INSERT INTO workspace_zones (workspace_id, code, name, origin_x_mm, origin_y_mm, length_x_mm, width_y_mm)
SELECT id, 'TRANSPORT', 'Transport zone', length_x_mm - 200, 0, 200, width_y_mm
FROM workspaces
WHERE length_x_mm > 200;

ALTER TABLE positions ADD COLUMN zone_id BIGINT;
UPDATE positions p
SET zone_id = z.id
FROM workspace_zones z
WHERE z.workspace_id = p.workspace_id
  AND z.code = 'STORAGE';
ALTER TABLE positions ALTER COLUMN zone_id SET NOT NULL;
ALTER TABLE positions
    ADD CONSTRAINT positions_workspace_zone_fk
    FOREIGN KEY (workspace_id, zone_id)
    REFERENCES workspace_zones(workspace_id, id) ON DELETE RESTRICT;

CREATE TABLE truck_types (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    length_x_mm NUMERIC(10, 2) NOT NULL CHECK (length_x_mm > 0),
    width_y_mm NUMERIC(10, 2) NOT NULL CHECK (width_y_mm > 0),
    deck_z_mm NUMERIC(10, 2) NOT NULL CHECK (deck_z_mm >= 0),
    max_containers INTEGER NOT NULL DEFAULT 1 CHECK (max_containers = 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trucks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    type_id BIGINT NOT NULL REFERENCES truck_types(id) ON DELETE RESTRICT,
    code TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, code)
);

CREATE TABLE truck_bays (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL,
    zone_id BIGINT NOT NULL,
    code TEXT NOT NULL,
    bay_number INTEGER NOT NULL CHECK (bay_number > 0),
    x_mm NUMERIC(10, 2) NOT NULL CHECK (x_mm >= 0),
    y_mm NUMERIC(10, 2) NOT NULL CHECK (y_mm >= 0),
    length_x_mm NUMERIC(10, 2) NOT NULL CHECK (length_x_mm > 0),
    width_y_mm NUMERIC(10, 2) NOT NULL CHECK (width_y_mm > 0),
    truck_id BIGINT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, zone_id)
        REFERENCES workspace_zones(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, truck_id)
        REFERENCES trucks(workspace_id, id) ON DELETE RESTRICT,
    UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX truck_bays_active_code_unique
    ON truck_bays(workspace_id, code)
    WHERE is_active;

CREATE UNIQUE INDEX truck_bays_active_number_unique
    ON truck_bays(workspace_id, bay_number)
    WHERE is_active;

CREATE UNIQUE INDEX truck_bays_active_truck_unique
    ON truck_bays(workspace_id, truck_id)
    WHERE is_active AND truck_id IS NOT NULL;

ALTER TABLE placements ALTER COLUMN position_id DROP NOT NULL;
ALTER TABLE placements ALTER COLUMN level_number DROP NOT NULL;
ALTER TABLE placements ADD COLUMN truck_id BIGINT;
ALTER TABLE placements
    ADD CONSTRAINT placements_one_location_check
    CHECK (
        (position_id IS NOT NULL AND truck_id IS NULL AND level_number IS NOT NULL)
        OR (position_id IS NULL AND truck_id IS NOT NULL AND level_number IS NULL)
    ),
    ADD CONSTRAINT placements_workspace_truck_fk
    FOREIGN KEY (workspace_id, truck_id)
    REFERENCES trucks(workspace_id, id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX placements_one_load_per_truck
    ON placements(truck_id)
    WHERE truck_id IS NOT NULL;

CREATE INDEX placements_truck_index ON placements(workspace_id, truck_id) WHERE truck_id IS NOT NULL;

ALTER TABLE move_jobs ALTER COLUMN destination_position_id DROP NOT NULL;
ALTER TABLE move_jobs ADD COLUMN destination_truck_id BIGINT;
ALTER TABLE move_jobs
    ADD CONSTRAINT move_jobs_one_destination_check
    CHECK ((destination_position_id IS NOT NULL) <> (destination_truck_id IS NOT NULL)),
    ADD CONSTRAINT move_jobs_workspace_truck_fk
    FOREIGN KEY (workspace_id, destination_truck_id)
    REFERENCES trucks(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE move_steps
    ALTER COLUMN from_position_id DROP NOT NULL,
    ALTER COLUMN from_level DROP NOT NULL,
    ALTER COLUMN to_position_id DROP NOT NULL,
    ALTER COLUMN to_level DROP NOT NULL;
ALTER TABLE move_steps
    ADD COLUMN from_truck_id BIGINT,
    ADD COLUMN to_truck_id BIGINT,
    ADD CONSTRAINT move_steps_from_one_location_check
    CHECK (
        (from_position_id IS NOT NULL AND from_truck_id IS NULL AND from_level IS NOT NULL)
        OR (from_position_id IS NULL AND from_truck_id IS NOT NULL AND from_level IS NULL)
    ),
    ADD CONSTRAINT move_steps_to_one_location_check
    CHECK (
        (to_position_id IS NOT NULL AND to_truck_id IS NULL AND to_level IS NOT NULL)
        OR (to_position_id IS NULL AND to_truck_id IS NOT NULL AND to_level IS NULL)
    ),
    ADD CONSTRAINT move_steps_different_locations_check
    CHECK (
        from_position_id IS DISTINCT FROM to_position_id
        OR from_truck_id IS DISTINCT FROM to_truck_id
    ),
    ADD CONSTRAINT move_steps_from_workspace_truck_fk
    FOREIGN KEY (workspace_id, from_truck_id)
    REFERENCES trucks(workspace_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT move_steps_to_workspace_truck_fk
    FOREIGN KEY (workspace_id, to_truck_id)
    REFERENCES trucks(workspace_id, id) ON DELETE RESTRICT;

CREATE INDEX move_steps_from_truck_index ON move_steps(workspace_id, from_truck_id) WHERE from_truck_id IS NOT NULL;
CREATE INDEX move_steps_to_truck_index ON move_steps(workspace_id, to_truck_id) WHERE to_truck_id IS NOT NULL;

CREATE OR REPLACE FUNCTION assert_valid_placement_stack(p_workspace_id BIGINT, p_position_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_max_levels INTEGER;
    v_occupied_count INTEGER;
    v_highest_level INTEGER;
BEGIN
    IF p_position_id IS NULL THEN
        RETURN;
    END IF;

    SELECT max_levels INTO v_max_levels
    FROM workspaces
    WHERE id = p_workspace_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT count(container_id), coalesce(max(level_number), 0)
    INTO v_occupied_count, v_highest_level
    FROM placements
    WHERE workspace_id = p_workspace_id
      AND position_id = p_position_id;

    IF v_highest_level > v_max_levels THEN
        RAISE EXCEPTION 'Position % exceeds workspace maximum level %', p_position_id, v_max_levels
            USING ERRCODE = '23514';
    END IF;

    IF v_occupied_count <> v_highest_level THEN
        RAISE EXCEPTION 'Position % must have contiguous occupied levels starting at level 1', p_position_id
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE FUNCTION check_placement_truck_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'DELETE' AND NEW.truck_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1
            FROM trucks t
            JOIN truck_bays b
              ON b.workspace_id = t.workspace_id
             AND b.truck_id = t.id
             AND b.is_active
            WHERE t.workspace_id = NEW.workspace_id
              AND t.id = NEW.truck_id
              AND t.is_active
        ) THEN
            RAISE EXCEPTION 'Truck % must be active and assigned to a current bay before loading a container', NEW.truck_id
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER placements_truck_must_be_present
AFTER INSERT OR UPDATE ON placements
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_placement_truck_integrity();

COMMIT;
