CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY CHECK(version > 0),
  name TEXT NOT NULL,
  checksum TEXT NOT NULL CHECK(length(checksum) = 64),
  applied_at INTEGER NOT NULL CHECK(applied_at >= 0),
  duration_ms INTEGER NOT NULL CHECK(duration_ms >= 0)
) STRICT;
