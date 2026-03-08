const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

/**
 * Lane 3: Atomic Save Repository (Vault)
 * High-frequency, non-blocking storage for user data (Drawings, Trades, Sticky Notes).
 * Uses SQLite for atomic, indexed persistence to eliminate JSON write stutters.
 */

let db;

function initVault(storagePath) {
    const dbPath = path.join(storagePath, 'vault.db');
    const dbDir = path.dirname(dbPath);
    
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }

    db = new Database(dbPath);
    
    // Schema Implementation for Lane 3
    // content: stored as JSON string
    db.exec(`
        CREATE TABLE IF NOT EXISTS vault (
            id TEXT PRIMARY KEY,
            type TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_vault_type ON vault(type);
    `);

    console.log('[Lane 3] Vault Database initialized at:', dbPath);
}

/**
 * Atomic Save operation.
 * Uses a transaction to ensure integrity.
 */
function saveToVault(id, type, content) {
    if (!db) throw new Error("Vault Database not initialized");

    const stmt = db.prepare(`
        INSERT INTO vault (id, type, content, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
            content = excluded.content,
            updated_at = CURRENT_TIMESTAMP
    `);

    const transaction = db.transaction((id, type, contentJson) => {
        stmt.run(id, type, contentJson);
    });

    transaction(id, type, JSON.stringify(content));
}

function getFromVault(type) {
    if (!db) return [];
    const stmt = db.prepare('SELECT * FROM vault WHERE type = ? ORDER BY created_at DESC');
    const rows = stmt.all(type);
    return rows.map(row => ({
        ...row,
        content: JSON.parse(row.content)
    }));
}

function getByIdFromVault(id) {
    if (!db) return null;
    const stmt = db.prepare('SELECT * FROM vault WHERE id = ?');
    const row = stmt.get(id);
    if (!row) return null;
    return {
        ...row,
        content: JSON.parse(row.content)
    };
}

function deleteFromVault(id) {
    if (!db) throw new Error("Vault Database not initialized");
    const stmt = db.prepare('DELETE FROM vault WHERE id = ?');
    stmt.run(id);
}

function deleteByTypeFromVault(type) {
    if (!db) throw new Error("Vault Database not initialized");
    const stmt = db.prepare('DELETE FROM vault WHERE type = ?');
    stmt.run(type);
}

module.exports = {
    initVault,
    saveToVault,
    getFromVault,
    getByIdFromVault,
    deleteFromVault,
    deleteByTypeFromVault
};
