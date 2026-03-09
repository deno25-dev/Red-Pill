const { parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

// --- CONSTANTS ---
const CHUNK_SIZE = 10000; // Update progress every N lines

// --- PARSING LOGIC (Replicated from dataUtils.ts to run standalone) ---
const parseLine = (line) => {
    if (!line || !line.trim() || !/^\d/.test(line.trim())) return null;

    // 1. Auto-Detect Delimiter
    const delimiter = line.indexOf(';') > -1 ? ';' : ',';
    const parts = line.split(delimiter);

    // Require at least 5 columns (Date, Time|Open, High, Low, Close)
    if (parts.length < 5) return null;

    try {
        let dateStr = '';
        let timestamp = 0;
        let open = 0, high = 0, low = 0, close = 0, volume = 0;

        const p0 = parts[0].trim();
        const p1 = parts[1].trim();

        // Robust Mapping for Split Date/Time (YYYYMMDD + HH:MM:SS)
        const isDateColumn = /^\d{8}$/.test(p0) || /^\d{4}[\.\-\/]\d{2}[\.\-\/]\d{2}$/.test(p0);
        const isTimeColumn = p1.includes(':');

        if (isDateColumn && isTimeColumn) {
            // Normalize Date
            let cleanDate = p0.replace(/[\.\-\/]/g, '');
            if (cleanDate.length === 8) {
                cleanDate = `${cleanDate.substring(0,4)}-${cleanDate.substring(4,6)}-${cleanDate.substring(6,8)}`;
            }
            
            // Combine
            dateStr = `${cleanDate}T${p1}`;
            
            // Map OHLCV - indices shifted because time is separate
            open = parseFloat(parts[2]);
            high = parseFloat(parts[3]);
            low = parseFloat(parts[4]);
            close = parseFloat(parts[5]);
            // Volume is optional, usually index 6 in this format
            if (parts.length > 6) {
                const v = parseFloat(parts[6]);
                volume = isNaN(v) ? 0 : v;
            }
        } else {
             // Fallback to Standard (Single Column Date/Timestamp)
             dateStr = p0;
             open = parseFloat(parts[1]);
             high = parseFloat(parts[2]);
             low = parseFloat(parts[3]);
             close = parseFloat(parts[4]);
             if (parts.length > 5) {
                 const v = parseFloat(parts[5]);
                 volume = isNaN(v) ? 0 : v;
             }
        }

        if (isNaN(open) || isNaN(close)) return null;

        timestamp = new Date(dateStr).getTime();

        // Fallback validation for timestamp
        if (isNaN(timestamp)) {
            // Attempt pure numeric parse (e.g. unix timestamp in col 0)
            timestamp = parseFloat(dateStr);
            // Heuristic for seconds vs ms
            if (!isNaN(timestamp) && timestamp < 10000000000) timestamp *= 1000;
        }

        if (isNaN(timestamp) || timestamp <= 0) return null;

        return {
            time: timestamp,
            open,
            high,
            low,
            close,
            volume,
            // We omit dateStr to save memory in the massive array
        };
    } catch (e) {
        return null;
    }
};

const getFileHash = (filePath) => {
    return new Promise((resolve, reject) => {
        try {
            const stats = fs.statSync(filePath);
            const key = `${filePath}_${stats.mtimeMs}_${stats.size}`;
            const hash = crypto.createHash('md5').update(key).digest('hex');
            resolve(hash);
        } catch (e) {
            reject(e);
        }
    });
};

const processFile = async ({ filePath, cacheDir }) => {
    try {
        if (!fs.existsSync(filePath)) {
            throw new Error(`File not found: ${filePath}`);
        }

        // 1. Cache Check
        const fileHash = await getFileHash(filePath);
        const cacheFile = path.join(cacheDir, `${fileHash}.json`);
        
        if (fs.existsSync(cacheFile)) {
            parentPort.postMessage({ type: 'progress', progress: 100, status: 'Loading from cache...' });
            // Return cache file path instead of data to prevent Network Service crash
            parentPort.postMessage({ type: 'success', cachePath: cacheFile, fromCache: true });
            return;
        }

        // Ensure cache directory exists
        if (!fs.existsSync(cacheDir)) {
            fs.mkdirSync(cacheDir, { recursive: true });
        }

        // 2. Stream Processing - write directly to temp file to avoid memory explosion
        const stats = fs.statSync(filePath);
        const totalSize = stats.size;
        let processedSize = 0;
        let lineCount = 0;
        let recordCount = 0;
        
        const tempFile = path.join(cacheDir, `${fileHash}.tmp`);
        const writeStream = fs.createWriteStream(tempFile);
        let firstRecord = true;
        
        const fileStream = fs.createReadStream(filePath);
        const rl = readline.createInterface({
            input: fileStream,
            crlfDelay: Infinity
        });

        parentPort.postMessage({ type: 'progress', progress: 0, status: 'Parsing CSV...' });

        // Throttle progress updates - track last sent time
        let lastProgressUpdate = 0;
        const PROGRESS_THROTTLE_MS = 500;

        for await (const line of rl) {
            processedSize += line.length + 1;
            lineCount++;

            const parsed = parseLine(line);
            if (parsed) {
                // Stream directly to file instead of holding in memory
                if (!firstRecord) writeStream.write(',');
                writeStream.write(JSON.stringify(parsed));
                firstRecord = false;
                recordCount++;
            }

            // Throttled progress updates (every 500ms max)
            const now = Date.now();
            if (lineCount % CHUNK_SIZE === 0 || now - lastProgressUpdate > PROGRESS_THROTTLE_MS) {
                const percent = Math.min(99, Math.round((processedSize / totalSize) * 100));
                parentPort.postMessage({ type: 'progress', progress: percent, status: `Ingesting... (${recordCount} records)` });
                lastProgressUpdate = now;
            }
        }

        writeStream.end();

        // Wait for stream to finish
        await new Promise((resolve) => writeStream.on('finish', resolve));

        // 3. Read temp file, sort, deduplicate, and write final cache
        parentPort.postMessage({ type: 'progress', progress: 99, status: 'Sorting & deduplicating...' });
        
        const tempContent = fs.readFileSync(tempFile, 'utf8');
        let results = tempContent ? JSON.parse(`[${tempContent}]`) : [];
        
        // Free temp file memory
        fs.unlinkSync(tempFile);

        // Sort and deduplicate
        results.sort((a, b) => a.time - b.time);

        const uniqueData = [];
        if (results.length > 0) {
            uniqueData.push(results[0]);
            for (let i = 1; i < results.length; i++) {
                if (results[i].time !== results[i-1].time) {
                    uniqueData.push(results[i]);
                }
            }
        }

        // Free results array
        results = null;

        // 4. Final caching
        parentPort.postMessage({ type: 'progress', progress: 100, status: 'Caching...' });
        fs.writeFileSync(cacheFile, JSON.stringify(uniqueData));

        // Return cache file path instead of data to prevent Network Service crash
        parentPort.postMessage({ type: 'success', cachePath: cacheFile, fromCache: false });

    } catch (error) {
        parentPort.postMessage({ type: 'error', error: error.message });
    }
};

// --- WORKER ENTRY POINT ---
parentPort.on('message', (msg) => {
    if (msg.type === 'start') {
        processFile(msg.payload);
    }
});
