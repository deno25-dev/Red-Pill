const { ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

/**
 * Lane 2: Local Data Explorer
 * Specifically for ad-hoc exploration of local directories.
 * Implements "Lazy-Scan" pattern to avoid performance bottlenecks.
 */

function initExplorerHandlers(mainWindow) {
    ipcMain.handle('explorer:select-folder', async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
            title: 'Select Folder for CSV Exploration',
            properties: ['openDirectory']
        });

        if (canceled || filePaths.length === 0) {
            return { success: false, cancelled: true };
        }

        const folderPath = filePaths[0];
        console.log(`[Lane 2] Scanning folder: ${folderPath}`);
        
        try {
            // Non-recursive scan with withFileTypes: true as requested for performance
            const entries = fs.readdirSync(folderPath, { withFileTypes: true });
            
            const csvFiles = entries
                .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.csv'))
                .map(entry => {
                    const fullPath = path.join(folderPath, entry.name);
                    let stats;
                    try {
                        stats = fs.statSync(fullPath);
                    } catch (e) {
                        stats = { size: 0, mtimeMs: 0 };
                    }

                    return {
                        name: entry.name,
                        path: fullPath,
                        size: stats.size,
                        modified: stats.mtimeMs,
                        kind: 'file'
                    };
                });

            console.log(`[Lane 2] Found ${csvFiles.length} CSV files.`);

            return {
                success: true,
                folderPath,
                folderName: path.basename(folderPath),
                files: csvFiles
            };
        } catch (error) {
            console.error('[Lane 2] Explorer Error:', error);
            return { success: false, error: error.message };
        }
    });
}

module.exports = { initExplorerHandlers };
