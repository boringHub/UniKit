CREATE TABLE dashboard_layouts (
  layout_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  grid_columns INTEGER NOT NULL DEFAULT 4 CHECK(grid_columns BETWEEN 1 AND 12),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;
CREATE UNIQUE INDEX uq_dashboard_default ON dashboard_layouts(is_default) WHERE is_default=1;

CREATE TABLE dashboard_items (
  item_id TEXT PRIMARY KEY NOT NULL,
  layout_id TEXT NOT NULL REFERENCES dashboard_layouts(layout_id) ON DELETE CASCADE,
  capability_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  col INTEGER NOT NULL CHECK(col >= 0),
  row INTEGER NOT NULL CHECK(row >= 0),
  width INTEGER NOT NULL CHECK(width BETWEEN 1 AND 12),
  height INTEGER NOT NULL CHECK(height BETWEEN 1 AND 12),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
  config_schema_version INTEGER NOT NULL DEFAULT 1 CHECK(config_schema_version > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0),
  UNIQUE(layout_id,position)
) STRICT;
CREATE INDEX idx_dashboard_capability ON dashboard_items(capability_id);

CREATE TABLE recent_items (
  capability_id TEXT PRIMARY KEY NOT NULL,
  last_used_at INTEGER NOT NULL CHECK(last_used_at >= 0),
  use_count INTEGER NOT NULL DEFAULT 1 CHECK(use_count > 0)
) STRICT;
CREATE INDEX idx_recent_time ON recent_items(last_used_at DESC,capability_id);

CREATE TABLE favorites (
  capability_id TEXT PRIMARY KEY NOT NULL,
  position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0)
) STRICT;
