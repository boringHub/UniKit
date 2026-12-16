mod migration;

use crate::core::{
    ipc::{Appearance, AppearanceSnapshot},
    now_ms,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::{
    fs::{self, OpenOptions},
    io,
    path::Path,
    thread,
};
use tokio::sync::{mpsc, oneshot};

#[derive(Debug)]
pub enum StorageError {
    Io(io::Error),
    Sql(rusqlite::Error),
    InvalidDatabase(&'static str),
    InvalidSetting,
    Conflict,
    Busy,
    Closed,
}

impl From<io::Error> for StorageError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<rusqlite::Error> for StorageError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sql(error)
    }
}

impl std::fmt::Display for StorageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(error) => write!(f, "database I/O failed ({:?})", error.kind()),
            Self::Sql(rusqlite::Error::SqliteFailure(code, _)) => {
                write!(f, "SQLite error {}", code.extended_code)
            }
            Self::Sql(_) => f.write_str("SQLite query failed"),
            Self::InvalidDatabase(reason) => f.write_str(reason),
            Self::InvalidSetting => f.write_str("stored setting is invalid"),
            Self::Conflict => f.write_str("setting revision changed"),
            Self::Busy => f.write_str("database worker queue is full"),
            Self::Closed => f.write_str("database worker stopped"),
        }
    }
}

impl std::error::Error for StorageError {}

type Result<T> = std::result::Result<T, StorageError>;
type Response<T> = oneshot::Sender<Result<T>>;

// Jobs contain only fixed-size typed settings. The bounded queue cannot contain large payloads.
enum Job {
    Appearance(Response<AppearanceSnapshot>),
    SaveAppearance(Appearance, u32, Response<AppearanceSnapshot>),
    SaveShortcut(&'static str, Response<()>),
}

pub const SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_SHORTCUT: &str = "Ctrl+Space";

pub struct Database {
    sender: mpsc::Sender<Job>,
}

impl Database {
    pub fn start(data_dir: &Path) -> Result<(Self, String)> {
        fs::create_dir_all(data_dir)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(data_dir.join("maintenance.lock"))?;
        fs2::FileExt::try_lock_exclusive(&lock)?;
        let path = data_dir.join("unikit.sqlite3");
        let (sender, mut receiver) = mpsc::channel(256);
        let (ready, started) = std::sync::mpsc::sync_channel::<Result<String>>(1);
        thread::Builder::new()
            .name("unikit-db".into())
            .spawn(move || {
                let _lock = lock;
                let initialized = (|| -> Result<_> {
                    let db = migration::open(&path)?;
                    let shortcut = read_setting::<String>(&db, "launcher.shortcut")?
                        .map_or_else(|| DEFAULT_SHORTCUT.into(), |(value, _)| value);
                    Ok((db, shortcut))
                })();
                let db = match initialized {
                    Ok((db, shortcut)) if ready.send(Ok(shortcut.clone())).is_ok() => db,
                    Ok(_) => return,
                    Err(error) => {
                        let _ = ready.send(Err(error));
                        return;
                    }
                };
                while let Some(job) = receiver.blocking_recv() {
                    match job {
                        Job::Appearance(reply) => {
                            let _ = reply.send(appearance(&db));
                        }
                        Job::SaveAppearance(value, expected, reply) => {
                            let _ = reply.send(save_appearance(&db, value, expected));
                        }
                        Job::SaveShortcut(shortcut, reply) => {
                            let _ = reply.send(save_shortcut(&db, shortcut));
                        }
                    }
                }
            })?;
        let shortcut = started.recv().map_err(|_| StorageError::Closed)??;
        Ok((Self { sender }, shortcut))
    }

    async fn submit<T>(&self, make_job: impl FnOnce(Response<T>) -> Job) -> Result<T> {
        let (reply, receiver) = oneshot::channel();
        self.sender
            .try_send(make_job(reply))
            .map_err(|error| match error {
                mpsc::error::TrySendError::Full(_) => StorageError::Busy,
                mpsc::error::TrySendError::Closed(_) => StorageError::Closed,
            })?;
        receiver.await.map_err(|_| StorageError::Closed)?
    }

    pub async fn appearance(&self) -> Result<AppearanceSnapshot> {
        self.submit(Job::Appearance).await
    }

    pub async fn save_appearance(
        &self,
        value: Appearance,
        expected: u32,
    ) -> Result<AppearanceSnapshot> {
        self.submit(|reply| Job::SaveAppearance(value, expected, reply))
            .await
    }

    pub async fn save_shortcut(&self, shortcut: &'static str) -> Result<()> {
        self.submit(|reply| Job::SaveShortcut(shortcut, reply))
            .await
    }
}

fn read_setting<T: serde::de::DeserializeOwned>(
    db: &Connection,
    key: &str,
) -> Result<Option<(T, u32)>> {
    let row = db
        .query_row(
            "SELECT value_json, revision, schema_version FROM settings WHERE key = ?1",
            [key],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, u32>(1)?,
                    row.get::<_, u32>(2)?,
                ))
            },
        )
        .optional()?;
    row.map(|(json, revision, version)| {
        if version != 1 {
            return Err(StorageError::InvalidSetting);
        }
        let value = serde_json::from_str(&json).map_err(|_| StorageError::InvalidSetting)?;
        Ok((value, revision))
    })
    .transpose()
}

fn appearance(db: &Connection) -> Result<AppearanceSnapshot> {
    let (value, revision) = read_setting(db, "appearance")?.unwrap_or_default();
    Ok(AppearanceSnapshot { value, revision })
}

fn save_appearance(
    db: &Connection,
    value: Appearance,
    expected: u32,
) -> Result<AppearanceSnapshot> {
    let revision = expected.checked_add(1).ok_or(StorageError::Conflict)?;
    let json = serde_json::to_string(&value).map_err(|_| StorageError::InvalidSetting)?;
    let changed = if expected == 0 {
        db.execute("INSERT INTO settings (key, value_json, updated_at) VALUES ('appearance', ?1, ?2) ON CONFLICT(key) DO NOTHING", params![json, now_ms()])?
    } else {
        db.execute("UPDATE settings SET value_json = ?1, revision = ?2, updated_at = ?3 WHERE key = 'appearance' AND revision = ?4 AND schema_version = 1",
            params![json, revision, now_ms(), expected])?
    };
    if changed == 0 {
        return Err(StorageError::Conflict);
    }
    Ok(AppearanceSnapshot { value, revision })
}

fn save_shortcut(db: &Connection, shortcut: &str) -> Result<()> {
    let json = serde_json::to_string(shortcut).map_err(|_| StorageError::InvalidSetting)?;
    let changed = db.execute("INSERT INTO settings (key, value_json, updated_at) VALUES ('launcher.shortcut', ?1, ?2)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at,
        revision = settings.revision + 1 WHERE settings.schema_version = 1", params![json, now_ms()])?;
    if changed == 0 {
        return Err(StorageError::InvalidSetting);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appearance_survives_reopen_and_stale_writes_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.sqlite3");
        let db = migration::open(&path).unwrap();
        assert_eq!(appearance(&db).unwrap().revision, 0);
        let value = Appearance {
            reduce_transparency: true,
            reduce_motion: false,
        };
        assert_eq!(save_appearance(&db, value, 0).unwrap().revision, 1);
        assert!(matches!(
            save_appearance(&db, Appearance::default(), 0),
            Err(StorageError::Conflict)
        ));
        drop(db);
        let db = migration::open(&path).unwrap();
        assert_eq!(appearance(&db).unwrap().value, value);
    }
}
