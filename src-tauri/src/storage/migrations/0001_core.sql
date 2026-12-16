CREATE TABLE settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;

CREATE TABLE module_registry (
  module_id TEXT PRIMARY KEY NOT NULL,
  desired_enabled INTEGER NOT NULL DEFAULT 1 CHECK(desired_enabled IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;
