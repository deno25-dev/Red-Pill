const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { Worker } = require('worker_threads');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');

app.disableHardwareAcceleration();
console.log('[System] Hardware acceleration disabled for stability');

let assetIndex, vault, explorer;
let internalLibraryStorage = [];

// --- ABSOLUTE PATH SOURCE OF TRUTH (Mandate 0.35.3A) ---
const getStorageRoot = () => path.join(app.getPath('userData'), 'RedPill_Storage');
const getCacheDir = () => path.join(getStorageRoot(), 'Cache'); // NEW: Cache Directory
const getAssetsDir = () => {
    const assetsPath = path.join(__dirname, '..', 'Assets');
    console.log('[Scanner] Target Assets Directory:', assetsPath);
    return assetsPath;
};
const getMetadataDir = () => path.join(getStorageRoot(), 'Database');

// --- LAZY STORAGE HELPERS ---
const ensureDir = (dirPath) => {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
};

const createWindow = () => {
  const preloadPath = path.join(__dirname, 'preload.js');
  
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#0f172a',
    title: 'Red Pill Charting',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
        color: '#0f172a',
        symbolColor: '#94a3b8',
        height: 30
    },
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      webSecurity: false,
      preload: preloadPath 
    },
    autoHideMenuBar: true,
    show: true
  });

  const isDev = !app.isPackaged;

  console.log("Main Process: Attempting to load Renderer...");
  
  // Delay window loading to give Vite breathing room
  const loadWindow = () => {
    if (isDev) {
      mainWindow.loadURL('http://localhost:5173');
    } else {
      mainWindow.loadFile(path.join(app.getAppPath(), 'dist/index.html'));
    }
  };
  
  setTimeout(loadWindow, 2000);
  
  // Open DevTools AFTER window finishes loading to prevent protocol errors
  mainWindow.webContents.on('did-finish-load', () => {
    if (isDev) {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
    // Initialize database after window loads to unblock startup
    setTimeout(() => {
      try {
        const storageRoot = getStorageRoot();
        const db = require('./db/assetIndex');
        assetIndex = db;
        db.initAssetIndex(storageRoot);
        
        const vaultModule = require('./db/vault');
        vault = vaultModule;
        vault.initVault(storageRoot);
        
        const explorerModule = require('./explorer');
        explorer = explorerModule;
        explorer.initExplorerHandlers(mainWindow);
        
        console.log('[System] Background initialization completed');
      } catch (err) {
        console.error('[System] Background initialization failed:', err);
      }
    }, 2000);
  });
  
  mainWindow.focus();
};

const validatePath = (filePath) => {
  if (!filePath || typeof filePath !== 'string') throw new Error("Invalid path");
  return true;
};

const runBootScan = () => {
    console.time('[Telemetry] BootScan');
    const assetsPath = getAssetsDir();
    const results = [];
    console.log(`[Scanner] Starting strict scan in: ${assetsPath}`);

    const BLACKLIST = ['Database', 'Metadata', 'Settings', 'StickyNotes'];

    const scanDir = (dir) => {
        try {
            if (!fs.existsSync(dir)) return;
            const list = fs.readdirSync(dir);
            list.forEach((file) => {
                if (file === 'Database') return;
                const fullPath = path.join(dir, file);
                try {
                    const stat = fs.statSync(fullPath);
                    if (stat && stat.isDirectory()) {
                        if (BLACKLIST.includes(file)) return;
                        scanDir(fullPath);
                    } else {
                        if (file.toLowerCase().endsWith('.csv')) {
                            let folderName = path.relative(assetsPath, dir);
                            results.push({
                                name: file,
                                path: fullPath,
                                kind: 'file',
                                folder: folderName || '.'
                            });
                        }
                    }
                } catch (e) {}
            });
        } catch (e) {}
    };

    scanDir(assetsPath);
    internalLibraryStorage = results;
    console.timeEnd('[Telemetry] BootScan');
    return internalLibraryStorage;
};

ipcMain.handle('db:ping', () => "Database Bridge Active");

