use super::{Connection, Result, StorageError, now_ms, params, read_setting, save_setting};
use crate::core::launcher::{
    CardPosition, LauncherChange, LauncherPreferences, LauncherSnapshot, RecentItem,
};
use rusqlite::TransactionBehavior;

const PREFERENCES: &str = "launcher.preferences";
const MAX_AGE_MS: i64 = 90 * 24 * 60 * 60 * 1000;

pub(super) fn preferences(db: &Connection) -> Result<(LauncherPreferences, u32)> {
    let saved = read_setting::<LauncherPreferences>(db, PREFERENCES)?.unwrap_or_default();
    if !saved.0.valid() {
        return Err(StorageError::InvalidSetting);
    }
    Ok(saved)
}

pub(super) fn follow_global(db: &Connection) -> Result<()> {
    let (mut value, revision) = preferences(db)?;
    let previous = value;
    value.follow_global = true;
    if let Some(card) = &mut value.card_appearance {
        card.follow_global = true;
    }
    if value != previous {
        save_setting(db, PREFERENCES, &value, revision)?;
    }
    Ok(())
}

pub(super) fn save_position(db: &Connection, position: CardPosition) -> Result<()> {
    let key = "launcher.position";
    let revision = read_setting::<CardPosition>(db, key)?.map_or(0, |(_, revision)| revision);
    save_setting(db, key, &position, revision)?;
    Ok(())
}

