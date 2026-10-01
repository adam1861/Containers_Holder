BEGIN;

CREATE TABLE workspaces (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    length_x_mm NUMERIC(10, 2) NOT NULL CHECK (length_x_mm > 0),
    width_y_mm NUMERIC(10, 2) NOT NULL CHECK (width_y_mm > 0),
    height_z_mm NUMERIC(10, 2) CHECK (height_z_mm IS NULL OR height_z_mm > 0),
    columns_x INTEGER NOT NULL CHECK (columns_x > 0),
    rows_y INTEGER NOT NULL CHECK (rows_y > 0),
    gap_x_mm NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (gap_x_mm >= 0),
    gap_y_mm NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (gap_y_mm >= 0),
    edge_margin_x_mm NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (edge_margin_x_mm >= 0),
    edge_margin_y_mm NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (edge_margin_y_mm >= 0),
    max_levels INTEGER NOT NULL CHECK (max_levels > 0),
    units TEXT NOT NULL DEFAULT 'mm' CHECK (units = 'mm'),
    xy_coordinate_reference TEXT NOT NULL DEFAULT 'center of container footprint',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE container_types (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    length_x_mm NUMERIC(10, 2) NOT NULL CHECK (length_x_mm > 0),
    width_y_mm NUMERIC(10, 2) NOT NULL CHECK (width_y_mm > 0),
    height_z_mm NUMERIC(10, 2) NOT NULL CHECK (height_z_mm > 0),
    orientation_description TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspace_levels (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    level_number INTEGER NOT NULL CHECK (level_number > 0),
    z_base_mm NUMERIC(10, 2) NOT NULL CHECK (z_base_mm >= 0),
    PRIMARY KEY (workspace_id, level_number)
);

CREATE TABLE workspace_imports (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    source_filename TEXT NOT NULL,
    map_name TEXT NOT NULL,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    random_seed TEXT,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    source_payload JSONB NOT NULL CHECK (jsonb_typeof(source_payload) = 'object'),
    UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX workspace_imports_one_active_per_workspace
    ON workspace_imports(workspace_id)
    WHERE is_active;

CREATE TABLE positions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    code TEXT NOT NULL,
    grid_column INTEGER NOT NULL CHECK (grid_column > 0),
    grid_row INTEGER NOT NULL CHECK (grid_row > 0),
    x_mm NUMERIC(10, 2) NOT NULL CHECK (x_mm >= 0),
    y_mm NUMERIC(10, 2) NOT NULL CHECK (y_mm >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX positions_active_code_unique
    ON positions(workspace_id, code)
    WHERE is_active;

CREATE UNIQUE INDEX positions_active_grid_cell_unique
    ON positions(workspace_id, grid_column, grid_row)
    WHERE is_active;

CREATE TABLE containers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    type_id BIGINT NOT NULL REFERENCES container_types(id) ON DELETE RESTRICT,
    code TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, code),
    UNIQUE (workspace_id, id)
);

CREATE TABLE placements (
    container_id BIGINT PRIMARY KEY,
    workspace_id BIGINT NOT NULL,
    position_id BIGINT NOT NULL,
    level_number INTEGER NOT NULL CHECK (level_number > 0),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, container_id)
        REFERENCES containers(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, position_id)
        REFERENCES positions(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, level_number)
        REFERENCES workspace_levels(workspace_id, level_number) ON DELETE RESTRICT,
    UNIQUE (position_id, level_number)
);

CREATE INDEX placements_position_index ON placements(workspace_id, position_id, level_number);

CREATE TABLE move_jobs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL,
    import_id BIGINT NOT NULL,
    target_container_id BIGINT NOT NULL,
    destination_position_id BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned'
        CHECK (status IN ('planned', 'queued', 'in_progress', 'completed', 'failed', 'cancelled')),
    requested_by TEXT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    error_message TEXT,
    FOREIGN KEY (workspace_id, import_id)
        REFERENCES workspace_imports(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, target_container_id)
        REFERENCES containers(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, destination_position_id)
        REFERENCES positions(workspace_id, id) ON DELETE RESTRICT,
    UNIQUE (workspace_id, id),
    CHECK (completed_at IS NULL OR started_at IS NOT NULL)
);

CREATE INDEX move_jobs_workspace_recent_index ON move_jobs(workspace_id, requested_at DESC);

CREATE TABLE move_steps (
    job_id BIGINT NOT NULL,
    workspace_id BIGINT NOT NULL,
    step_number INTEGER NOT NULL CHECK (step_number > 0),
    container_id BIGINT NOT NULL,
    from_position_id BIGINT NOT NULL,
    from_level INTEGER NOT NULL CHECK (from_level > 0),
    to_position_id BIGINT NOT NULL,
    to_level INTEGER NOT NULL CHECK (to_level > 0),
    status TEXT NOT NULL DEFAULT 'planned'
        CHECK (status IN ('planned', 'queued', 'in_progress', 'completed', 'failed', 'cancelled')),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    error_message TEXT,
    PRIMARY KEY (job_id, step_number),
    FOREIGN KEY (workspace_id, job_id)
        REFERENCES move_jobs(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, container_id)
        REFERENCES containers(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, from_position_id)
        REFERENCES positions(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, to_position_id)
        REFERENCES positions(workspace_id, id) ON DELETE RESTRICT,
    CHECK (from_position_id <> to_position_id),
    CHECK (completed_at IS NULL OR started_at IS NOT NULL)
);

CREATE INDEX move_steps_status_index ON move_steps(status);

CREATE FUNCTION assert_valid_placement_stack(p_workspace_id BIGINT, p_position_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_max_levels INTEGER;
    v_occupied_count INTEGER;
    v_highest_level INTEGER;
BEGIN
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

CREATE FUNCTION check_placement_stack_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM assert_valid_placement_stack(OLD.workspace_id, OLD.position_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
        PERFORM assert_valid_placement_stack(NEW.workspace_id, NEW.position_id);
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER placements_must_form_contiguous_stacks
AFTER INSERT OR UPDATE OR DELETE ON placements
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_placement_stack_integrity();

COMMIT;
