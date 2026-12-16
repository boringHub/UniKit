"""Offline design checks; never modifies user databases or writes output files."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
SOURCE_HASH = 'bc8a00219cac93d19c127c6f8f01a23d27d5d36bba3596075c0d4573494083f6'
CHECKS: list[str] = []


def check(condition: bool, label: str) -> None:
    if not condition:
        raise AssertionError(label)
    CHECKS.append(label)


def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    value: dict[str, object] = {}
    for key, item in pairs:
        if key in value:
            raise ValueError(f'Duplicate JSON key: {key}')
        value[key] = item
    return value


def code_blocks(text: str, language: str) -> list[str]:
    fence = chr(96) * 3
    blocks: list[str] = []
    current: list[str] | None = None
    for line in text.splitlines():
        if current is None and line == fence + language:
            current = []
        elif current is not None and line == fence:
            blocks.append(chr(10).join(current))
            current = None
        elif current is not None:
            current.append(line)
    return blocks


def validate_markdown() -> tuple[int, int, int]:
    source = ROOT / 'docs/sources/DayDeck_PRD_v1.0.md'
    check(hashlib.sha256(source.read_bytes()).hexdigest() == SOURCE_HASH, 'Source PRD hash')
    documents = [ROOT / 'README.md', ROOT / 'CHANGELOG.md', *sorted((ROOT / 'docs').glob('*.md'))]
    examples = links = 0
    for path in documents:
        text = path.read_text(encoding='utf-8')
        check(text.count(chr(96) * 3) % 2 == 0, f'Code fences: {path.name}')
        check('D:/Downloads/' not in text, f'Portable references: {path.name}')
        for target in (part.split(')', 1)[0] for part in text.split('](')[1:]):
            if target.startswith(('https://', 'http://', '#', 'mailto:')):
                continue
            local = unquote(target.split('#', 1)[0].strip('<>'))
            resolved = (path.parent / local).resolve()
            check(resolved.is_relative_to(ROOT) and resolved.is_file(), f'Local link: {path.name} -> {local}')
            links += 1
        for block in code_blocks(text, 'json'):
            json.loads(block, object_pairs_hook=unique_object)
            examples += 1
    return len(documents), links, examples


def reject(connection: sqlite3.Connection, sql: str, args: tuple = ()) -> None:
    try:
        connection.execute(sql, args)
    except sqlite3.IntegrityError:
        return
    raise AssertionError(f'Expected constraint rejection: {sql}')


def validate_schema() -> tuple[int, int]:
    check(sqlite3.sqlite_version_info >= (3, 37, 0), 'SQLite >= 3.37')
    blocks = code_blocks((ROOT / 'docs/UniKit_Database_Design_v1.0.md').read_text(encoding='utf-8'), 'sql')
    check(len(blocks) == 8, '8 documented SQL blocks')
    db = sqlite3.connect(':memory:')
    for block in blocks[:-1]:
        db.executescript(block)
    check(db.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0] == 16, '16 P0 tables')
    db.executescript(blocks[-1])
    tables = [r for r in db.execute('PRAGMA table_list') if r[0] == 'main' and not r[1].startswith('sqlite_') and r[2] == 'table']
    check(len(tables) == 18 and all(r[5] == 1 for r in tables), '18 total STRICT tables')
    check(db.execute('PRAGMA foreign_keys').fetchone()[0] == 1, 'Foreign keys enabled')

    def fails(sql: str, label: str, args: tuple = ()) -> None:
        reject(db, sql, args)
        check(True, label)

    fails("INSERT INTO settings(key,value_json,updated_at) VALUES('bad','{',0)", 'Invalid JSON rejected')
    fails("INSERT INTO settings(key,value_json,revision,updated_at) VALUES('bad','{}','abc',0)", 'STRICT type rejected')
    db.execute("INSERT INTO dashboard_layouts(layout_id,name,is_default,created_at,updated_at) VALUES('l','Main',1,0,0)")
    fails("INSERT INTO dashboard_layouts(layout_id,name,is_default,created_at,updated_at) VALUES('l2','Other',1,0,0)", 'One default layout')
    item_sql = 'INSERT INTO dashboard_items(item_id,layout_id,capability_id,position,col,row,width,height,created_at,updated_at) VALUES(?,?,?,?,0,0,1,1,0,0)'
    fails(item_sql, 'Orphan item rejected', ('orphan', 'missing', 'builtin:widget:cpu', 0))
    db.execute(item_sql, ('i', 'l', 'builtin:widget:cpu', 0))
    fails(item_sql, 'Duplicate position rejected', ('i2', 'l', 'builtin:widget:memory', 0))
    db.execute("DELETE FROM dashboard_layouts WHERE layout_id='l'")
    check(db.execute('SELECT count(*) FROM dashboard_items').fetchone()[0] == 0, 'Layout cascade')

    db.execute("INSERT INTO plugin_registry(plugin_id,name,version,manifest_version,api_range,source_dir,content_hash,manifest_json,discovered_at,updated_at) VALUES('hello-world','Hello','1.0.0',1,'^1.0.0','plugins/hello-world',?,'{}',0,0)", ('a' * 64,))
    db.execute("INSERT INTO plugin_permissions VALUES('hello-world',?,'storage','','granted',0)", ('a' * 64,))
    fails("INSERT INTO plugin_storage(plugin_id,key,value_json,value_bytes,updated_at) VALUES('hello-world','bad','{}',99,0)", 'Plugin byte count checked')
    value = json.dumps('你好', ensure_ascii=False)
    db.execute("INSERT INTO plugin_storage(plugin_id,key,value_json,value_bytes,updated_at) VALUES('hello-world','greeting',?,?,0)", (value, len(value.encode('utf-8'))))
    check(db.execute("SELECT value_bytes FROM plugin_storage WHERE key='greeting'").fetchone()[0] == 8, 'UTF-8 byte count')
    fails("UPDATE plugin_storage SET deleted=1 WHERE key='greeting'", 'Tombstone cannot retain value')
    db.execute("UPDATE plugin_storage SET deleted=1,value_json=NULL,value_bytes=0,revision=revision+1 WHERE key='greeting' AND revision=1")
    old = db.execute("UPDATE plugin_storage SET deleted=0,value_json='{}',value_bytes=2,revision=revision+1 WHERE key='greeting' AND revision=1")
    check(old.rowcount == 0, 'Stale CAS rejected after delete')
    db.execute("UPDATE plugin_storage SET deleted=0,value_json='{}',value_bytes=2,revision=revision+1 WHERE key='greeting' AND revision=2")
    check(db.execute("SELECT revision FROM plugin_storage WHERE key='greeting'").fetchone()[0] == 3, 'Recreated key revision increases')
    db.execute("DELETE FROM plugin_registry WHERE plugin_id='hello-world'")
    check(db.execute('SELECT count(*) FROM plugin_storage').fetchone()[0] == 0 and db.execute('SELECT count(*) FROM plugin_permissions').fetchone()[0] == 0, 'Plugin storage/grants cascade')

    db.execute("INSERT INTO ai_providers(provider_id,name,adapter_kind,base_url,created_at,updated_at) VALUES('p','Service','openai-compatible','https://example.com/v1',0,0)")
    db.execute("INSERT INTO ai_models(model_id,provider_id,model_name,display_name,created_at,updated_at) VALUES('model','p','text-model','Text',0,0)")
    db.execute("INSERT INTO ai_conversations(conversation_id,title,provider_id,model_id,created_at,updated_at) VALUES('c','Chat','p','model',0,0)")
    message_sql = "INSERT INTO ai_messages(message_id,conversation_id,sequence_no,request_id,request_fingerprint,role,status,provider_id,model_id,provider_name_snapshot,model_name_snapshot,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'p','model','Service','text-model',0,0)"
    fingerprint = 'b' * 64
    db.execute(message_sql, ('u', 'c', 0, 'r', fingerprint, 'user', 'completed'))
    db.execute(message_sql, ('a', 'c', 1, 'r', fingerprint, 'assistant', 'pending'))
    fails(message_sql, 'One active assistant', ('a2', 'c', 2, 'r2', fingerprint, 'assistant', 'streaming'))
    fails(message_sql, 'Duplicate request role rejected', ('u2', 'c', 2, 'r', fingerprint, 'user', 'completed'))
    fails(message_sql, 'User must be completed', ('u3', 'c', 2, 'r3', fingerprint, 'user', 'pending'))
    db.execute("DELETE FROM ai_providers WHERE provider_id='p'")
    row = db.execute("SELECT provider_id,model_id,provider_name_snapshot,model_name_snapshot FROM ai_messages WHERE message_id='a'").fetchone()
    check(row == (None, None, 'Service', 'text-model'), 'Provider deletion preserves snapshots')
    check(db.execute('SELECT count(*) FROM ai_models').fetchone()[0] == 0, 'Provider model cascade')
    db.execute("DELETE FROM ai_conversations WHERE conversation_id='c'")
    check(db.execute('SELECT count(*) FROM ai_messages').fetchone()[0] == 0, 'Conversation cascade')

    usage = 'INSERT INTO app_usage_sessions(session_id,app_key,app_name,started_at,last_checkpoint_at,ended_at,end_reason) VALUES(?,?,?,?,?,?,?)'
    fails(usage, 'Checkpoint >= start', ('bad', 'app', 'App', 1000, 999, None, None))
    fails(usage, 'End >= checkpoint', ('bad', 'app', 'App', 1000, 1500, 1200, 'switch'))
    fails(usage, 'Ended session requires reason', ('bad', 'app', 'App', 1000, 1500, 1500, None))
    db.execute(usage, ('s', 'app', 'App', 1000, 1500, None, None))
    db.execute("UPDATE app_usage_sessions SET ended_at=last_checkpoint_at,end_reason='interrupted' WHERE ended_at IS NULL")
    check(db.execute("SELECT ended_at FROM app_usage_sessions WHERE session_id='s'").fetchone()[0] == 1500, 'Interrupted session ends at checkpoint')
    fails("INSERT INTO system_metric_aggregates VALUES('cpu.usage','',0,60000,50,100,25,1,5000,'percent')", 'Invalid metric range rejected')
    db.commit()
    # SQLite DDL semantics only: this is not the future migration runner.
    db.execute('BEGIN IMMEDIATE')
    db.execute('CREATE TABLE rollback_probe(id INTEGER PRIMARY KEY) STRICT')
    db.rollback()
    check(db.execute("SELECT count(*) FROM sqlite_master WHERE name='rollback_probe'").fetchone()[0] == 0, 'Transactional DDL rollback')
    copy = sqlite3.connect(':memory:')
    db.backup(copy)
    check(copy.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', 'Backup API copy integrity')
    check(copy.execute('SELECT count(*) FROM app_usage_sessions').fetchone()[0] == 1, 'Backup API copy rows')
    copy.close()
    check(db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', 'Schema integrity')
    check(db.execute('PRAGMA foreign_key_check').fetchall() == [], 'No foreign key violations')
    db.close()
    return len(blocks), len(tables)


def main() -> None:
    docs, links, examples = validate_markdown()
    blocks, tables = validate_schema()
    print(f'PASS: {len(CHECKS)} checks')
    print(f'Markdown: {docs} documents, {links} local links, {examples} JSON examples')
    print(f'SQLite {sqlite3.sqlite_version}: {blocks} SQL blocks, 16 P0 / {tables} total STRICT tables')
    print('Verified: source hash, constraints, DDL rollback and in-memory Backup API.')
    print('Not verified: application, migration runner, WAL fault recovery, Windows or plugin isolation.')


if __name__ == '__main__':
    main()