fn favorites(db: &Connection) -> Result<Vec<(String, i64)>> {
    let mut statement =
        db.prepare("SELECT capability_id, created_at FROM favorites ORDER BY position")?;
    Ok(statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

fn prune(db: &Connection, now: i64) -> Result<()> {
    db.execute("DELETE FROM recent_items WHERE last_used_at < ?1 OR capability_id IN (
        SELECT capability_id FROM recent_items ORDER BY last_used_at DESC, capability_id LIMIT -1 OFFSET 200)", [now - MAX_AGE_MS])?;
    Ok(())
}

pub(super) fn snapshot(db: &Connection) -> Result<LauncherSnapshot> {
    let (preferences, revision) = preferences(db)?;
    prune(db, now_ms())?;
    let mut statement = db.prepare("SELECT capability_id, use_count, last_used_at FROM recent_items ORDER BY last_used_at DESC, capability_id")?;
    let recent = statement
        .query_map([], |row| {
            Ok(RecentItem {
                id: row.get(0)?,
                count: row.get(1)?,
                last_used_at: row.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(LauncherSnapshot {
        preferences,
        revision,
        favorites: favorites(db)?.into_iter().map(|(id, _)| id).collect(),
        recent,
    })
}

pub(super) fn change(db: &mut Connection, action: LauncherChange) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let now = now_ms();
    match action {
        LauncherChange::Favorite { id, saved: true } => {
            tx.execute(
                "INSERT INTO favorites(capability_id, position, created_at)
                SELECT ?1, COALESCE(MAX(position)+1, 0), ?2 FROM favorites WHERE true
                ON CONFLICT(capability_id) DO NOTHING",
                params![id, now],
            )?;
        }
        LauncherChange::Favorite { id, saved: false } => {
            tx.execute("DELETE FROM favorites WHERE capability_id=?1", [id])?;
        }
        LauncherChange::Move { id, target } => {
            let mut rows = favorites(&tx)?;
            let index = |id: &str| {
                rows.iter()
                    .position(|(key, _)| key == id)
                    .ok_or(StorageError::Conflict)
            };
            let (from, to) = (index(&id)?, index(&target)?);
            let item = rows.remove(from);
            rows.insert(to, item);
            tx.execute("DELETE FROM favorites", [])?;
            for (position, (key, created)) in rows.iter().enumerate() {
                tx.execute(
                    "INSERT INTO favorites(capability_id, position, created_at) VALUES(?1, ?2, ?3)",
                    params![key, position, created],
                )?;
            }
        }
        LauncherChange::Record { id } => {
            tx.execute(
                "INSERT INTO recent_items(capability_id, last_used_at) VALUES(?1, ?2)
                ON CONFLICT(capability_id) DO UPDATE SET last_used_at=?2,
                use_count=CASE WHEN last_used_at < ?3 THEN 1 ELSE MIN(use_count+1,4294967295) END",
                params![id, now, now - MAX_AGE_MS],
            )?;
            prune(&tx, now)?;
        }
        LauncherChange::Forget { id } => {
            tx.execute("DELETE FROM recent_items WHERE capability_id=?1", [id])?;
        }
        LauncherChange::Clear => {
            tx.execute("DELETE FROM recent_items", [])?;
        }
        LauncherChange::Configure { value, revision } => {
            if !value.valid() {
                return Err(StorageError::InvalidSetting);
            }
            save_setting(&tx, PREFERENCES, &value, revision)?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::migration;
    use super::*;
    use crate::core::launcher::LauncherMaterial;
    use LauncherChange::*;

    #[test]
    fn legacy_appearance_keeps_opacity_and_defaults_to_liquid() {
        let dir = tempfile::tempdir().unwrap();
        let db = migration::open(&dir.path().join("legacy.sqlite3")).unwrap();
        let mut old = serde_json::to_value(LauncherPreferences::default()).unwrap();
        old.as_object_mut().unwrap().remove("material");
        old.as_object_mut().unwrap().remove("followGlobal");
        old.as_object_mut().unwrap().remove("cardAppearance");
        old["opacity"] = 85.into();
        save_setting(&db, PREFERENCES, &old, 0).unwrap();
        let (saved, revision) = preferences(&db).unwrap();
        assert_eq!(revision, 1);
        assert_eq!(saved.material, LauncherMaterial::Liquid);
        assert_eq!(saved.opacity, 85);
        assert!(!saved.follow_global && saved.card_appearance.is_none());
        assert!(LauncherPreferences::default().follow_global);
        for opacity in [9, 10, 37, 100, 101] {
            let value = LauncherPreferences { opacity, ..saved };
            assert_eq!(value.valid(), (10..=100).contains(&opacity));
        }
    }

    #[test]
    fn preferences_and_favorites_survive_reorder_and_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("launcher.sqlite3");
        let mut db = migration::open(&path).unwrap();
        let value = LauncherPreferences {
            card_visible: true,
            material: LauncherMaterial::Frosted,
            opacity: 10,
            ..Default::default()
        };
        change(&mut db, Configure { value, revision: 0 }).unwrap();
        assert!(matches!(
            change(&mut db, Configure { value, revision: 0 }),
            Err(StorageError::Conflict)
        ));
        assert!(
            change(
                &mut db,
                Configure {
                    value: LauncherPreferences {
                        opacity: 1,
                        ..value
                    },
                    revision: 1
                }
            )
            .is_err()
        );
        for key in ["json", "sql", "sql", "date"] {
            change(
                &mut db,
                Favorite {
                    id: key.into(),
                    saved: true,
                },
            )
            .unwrap();
        }
        change(
            &mut db,
            Move {
                id: "date".into(),
                target: "json".into(),
            },
        )
        .unwrap();
        change(
            &mut db,
            Favorite {
                id: "json".into(),
                saved: false,
            },
        )
        .unwrap();
        assert!(
            change(
                &mut db,
                Move {
                    id: "sql".into(),
                    target: "json".into()
                }
            )
            .is_err()
        );
        drop(db);
        let state = snapshot(&migration::open(&path).unwrap()).unwrap();
        assert_eq!(state.favorites, ["date", "sql"]);
        assert_eq!(state.preferences, value);
        assert_eq!(state.revision, 1);
    }

    #[test]
    fn recent_history_counts_trims_and_forgets() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = migration::open(&dir.path().join("history.sqlite3")).unwrap();
        db.execute(
            "WITH RECURSIVE item(num) AS (VALUES(1) UNION ALL SELECT num+1 FROM item WHERE num<205)
            INSERT INTO recent_items SELECT CAST(num AS TEXT), ?1-num, 1 FROM item",
            [now_ms()],
        )
        .unwrap();
        for _ in 0..2 {
            change(&mut db, Record { id: "json".into() }).unwrap();
        }
        let state = snapshot(&db).unwrap();
        assert_eq!(state.recent.len(), 200);
        assert_eq!(state.recent[0].count, 2);
        change(&mut db, Forget { id: "json".into() }).unwrap();
        db.execute(
            "UPDATE recent_items SET last_used_at=0 WHERE capability_id='1'",
            [],
        )
        .unwrap();
        assert_eq!(snapshot(&db).unwrap().recent.len(), 198);
        change(&mut db, Clear).unwrap();
        assert!(snapshot(&db).unwrap().recent.is_empty());
    }
}
