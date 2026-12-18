mod launcher;
mod migration;
mod tools;

use crate::core::{
    ipc::{
        Appearance, AppearancePatch, AppearanceSnapshot, CardId, OverviewCardSettings,
        OverviewCards,
    },
    launcher::{CardPosition, LauncherChange, LauncherPreferences, LauncherSnapshot},
    now_ms,
    tools::{ToolAppearanceSnapshot, ToolWindowState},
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

pub struct AppearanceUpdate {
    pub appearance: AppearanceSnapshot,
    pub tools: Option<ToolAppearanceSnapshot>,
}

enum Job {
    Appearance(Response<AppearanceSnapshot>),
    SaveAppearance(AppearancePatch, Response<AppearanceUpdate>),
    OverviewCards(Response<OverviewCardSettings>),
    SaveOverviewCards(OverviewCards, u32, Response<OverviewCardSettings>),
    SaveShortcut(String, Response<()>),
    Launcher(Response<LauncherSnapshot>),
    ChangeLauncher(LauncherChange, Response<()>),
    SavePosition(CardPosition, Response<()>),
    ToolAppearance(Response<ToolAppearanceSnapshot>),
    SaveToolAppearance(ToolAppearanceSnapshot, Response<ToolAppearanceSnapshot>),
    ToolWindow(&'static str, Response<ToolWindowState>),
    PinTool(&'static str, bool, Response<()>),
    ResizeTool(&'static str, u32, u32),
}

pub const SCHEMA_VERSION: u32 = 2;
pub const DEFAULT_SHORTCUT: &str = "Ctrl+Space";
const OVERVIEW_CARDS_KEY: &str = "dashboard.cards";

pub struct Database {
    sender: mpsc::Sender<Job>,
}

#[derive(Clone)]
pub struct Startup {
    pub shortcut: String,
    pub preferences: LauncherPreferences,
    pub position: Option<CardPosition>,
    pub cards: OverviewCards,
}

impl Database {
    pub fn start(data_dir: &Path) -> Result<(Self, Startup)> {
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
        let (ready, started) = std::sync::mpsc::sync_channel::<Result<Startup>>(1);
        thread::Builder::new()
            .name("unikit-db".into())
            .spawn(move || {
                let _lock = lock;
                let initialized = (|| -> Result<_> {
                    let db = migration::open(&path)?;
                    let shortcut = read_setting::<String>(&db, "launcher.shortcut")?
                        .map_or_else(|| DEFAULT_SHORTCUT.into(), |(value, _)| value);
                    let preferences = launcher::preferences(&db)?.0;
                    let position = read_setting(&db, "launcher.position")?.map(|(value, _)| value);
                    let cards = overview_cards(&db)
                        .map(|settings| settings.value)
                        .unwrap_or_default();
                    Ok((
                        db,
                        Startup {
                            shortcut,
                            preferences,
                            position,
                            cards,
                        },
                    ))
                })();
                let mut db = match initialized {
                    Ok((db, startup)) if ready.send(Ok(startup.clone())).is_ok() => db,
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
                        Job::SaveAppearance(patch, reply) => {
                            let _ = reply.send(apply_appearance(&mut db, patch));
                        }
                        Job::OverviewCards(reply) => {
                            let _ = reply.send(overview_cards(&db));
                        }
                        Job::SaveOverviewCards(value, expected, reply) => {
                            let _ = reply.send(save_overview_cards(&db, value, expected));
                        }
                        Job::SaveShortcut(shortcut, reply) => {
                            let _ = reply.send(save_shortcut(&db, &shortcut));
                        }
                        Job::Launcher(reply) => {
                            let _ = reply.send(launcher::snapshot(&db));
                        }
                        Job::ChangeLauncher(change, reply) => {
                            let _ = reply.send(launcher::change(&mut db, change));
                        }
                        Job::SavePosition(position, reply) => {
                            let _ = reply.send(launcher::save_position(&db, position));
                        }
                        Job::ToolAppearance(reply) => {
                            let _ = reply.send(tools::appearance(&db));
                        }
                        Job::SaveToolAppearance(snapshot, reply) => {
                            let _ = reply.send(tools::save_appearance(&db, snapshot));
                        }
                        Job::ToolWindow(id, reply) => {
                            let _ = reply.send(tools::window(&db, id).map(|(state, _)| state));
                        }
                        Job::PinTool(id, pinned, reply) => {
                            let _ =
                                reply.send(tools::update(&db, id, |state| state.pinned = pinned));
                        }
                        Job::ResizeTool(id, width, height) => {
                            if let Err(error) = tools::update(&db, id, |state| {
                                state.width = width;
                                state.height = height;
                            }) {
                                eprintln!("UniKit could not save tool size: {error}");
                            }
                        }
                    }
                }
            })?;
        let startup = started.recv().map_err(|_| StorageError::Closed)??;
        Ok((Self { sender }, startup))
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

    pub async fn save_appearance(&self, patch: AppearancePatch) -> Result<AppearanceUpdate> {
        self.submit(|reply| Job::SaveAppearance(patch, reply)).await
    }

    pub async fn save_shortcut(&self, shortcut: &str) -> Result<()> {
        self.submit(|reply| Job::SaveShortcut(shortcut.into(), reply))
            .await
    }

    pub async fn launcher(&self) -> Result<LauncherSnapshot> {
        self.submit(Job::Launcher).await
    }

    pub async fn change_launcher(&self, change: LauncherChange) -> Result<()> {
        self.submit(|reply| Job::ChangeLauncher(change, reply))
            .await
    }

    pub async fn save_position(&self, position: CardPosition) -> Result<()> {
        self.submit(|reply| Job::SavePosition(position, reply))
            .await
    }

    pub async fn tool_appearance(&self) -> Result<ToolAppearanceSnapshot> {
        self.submit(Job::ToolAppearance).await
    }

    pub async fn save_tool_appearance(
        &self,
        snapshot: ToolAppearanceSnapshot,
    ) -> Result<ToolAppearanceSnapshot> {
        self.submit(|reply| Job::SaveToolAppearance(snapshot, reply))
            .await
    }

    pub async fn tool_window(&self, id: &'static str) -> Result<ToolWindowState> {
        self.submit(|reply| Job::ToolWindow(id, reply)).await
    }

    pub async fn pin_tool(&self, id: &'static str, pinned: bool) -> Result<()> {
        self.submit(|reply| Job::PinTool(id, pinned, reply)).await
    }

    pub fn resize_tool(&self, id: &'static str, width: u32, height: u32) {
        if self
            .sender
            .try_send(Job::ResizeTool(id, width, height))
            .is_err()
        {
            eprintln!("UniKit could not queue tool size");
        }
    }

    pub async fn overview_cards(&self) -> Result<OverviewCardSettings> {
        self.submit(Job::OverviewCards).await
    }

    pub async fn save_overview_cards(
        &self,
        value: OverviewCards,
        expected: u32,
    ) -> Result<OverviewCardSettings> {
        self.submit(|reply| Job::SaveOverviewCards(value, expected, reply))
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
    let (value, revision) = read_setting::<Appearance>(db, "appearance")?.unwrap_or_default();
    if !value.style.valid() {
        return Err(StorageError::InvalidSetting);
    }
    Ok(AppearanceSnapshot { value, revision })
}

fn save_appearance(
    db: &Connection,
    value: Appearance,
    expected: u32,
) -> Result<AppearanceSnapshot> {
    if !value.style.valid() {
        return Err(StorageError::InvalidSetting);
    }
    let revision = save_setting(db, "appearance", &value, expected)?;
    Ok(AppearanceSnapshot { value, revision })
}

fn apply_appearance(db: &mut Connection, patch: AppearancePatch) -> Result<AppearanceUpdate> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let appearance = save_appearance(&tx, patch.value, patch.expected_revision)?;
    let tools = if patch.apply_to_all {
        launcher::follow_global(&tx)?;
        let mut snapshot = tools::appearance(&tx)?;
        if !snapshot.value.follow_global {
            snapshot.value.follow_global = true;
            snapshot = tools::save_appearance(&tx, snapshot)?;
        }
        Some(snapshot)
    } else {
        None
    };
    tx.commit()?;
    Ok(AppearanceUpdate { appearance, tools })
}

fn overview_cards(db: &Connection) -> Result<OverviewCardSettings> {
    #[derive(serde::Deserialize)]
    #[serde(untagged, deny_unknown_fields)]
    enum StoredCards {
        Layout(OverviewCards),
        Legacy {
            cpu: bool,
            memory: bool,
            storage: bool,
            network: bool,
            device: bool,
        },
    }
    let mut value = OverviewCards::default();
    let revision = if let Some((stored, revision)) = read_setting(db, OVERVIEW_CARDS_KEY)? {
        match stored {
            StoredCards::Layout(layout) if layout.valid() => value = layout,
            StoredCards::Layout(_) => return Err(StorageError::InvalidSetting),
            StoredCards::Legacy {
                cpu,
                memory,
                storage,
                network,
                device,
            } => {
                for item in &mut value.items {
                    item.visible = match item.id {
                        CardId::Cpu => cpu,
                        CardId::Memory => memory,
                        CardId::Storage => storage,
                        CardId::Network => network,
                        CardId::Device => device,
                        CardId::Gpu => false,
                    };
                }
            }
        }
        revision
    } else {
        0
    };
    Ok(OverviewCardSettings {
        value,
        defaults: OverviewCards::default(),
        revision,
    })
}

fn save_overview_cards(
    db: &Connection,
    value: OverviewCards,
    expected: u32,
) -> Result<OverviewCardSettings> {
    if !value.valid() {
        return Err(StorageError::InvalidSetting);
    }
    let revision = save_setting(db, OVERVIEW_CARDS_KEY, &value, expected)?;
    Ok(OverviewCardSettings {
        value,
        defaults: OverviewCards::default(),
        revision,
    })
}

fn save_setting(
    db: &Connection,
    key: &str,
    value: &impl serde::Serialize,
    expected: u32,
) -> Result<u32> {
    let revision = expected.checked_add(1).ok_or(StorageError::Conflict)?;
    let json = serde_json::to_string(value).map_err(|_| StorageError::InvalidSetting)?;
    let changed = if expected == 0 {
        db.execute("INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING", params![key, json, now_ms()])?
    } else {
        db.execute("UPDATE settings SET value_json = ?1, revision = ?2, updated_at = ?3 WHERE key = ?4 AND revision = ?5 AND schema_version = 1",
            params![json, revision, now_ms(), key, expected])?
    };
    if changed == 0 {
        return Err(StorageError::Conflict);
    }
    Ok(revision)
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
    use crate::core::{launcher::LauncherAccent, tools::ToolAppearance};

    #[test]
    fn only_explicit_presets_relink_windows_and_preserve_custom_settings() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = migration::open(&dir.path().join("preset.sqlite3")).unwrap();
        let custom = ToolAppearance {
            follow_global: false,
            accent: LauncherAccent::Jade,
            opacity: 63,
            ..Default::default()
        };
        let local = LauncherPreferences {
            follow_global: false,
            accent: LauncherAccent::Amber,
            card_appearance: Some(custom),
            card_visible: true,
            always_on_top: false,
            recent_limit: 20,
            ..Default::default()
        };
        launcher::change(
            &mut db,
            LauncherChange::Configure {
                value: local,
                revision: 0,
            },
        )
        .unwrap();
        let tools = ToolAppearanceSnapshot {
            value: custom,
            revision: 0,
        };
        tools::save_appearance(&db, tools).unwrap();
        let patch = |expected_revision, apply_to_all| AppearancePatch {
            value: Appearance::default(),
            expected_revision,
            apply_to_all,
        };
        let normal = apply_appearance(&mut db, patch(0, false)).unwrap();
        assert!(normal.tools.is_none());
        assert_eq!(launcher::preferences(&db).unwrap(), (local, 1));
        assert_eq!(tools::appearance(&db).unwrap().value, custom);
        assert!(matches!(
            apply_appearance(&mut db, patch(0, true)),
            Err(StorageError::Conflict)
        ));
        let linked = ToolAppearance {
            follow_global: true,
            ..custom
        };
        let expected = LauncherPreferences {
            follow_global: true,
            card_appearance: Some(linked),
            ..local
        };
        for revision in [1, 2] {
            let update = apply_appearance(&mut db, patch(revision, true)).unwrap();
            assert_eq!(update.appearance.revision, revision + 1);
            assert_eq!(update.tools.unwrap().value, linked);
            assert_eq!(tools::appearance(&db).unwrap().revision, 2);
            assert_eq!(launcher::preferences(&db).unwrap(), (expected, 2));
        }
    }

    #[test]
    fn invalid_tool_settings_roll_back_the_entire_preset() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = migration::open(&dir.path().join("rollback.sqlite3")).unwrap();
        let local = LauncherPreferences {
            follow_global: false,
            ..Default::default()
        };
        save_setting(&db, "launcher.preferences", &local, 0).unwrap();
        save_setting(&db, "tools.appearance", &serde_json::json!({}), 0).unwrap();
        let patch = AppearancePatch {
            value: Appearance::default(),
            expected_revision: 0,
            apply_to_all: true,
        };
        assert!(matches!(
            apply_appearance(&mut db, patch),
            Err(StorageError::InvalidSetting)
        ));
        assert_eq!(appearance(&db).unwrap().revision, 0);
        assert_eq!(launcher::preferences(&db).unwrap(), (local, 1));
    }

    #[test]
    fn appearance_survives_reopen_and_stale_writes_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.sqlite3");
        let db = migration::open(&path).unwrap();
        assert_eq!(appearance(&db).unwrap().revision, 0);
        let mut value = Appearance {
            reduce_transparency: true,
            ..Default::default()
        };
        value.style.window_radius = 40;
        value.style.card_radius = 0;
        value.style.accent = crate::core::launcher::LauncherAccent::Rose;
        assert_eq!(save_appearance(&db, value, 0).unwrap().revision, 1);
        assert!(matches!(
            save_appearance(&db, Appearance::default(), 0),
            Err(StorageError::Conflict)
        ));
        drop(db);
        let db = migration::open(&path).unwrap();
        assert_eq!(appearance(&db).unwrap().value, value);
    }

    #[test]
    fn legacy_effects_survive_and_invalid_styles_do_not_overwrite_them() {
        let dir = tempfile::tempdir().unwrap();
        let db = migration::open(&dir.path().join("legacy.sqlite3")).unwrap();
        let old = serde_json::json!({ "reduceMotion":true, "reduceTransparency":false });
        save_setting(&db, "appearance", &old, 0).unwrap();
        let snapshot = appearance(&db).unwrap();
        assert!(snapshot.value.reduce_motion);
        assert_eq!(snapshot.value.style, Default::default());
        for (opacity, window, card) in [(9, 24, 18), (101, 24, 18), (95, 41, 18), (95, 24, 33)] {
            let mut invalid = snapshot.value;
            invalid.style.opacity = opacity;
            invalid.style.window_radius = window;
            invalid.style.card_radius = card;
            assert!(matches!(
                save_appearance(&db, invalid, 1),
                Err(StorageError::InvalidSetting)
            ));
        }
        assert_eq!(appearance(&db).unwrap().revision, 1);
    }

    #[test]
    fn overview_card_visibility_survives_restart_and_cas_preserves_newer_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.sqlite3");
        let db = migration::open(&path).unwrap();
        let initial = overview_cards(&db).unwrap();
        assert_eq!(initial.value, initial.defaults);
        assert_eq!(initial.revision, 0);
        let mut hidden = initial.value;
        for item in &mut hidden.items {
            item.visible = false;
        }
        hidden.items.swap(1, 3);
        hidden.items[0].size = crate::core::ipc::CardSize::Large;
        hidden.interval_seconds = 2;
        assert_eq!(save_overview_cards(&db, hidden, 0).unwrap().revision, 1);
        drop(db);

        let db = migration::open(&path).unwrap();
        assert!(matches!(
            save_overview_cards(&db, initial.defaults, 0),
            Err(StorageError::Conflict)
        ));
        assert_eq!(overview_cards(&db).unwrap().value, hidden);
        let restored = save_overview_cards(&db, initial.defaults, 1).unwrap();
        assert_eq!(restored.value, initial.value);
        assert_eq!(restored.revision, 2);
    }

    #[test]
    fn legacy_visibility_is_preserved_and_invalid_layouts_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let db = migration::open(&dir.path().join("settings.sqlite3")).unwrap();
        save_setting(&db, OVERVIEW_CARDS_KEY, &serde_json::json!({"cpu":true,"memory":false,"network":false,"device":true,"storage":false}), 0).unwrap();
        let saved = overview_cards(&db).unwrap();
        assert_eq!(
            saved.value.items.map(|item| item.visible),
            [true, false, false, false, false, true]
        );
        let mut invalid = saved.value;
        invalid.items[2] = invalid.items[1];
        assert!(save_overview_cards(&db, invalid, 1).is_err());
        invalid = saved.value;
        invalid.interval_seconds = 0;
        assert!(save_overview_cards(&db, invalid, 1).is_err());
        assert_eq!(overview_cards(&db).unwrap().revision, 1);
    }
}
