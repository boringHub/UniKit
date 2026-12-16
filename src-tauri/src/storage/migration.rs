use super::{Result, SCHEMA_VERSION, StorageError};
use crate::core::now_ms;
use rusqlite::{
    Connection, OpenFlags, TransactionBehavior, config::DbConfig, limits::Limit, params,
};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    time::{Duration, Instant},
};

const BOOTSTRAP: &str = include_str!("migrations/bootstrap.sql");
const CORE: &str = include_str!("migrations/0001_core.sql");
const NAME: &str = "0001_core.sql";

pub(super) fn open(path: &Path) -> Result<Connection> {
    if path.try_exists()? {
        let probe = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        configure(&probe)?;
        inspect(&probe)?;
    }
    let mut db = Connection::open(path)?;
    configure(&db)?;
    let initialized = inspect(&db)?;
    let mode: String = db.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
    if mode != "wal" {
        return Err(StorageError::InvalidDatabase(
            "SQLite WAL initialization failed",
        ));
    }
    db.execute_batch("PRAGMA synchronous = FULL; PRAGMA wal_autocheckpoint = 1000;")?;
    if !initialized {
        let start = Instant::now();
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(BOOTSTRAP)?;
        tx.execute_batch(CORE)?;
        let violations =
            tx.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get::<_, u32>(0)
            })?;
        if violations != 0 {
            return Err(StorageError::InvalidDatabase(
                "migration foreign-key check failed",
            ));
        }
        tx.execute(
            "INSERT INTO schema_migrations VALUES (1, ?1, ?2, ?3, ?4)",
            params![
                NAME,
                checksum(),
                now_ms(),
                start.elapsed().as_millis() as i64
            ],
        )?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()?;
    }
    inspect(&db)?;
    let check: String = db.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if check != "ok" {
        return Err(StorageError::InvalidDatabase(
            "SQLite integrity check failed",
        ));
    }
    Ok(db)
}

fn configure(db: &Connection) -> Result<()> {
    db.busy_timeout(Duration::from_secs(5))?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    db.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, 64 * 1024)?;
    db.set_limit(Limit::SQLITE_LIMIT_VARIABLE_NUMBER, 128)?;
    db.pragma_update(None, "foreign_keys", true)?;
    Ok(())
}

fn checksum() -> String {
    format!("{:x}", Sha256::digest(CORE.as_bytes()))
}

fn schema(db: &Connection) -> Result<Vec<(String, String)>> {
    let mut stmt = db.prepare(
        "SELECT name, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name",
    )?;
    let entries = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(entries.collect::<rusqlite::Result<_>>()?)
}

fn inspect(db: &Connection) -> Result<bool> {
    let version = db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    if version > i64::from(SCHEMA_VERSION) {
        return Err(StorageError::InvalidDatabase(
            "database was created by a newer UniKit version",
        ));
    }
    let actual = schema(db)?;
    if version == 0 && actual.is_empty() {
        return Ok(false);
    }
    let expected = Connection::open_in_memory()?;
    expected.execute_batch(BOOTSTRAP)?;
    expected.execute_batch(CORE)?;
    if version != i64::from(SCHEMA_VERSION) || actual != schema(&expected)? {
        return Err(StorageError::InvalidDatabase(
            "database schema does not match UniKit migration 1",
        ));
    }
    let mut stmt =
        db.prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;
    if rows.collect::<rusqlite::Result<Vec<_>>>()? != [(1, NAME.to_owned(), checksum())] {
        return Err(StorageError::InvalidDatabase(
            "database migration history or checksum differs",
        ));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_future_version_without_replacing_the_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("future.sqlite3");
        let db = Connection::open(&path).unwrap();
        db.pragma_update(None, "user_version", 99).unwrap();
        drop(db);
        let before = std::fs::read(&path).unwrap();
        assert!(matches!(open(&path), Err(StorageError::InvalidDatabase(_))));
        assert_eq!(before, std::fs::read(&path).unwrap());
    }

    #[test]
    fn rejects_checksum_drift_and_unrelated_databases() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("edited.sqlite3");
        let db = open(&path).unwrap();
        db.execute(
            "UPDATE schema_migrations SET checksum = ?1",
            ["0".repeat(64)],
        )
        .unwrap();
        drop(db);
        assert!(matches!(open(&path), Err(StorageError::InvalidDatabase(_))));
        let other = dir.path().join("other.sqlite3");
        let db = Connection::open(&other).unwrap();
        db.execute_batch("CREATE TABLE unrelated (value TEXT)")
            .unwrap();
        drop(db);
        assert!(matches!(
            open(&other),
            Err(StorageError::InvalidDatabase(_))
        ));
    }
}