ipcMain.handle('assets:refresh', async (event, assetList) => {
    try {
        if (!assetIndex) return { success: false, error: 'Module not loaded' };
        assetIndex.refreshAssetIndex(assetList);
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('assets:list', async () => {
    try {
        if (!assetIndex) return { success: false, error: 'Module not loaded' };
        const assets = assetIndex.listAssets();
        return { success: true, data: assets };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// --- HEAVY LIFTER: CSV INGESTION PIPELINE (REGISTERED EARLY) ---
console.log('[IPC] Registering file:ingest handler...');
ipcMain.handle('file:ingest', async (event, filePath) => {
    console.log(`[IPC] Ingest request received for: ${filePath}`);
    return new Promise((resolve, reject) => {
        try {
            validatePath(filePath);
            
            // Spawn Worker
            // Note: path.join(__dirname, 'workers', 'ingestion.js')
            const workerPath = path.join(__dirname, 'workers', 'ingestion.js');
            console.log(`[IPC] Spawning worker: ${workerPath}`);
            const worker = new Worker(workerPath);
            const cacheDir = getCacheDir();

            // Throttle progress updates from worker
            let lastProgressSent = 0;
            const PROGRESS_THROTTLE_MS = 500;

            // Listen for messages from the worker
            worker.on('message', (msg) => {
                if (msg.type === 'progress') {
                    // Throttle IPC progress updates to renderer
                    const now = Date.now();
                    if (now - lastProgressSent > PROGRESS_THROTTLE_MS || msg.progress >= 100) {
                        if (mainWindow) {
                            mainWindow.webContents.send('ingest-progress', { 
                                progress: msg.progress, 
                                status: msg.status 
                            });
                        }
                        lastProgressSent = now;
                    }
                } else if (msg.type === 'success') {
                    console.log(`[IPC] Ingest success: ${filePath}`);
                    worker.terminate();
                    // Return cache file path instead of data to prevent Network Service crash
                    resolve({ success: true, cachePath: msg.cachePath, fromCache: msg.fromCache });
                } else if (msg.type === 'error') {
                    console.error(`[IPC] Ingest worker error: ${msg.error}`);
                    worker.terminate();
                    resolve({ success: false, error: msg.error });
                }
            });

            worker.on('error', (err) => {
                console.error(`[IPC] Ingest worker thread error:`, err);
                worker.terminate();
                resolve({ success: false, error: err.message });
            });

            worker.on('exit', (code) => {
                if (code !== 0) {
                    console.error(`[IPC] Ingest worker exit code: ${code}`);
                    resolve({ success: false, error: `Worker stopped with exit code ${code}` });
                }
            });

            // Start the job
            worker.postMessage({ type: 'start', payload: { filePath, cacheDir } });

        } catch (e) {
            console.error(`[IPC] Ingest initialization failed:`, e);
            resolve({ success: false, error: e.message });
        }
    });
});

// --- READ CACHE FILE (For reading cached data without crashing IPC) ---
ipcMain.handle('file:read-cache', async (event, cachePath) => {
    try {
        if (!fs.existsSync(cachePath)) {
            throw new Error(`Cache file not found: ${cachePath}`);
        }
        const data = fs.readFileSync(cachePath, 'utf8');
        return { success: true, data: JSON.parse(data) };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('get-storage-path', () => getStorageRoot());

ipcMain.handle('shell:open-folder', async (event, subpath) => {
    try {
        const root = getStorageRoot();
        const fullPath = subpath ? path.join(root, subpath) : root;
        const error = await shell.openPath(fullPath);
        if (error) return { success: false, error };
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:ensure-sticky-notes-dir', async () => {
    try {
        const stickyPath = path.join(getMetadataDir(), 'StickyNotes');
        ensureDir(stickyPath);
        return { success: true, path: stickyPath };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:save-object-tree', async (event, data) => {
    try {
        const dir = path.join(getMetadataDir(), 'ObjectTree');
        ensureDir(dir);
        const p = path.join(dir, 'tree_state.json');
        fs.writeFileSync(p, JSON.stringify(data, null, 2));
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:save-drawing', async (event, symbol, data) => {
    try {
        const dir = path.join(getMetadataDir(), 'Drawings');
        ensureDir(dir);
        const safeSymbol = symbol.replace(/[^a-z0-9_\-\.]/gi, '_');
        const p = path.join(dir, `${safeSymbol}.json`);
        fs.writeFileSync(p, JSON.stringify(data, null, 2));
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:load-drawing', async (event, symbol) => {
    try {
        const safeSymbol = symbol.replace(/[^a-z0-9_\-\.]/gi, '_');
        const p = path.join(getMetadataDir(), 'Drawings', `${safeSymbol}.json`);
        if (fs.existsSync(p)) {
            const data = fs.readFileSync(p, 'utf8');
            return { success: true, data: JSON.parse(data) };
        }
        return { success: true, data: null };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:save-settings', async (event, filename, data) => {
    try {
        const dir = path.join(getMetadataDir(), 'Settings');
        ensureDir(dir);
        const p = path.join(dir, filename);
        fs.writeFileSync(p, JSON.stringify(data, null, 2));
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:load-settings', async (event, filename) => {
    try {
        const p = path.join(getMetadataDir(), 'Settings', filename);
        if (fs.existsSync(p)) {
            return { success: true, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
        }
        return { success: true, data: null };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:list-layouts', async () => {
    try {
        const layoutsPath = path.join(getMetadataDir(), 'Layouts');
        ensureDir(layoutsPath);
        const files = fs.readdirSync(layoutsPath);
        const data = files
            .filter(f => f.endsWith('.json'))
            .map(f => ({
                filename: f,
                path: path.join(layoutsPath, f),
                updatedAt: fs.statSync(path.join(layoutsPath, f)).mtimeMs
            }))
            .sort((a, b) => b.updatedAt - a.updatedAt);
        return { success: true, data };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:save-layout', async (event, filename, data) => {
    try {
        const dir = path.join(getMetadataDir(), 'Layouts');
        ensureDir(dir);
        const p = path.join(dir, filename.endsWith('.json') ? filename : `${filename}.json`);
        fs.writeFileSync(p, JSON.stringify(data, null, 2));
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:load-layout', async (event, filename) => {
    try {
        const p = path.join(getMetadataDir(), 'Layouts', filename.endsWith('.json') ? filename : `${filename}.json`);
        if (fs.existsSync(p)) {
            return { success: true, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
        }
        return { success: false, error: 'File not found' };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:restore-layout', async (event, filename) => {
    try {
        const source = path.join(getMetadataDir(), 'Layouts', filename);
        const settingsDir = path.join(getMetadataDir(), 'Settings');
        ensureDir(settingsDir);
        const dest = path.join(settingsDir, 'ui_layout.json');
        if (!fs.existsSync(source)) throw new Error("Layout file not found");
        fs.copyFileSync(source, dest);
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:save-sticky-notes', async (event, notes) => {
    try {
        const dir = path.join(getMetadataDir(), 'StickyNotes');
        ensureDir(dir);
        const p = path.join(dir, 'sticky_notes.json');
        fs.writeFileSync(p, JSON.stringify(notes, null, 2));
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:load-sticky-notes', async (event) => {
    try {
        const p = path.join(getMetadataDir(), 'StickyNotes', 'sticky_notes.json');
        if (fs.existsSync(p)) {
            return { success: true, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
        }
        return { success: true, data: [] };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:list-sticky-notes-directory', async () => {
    try {
        const dir = path.join(getMetadataDir(), 'StickyNotes');
        ensureDir(dir);
        const files = fs.readdirSync(dir);
        const data = files
            .filter(f => f.endsWith('.json'))
            .map(f => ({
                filename: f,
                path: path.join(dir, f),
                updatedAt: fs.statSync(path.join(dir, f)).mtimeMs
            }))
            .sort((a, b) => b.updatedAt - a.updatedAt);
        return { success: true, data };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:delete-metadata-file', async (event, category, filename) => {
    try {
        const folderName = category === 'layouts' ? 'Layouts' : (category === 'notes' ? 'StickyNotes' : category);
        const filePath = path.join(getMetadataDir(), folderName, filename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            return { success: true };
        }
        return { success: false, error: 'File not found' };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:load-metadata-file', async (event, category, filename) => {
    try {
        const folderName = category === 'layouts' ? 'Layouts' : (category === 'notes' ? 'StickyNotes' : category);
        const filePath = path.join(getMetadataDir(), folderName, filename);
        if (fs.existsSync(filePath)) {
            const data = fs.readFileSync(filePath, 'utf8');
            return { success: true, data: JSON.parse(data) };
        }
        return { success: false, error: 'File not found' };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('storage:nuclear-reset', async () => {
    try {
        internalLibraryStorage = [];
        const dbRoot = getStorageRoot();
        if (fs.existsSync(dbRoot)) {
            fs.rmSync(dbRoot, { recursive: true, force: true });
        }
        if (assetIndex) assetIndex.initAssetIndex(dbRoot);
        // runBootScan();
        if (mainWindow) mainWindow.reload();
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('get-user-data-path', async () => app.getPath('userData'));
ipcMain.handle('get-database-path', async () => getMetadataDir());
ipcMain.handle('get-internal-folders', async () => runBootScan());

ipcMain.handle('get-folders', async () => {
    const assetsPath = getAssetsDir();
    try {
        if (!fs.existsSync(assetsPath)) return [];
        const items = fs.readdirSync(assetsPath);
        return items.filter(item => {
            try { return fs.statSync(path.join(assetsPath, item)).isDirectory(); } catch { return false; }
        });
    } catch (e) { return []; }
});

ipcMain.handle('file:watch-folder', async (event, folderPath) => {
  if (watcher) { watcher.close(); watcher = null; }
  try {
    const getFilesRecursive = (dir) => {
      let res = [];
      if (!fs.existsSync(dir)) return res;
      const list = fs.readdirSync(dir);
      const BLACKLIST = ['Database', 'Metadata', 'Settings', 'StickyNotes'];
      list.forEach((file) => {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
            if (!BLACKLIST.includes(file)) res = res.concat(getFilesRecursive(fullPath));
        } else if (file.toLowerCase().endsWith('.csv')) {
            res.push({ name: file, path: fullPath, kind: 'file' });
        }
      });
      return res;
    };
    const initialFiles = getFilesRecursive(folderPath);
    watcher = fs.watch(folderPath, { recursive: true }, (eventType, filename) => {
      if (filename && filename.toLowerCase().endsWith('.csv')) {
        if (mainWindow) mainWindow.webContents.send('folder-changed', getFilesRecursive(folderPath));
      }
    });
    return initialFiles;
  } catch (e) { throw e; }
});

ipcMain.handle('file:read-chunk', async (event, filePath, start, length) => {
  try {
    if (!fs.existsSync(filePath)) {
      throw new Error(`File does not exist: ${filePath}`);
    }

    return await new Promise((resolve, reject) => {
      fs.open(filePath, 'r', (err, fd) => {
        if (err) return reject(err);
        
        const buffer = Buffer.alloc(length);
        fs.read(fd, buffer, 0, length, start, (err, bytesRead, b) => {
          fs.close(fd, () => {});
          if (err) return reject(err);
          resolve(b.toString('utf8', 0, bytesRead)); 
        });
      });
    });
  } catch (e) {
    console.error(`[Error] Failed to read chunk from ${filePath}:`, e);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('drawings:get-state', async () => {
    try {
        const statePath = path.join(getMetadataDir(), 'drawings_state.json');
        if (fs.existsSync(statePath)) return JSON.parse(fs.readFileSync(statePath, 'utf8'));
        return {};
    } catch (e) { return {}; }
});

ipcMain.handle('drawings:delete-all', async (event, sourceId) => {
    try {
        const dir = path.join(getMetadataDir(), 'Drawings');
        const safeSymbol = sourceId.replace(/[^a-z0-9_\-\.]/gi, '_');
        const p = path.join(dir, `${safeSymbol}.json`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

const updateDrawingsState = (key, value) => {
    try {
        const metadataDir = getMetadataDir();
        ensureDir(metadataDir);
        const statePath = path.join(metadataDir, 'drawings_state.json');
        let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
        state[key] = value;
        state.lastUpdated = Date.now();
        fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    } catch (e) {}
};

ipcMain.on('drawings:hide', (event, arg) => updateDrawingsState('areHidden', arg));
ipcMain.on('drawings:lock', (event, arg) => updateDrawingsState('areLocked', arg));
ipcMain.on('drawings:delete', (event, arg) => updateDrawingsState('lastDeleteAction', Date.now()));

ipcMain.handle('dialog:select-folder', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    if (canceled) return null;
    return { path: filePaths[0], name: path.basename(filePaths[0]) };
});

ipcMain.handle('get-default-database-path', () => getAssetsDir());
ipcMain.handle('file:unwatch-folder', () => { if (watcher) { watcher.close(); watcher = null; } });

ipcMain.handle('file:get-details', async (event, filePath) => {
    try {
        validatePath(filePath);
        const stats = fs.statSync(filePath);
        return { exists: true, size: stats.size };
    } catch (e) { return { exists: false, size: 0 }; }
});

const getTradesLedgerPath = () => path.join(getMetadataDir(), 'Trades', 'ledger.json');
const readTradesLedger = () => {
    const dbPath = getTradesLedgerPath();
    if (fs.existsSync(dbPath)) {
        try { 
            const data = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
            return Array.isArray(data) ? data : []; 
        } catch { return []; }
    }
    return [];
};

const appendTradeToLedger = (trade) => {
    const dbPath = getTradesLedgerPath();
    ensureDir(path.dirname(dbPath));
    let trades = readTradesLedger();
    trades.push(trade);
    fs.writeFileSync(dbPath, JSON.stringify(trades, null, 2));
};

ipcMain.handle('trades:get-by-source', async (event, sourceId) => {
    try {
        return readTradesLedger().filter(t => t.sourceId === sourceId);
    } catch (e) { return []; }
});

ipcMain.handle('trades:save', async (event, trade) => {
    try {
        appendTradeToLedger(trade);
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('orders:sync', async (event, orders) => {
    try {
        const dir = path.join(getMetadataDir(), 'Orders');
        ensureDir(dir);
        const p = path.join(dir, 'orders_history.json');
        fs.writeFileSync(p, JSON.stringify(orders, null, 2));
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

// --- LANE 3: VAULT IPC HANDLERS ---
ipcMain.handle('vault:save', async (event, id, type, content) => {
    try {
        if (!vault) return { success: false, error: 'Module not loaded' };
        vault.saveToVault(id, type, content);
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('vault:get', async (event, type) => {
    try {
        if (!vault) return { success: false, error: 'Module not loaded' };
        return { success: true, data: vault.getFromVault(type) };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('vault:get-by-id', async (event, id) => {
    try {
        if (!vault) return { success: false, error: 'Module not loaded' };
        return { success: true, data: vault.getByIdFromVault(id) };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('vault:delete', async (event, id) => {
    try {
        if (!vault) return { success: false, error: 'Module not loaded' };
        vault.deleteFromVault(id);
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('vault:delete-by-type', async (event, type) => {
    try {
        if (!vault) return { success: false, error: 'Module not loaded' };
        vault.deleteByTypeFromVault(type);
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

// --- LANE 4: ON-DEMAND BINANCE WEBSOCKET STREAMING ---

let binanceWs = null;
let tickerRegistry = {};
let lastSentSnapshot = '';
let marketBroadcastInterval = null;
let isStreamActive = false;

const DEFAULT_SYMBOLS = [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT',
    'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'DOTUSDT', 'MATICUSDT',
    'LINKUSDT', 'LTCUSDT', 'UNIUSDT', 'ATOMUSDT', 'ETCUSDT',
    'XLMUSDT', 'NEARUSDT', 'APTUSDT', 'FILUSDT', 'ARBUSDT',
    'OPUSDT', 'AAVEUSDT', 'MKRUSDT', 'GRTUSDT', 'ALGOUSDT',
    'FTMUSDT', 'SANDUSDT', 'MANAUSDT', 'AXSUSDT', 'CHZUSDT',
    'BATUSDT', 'ENJUSDT', 'ZECUSDT', 'NEOUSDT', 'COMPUSDT',
    'DASHUSDT', 'LRCUSDT', 'SNXUSDT', 'YFIUSDT', 'ZRXUSDT',
    '1INCHUSDT', 'CROUSDT', 'CAKEUSDT', 'LEVERUSDT', 'RDNTUSDT',
    'IMXUSDT', 'PEPEUSDT', 'WIFUSDT', 'SUIUSDT', 'TAOUSDT'
];

const activeSymbols = new Set(DEFAULT_SYMBOLS);

const initBinanceWebSocket = () => {
    if (binanceWs) {
        try {
            binanceWs.terminate();
        } catch (e) {
            console.error('[Lane 4] Error terminating existing WebSocket:', e);
        }
        binanceWs = null;
    }

    console.log('[Lane 4] Connecting to Binance WebSocket (miniTicker stream)...');
    
    try {
        binanceWs = new WebSocket('wss://stream.binance.com:9443/ws/!miniTicker@arr');

        binanceWs.on('open', () => {
            console.log('[Lane 4] WebSocket connected - receiving miniTicker stream');
        });

        binanceWs.on('message', (data) => {
            try {
                const messages = JSON.parse(data);
                
                if (!Array.isArray(messages)) return;

                for (const msg of messages) {
                    if (!msg.s || !msg.s.endsWith('USDT')) continue;
                    if (!activeSymbols.has(msg.s)) continue;
                    
                    tickerRegistry[msg.s] = {
                        symbol: msg.s,
                        lastPrice: msg.c,
                        priceChange: msg.p,
                        priceChangePercent: msg.P,
                        highPrice: msg.h,
                        lowPrice: msg.l,
                        volume: msg.v,
                        quoteVolume: msg.q
                    };
                }
            } catch (e) {
                console.error('[Lane 4] Error parsing WebSocket message:', e);
            }
        });

        binanceWs.on('error', (err) => {
            console.error('[Lane 4] WebSocket error:', err.message);
        });

        binanceWs.on('close', () => {
            console.log('[Lane 4] WebSocket closed, reconnecting in 3s...');
            if (isStreamActive) {
                setTimeout(initBinanceWebSocket, 3000);
            }
        });
    } catch (err) {
        console.error('[Lane 4] Failed to initialize WebSocket:', err);
    }
};

const startMarketBroadcast = () => {
    if (marketBroadcastInterval) return;
    
    marketBroadcastInterval = setInterval(() => {
        if (!isStreamActive) return;
        
        const keys = Object.keys(tickerRegistry);
        if (keys.length === 0) return;

        const snapshot = JSON.stringify(tickerRegistry);
        
        if (snapshot !== lastSentSnapshot) {
            lastSentSnapshot = snapshot;
            
            if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
                mainWindow.webContents.send('market:update', tickerRegistry);
            }
        }
    }, 500);
};

const stopMarketBroadcast = () => {
    if (marketBroadcastInterval) {
        clearInterval(marketBroadcastInterval);
        marketBroadcastInterval = null;
    }
};

const startMarketStream = () => {
    if (isStreamActive) {
        console.log('[Lane 4] Market stream already active');
        return;
    }
    
    try {
        isStreamActive = true;
        initBinanceWebSocket();
        startMarketBroadcast();
        console.log('[Lane 4] Market stream started (on-demand)');
    } catch (err) {
        console.error('[Lane 4] Failed to start market stream:', err);
        isStreamActive = false;
    }
};

const stopMarketStream = () => {
    try {
        isStreamActive = false;
        
        if (binanceWs) {
            binanceWs.terminate();
            binanceWs = null;
        }
        
        stopMarketBroadcast();
        tickerRegistry = {};
        lastSentSnapshot = '';
        
        console.log('[Lane 4] Market stream stopped');
    } catch (err) {
        console.error('[Lane 4] Error stopping market stream:', err);
    }
};

ipcMain.on('market:toggle', (event, shouldConnect) => {
    if (shouldConnect) {
        startMarketStream();
    } else {
        stopMarketStream();
    }
});

ipcMain.handle('market:get-initial', async () => {
    return { success: true, data: tickerRegistry };
});

app.on('render-process-gone', (event, webContents, details) => {
    console.error('Renderer process crashed:', details.reason);
    if (details.reason === 'crashed' || details.reason === 'abnormal-exit') {
        setTimeout(() => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.reload();
            }
        }, 1000);
    }
});

app.on('gpu-process-crashed', (event, killed) => {
    console.error('GPU process crashed:', killed ? 'killed' : 'crashed');
});

app.whenReady().then(() => {
    createWindow();
});

app.on('window-all-closed', () => { 
    stopMarketStream();
    if (process.platform !== 'darwin') app.quit(); 
});
