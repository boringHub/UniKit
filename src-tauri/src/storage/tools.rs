use super::{Connection, Result, StorageError, read_setting, save_setting};
use crate::core::tools::{ToolAppearance, ToolAppearanceSnapshot, ToolWindowState};

const APPEARANCE: &str = "tools.appearance";

pub(super) fn appearance(db: &Connection) -> Result<ToolAppearanceSnapshot> {
    let (value, revision) = read_setting::<ToolAppearance>(db, APPEARANCE)?.unwrap_or_default();
    if !value.valid() {
        return Err(StorageError::InvalidSetting);
    }
    Ok(ToolAppearanceSnapshot { value, revision })
}

pub(super) fn save_appearance(
    db: &Connection,
    snapshot: ToolAppearanceSnapshot,
) -> Result<ToolAppearanceSnapshot> {
    let value = snapshot.value;
    if !value.valid() {
        return Err(StorageError::InvalidSetting);
    }
    let revision = save_setting(db, APPEARANCE, &value, snapshot.revision)?;
    Ok(ToolAppearanceSnapshot { value, revision })
}

pub(super) fn window(db: &Connection, id: &str) -> Result<(ToolWindowState, u32)> {
    let saved =
        read_setting::<ToolWindowState>(db, &format!("tools.window.{id}"))?.unwrap_or_default();
    if !saved.0.valid() {
        return Err(StorageError::InvalidSetting);
    }
    Ok(saved)
}

pub(super) fn update(
    db: &Connection,
    id: &str,
    change: impl FnOnce(&mut ToolWindowState),
) -> Result<()> {
    let (mut state, revision) = window(db, id)?;
    change(&mut state);
    if !state.valid() {
        return Err(StorageError::InvalidSetting);
    }
    save_setting(db, &format!("tools.window.{id}"), &state, revision)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::{launcher, migration};
    use super::*;

    #[test]
    fn legacy_tool_style_stays_independent_of_new_global_presets() {
        let dir = tempfile::tempdir().unwrap();
        let db = migration::open(&dir.path().join("legacy.sqlite3")).unwrap();
        assert!(appearance(&db).unwrap().value.follow_global);
        let old =
            serde_json::json!({"theme":"dark","accent":"jade","material":"plain","opacity":76});
        save_setting(&db, APPEARANCE, &old, 0).unwrap();
        let saved = appearance(&db).unwrap();
        assert!(!saved.value.follow_global);
        assert_eq!(saved.value.opacity, 76);
        assert_eq!(saved.revision, 1);
    }

    #[test]
    fn styles_are_independent_and_reject_stale_or_invalid_writes() {
        let dir = tempfile::tempdir().unwrap();
        let db = migration::open(&dir.path().join("test.sqlite3")).unwrap();
        let launcher_before = launcher::preferences(&db).unwrap();
        let mut snapshot = appearance(&db).unwrap();
        snapshot.value.opacity = 9;
        assert!(matches!(
            save_appearance(&db, snapshot),
            Err(StorageError::InvalidSetting)
        ));
        snapshot.value.opacity = 10;
        assert_eq!(save_appearance(&db, snapshot).unwrap().revision, 1);
        assert!(matches!(
            save_appearance(&db, snapshot),
            Err(StorageError::Conflict)
        ));
        assert_eq!(appearance(&db).unwrap().value, snapshot.value);
        assert_eq!(launcher::preferences(&db).unwrap(), launcher_before);
    }

    #[test]
    fn size_and_pin_survive_reopen_without_crossing_tools() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.sqlite3");
        let db = migration::open(&path).unwrap();
        let id = "builtin.toolbox.json";
        update(&db, id, |state| state.pinned = true).unwrap();
        update(&db, id, |state| state.width = 722).unwrap();
        assert!(update(&db, id, |state| state.height = 0).is_err());
        drop(db);
        let db = migration::open(&path).unwrap();
        assert_eq!(
            window(&db, id).unwrap().0,
            ToolWindowState {
                width: 722,
                pinned: true,
                ..Default::default()
            }
        );
        assert_eq!(
            window(&db, "builtin.toolbox.hash").unwrap(),
            Default::default()
        );
    }
}
