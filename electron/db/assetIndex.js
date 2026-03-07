const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

/**
 * Lane 1: Asset Indexing Database
 * Specifically for indexing the file system for the Asset Library.
 */

let db;

function initAssetIndex(storagePath) {
    const dbPath = path.join(storagePath, 'assetIndex.db');
    const dbDir = path.dirname(dbPath);
    
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }

    db = new Database(dbPath);
    
    // Schema Implementation for Lane 1
    db.exec(`
        CREATE TABLE IF NOT EXISTS assets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT UNIQUE,
            path TEXT,
            timeframe TEXT,
            last_scanned DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_symbol ON assets(symbol);
    `);

    console.log('[Lane 1] Asset Index Database initialized at:', dbPath);
}

function refreshAssetIndex(assetList) {
    if (!db) throw new Error("Asset Database not initialized");

    const insert = db.prepare(`
        INSERT OR REPLACE INTO assets (symbol, path, timeframe, last_scanned)
        VALUES (@symbol, @path, @timeframe, CURRENT_TIMESTAMP)
    `);

    const transaction = db.transaction((assets) => {
        for (const asset of assets) {
            insert.run(asset);
        }
    });

    transaction(assetList);
    console.log(`[Lane 1] Indexed ${assetList.length} assets.`);
}

function listAssets() {
    if (!db) return [];
    return db.prepare('SELECT * FROM assets ORDER BY symbol ASC').all();
}

module.exports = {
    initAssetIndex,
    refreshAssetIndex,
    listAssets
};
