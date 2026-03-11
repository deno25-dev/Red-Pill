Red Pill Charting - Source of Truth
Revised Edition III - Electron & SQLite Core Version: 1.3.0 Last Updated: 2026-11-03

This application is a first desktop fully offline financial charting engine that enables users to back test trading data by uploading .csv files. Users can also glimpse market movements live using the market overview panel but for the most part the application is intended to be used offline – to serve regions that may have internet shortages or to serve users wishing to control sensitive information.

0.0: ARCHITECTURAL SOVEREIGNTY (ELECTRON NATIVE)
1.	RUNTIME: This is a 100% Electron application. 
2.	BACKEND: The "Main Process" is powered by Node.js. All file-system operations (FS) and heavy data parsing are handled in this process to avoid blocking the UI.
3.	UI ENGINE: React 18.2 (Stable). We maintain React 18 for compatibility with the charting engine.
4.	COMMUNICATION: Use IPC (Inter-Process Communication) via ipcMain and ipcRenderer.
o	The Bridge: A dual-layered bridge is exposed. window.api handles core database and asset indexing, while window.electronAPI handles file system operations, storage, and live data streaming.
o	Direct Access: React must never import Node.js modules; it must request actions via the api or electronAPI bridges.
5.	Process Isolation: This is a 100% Electron application. The Main Process is the orchestrator; the Renderer is a visual-only layer.
6.	The "Liveness" Rule: The Main Process must remain responsive to Chromium’s internal heartbeats. Blocking the Main thread for >100ms is strictly prohibited.
7.	Bridge Protocol: React must remain "pure." All side effects (I/O, WebSocket, SQLite) must be requested via IPC and executed in the Main process or a Worker Thread.
________________________________________
0.1: DATA SOVEREIGNTY (HYBRID PERSISTENCE)
To handle "massive datasets" from local CSV files while ensuring metadata integrity.
1.	DATABASE: SQLite (better-sqlite3) is the engine for asset indexing (Lane 1) and the Atomic Vault (Lane 3).
2.	HYBRID STORAGE MANDATE: Historical CSV data is ingested into a JSON-based Cache directory. Metadata (Drawings, Trades, Orders) is persisted as atomic JSON files within the /Database directory to ensure portability and ease of backup.
3.	WINDOWED STREAMING: The UI requests data via the ingestion pipeline. The Main Process reads from JSON cache files and returns the data to the chart.
4.	Storage Engine: better-sqlite3 manages relational indexes; the File System manages raw data blobs and metadata JSONs.
5.	Initialization Mandate: Heavy module initialization (DB, Explorer) must be deferred until 2000ms after the main window has loaded to ensure the UI remains responsive during the Vite handshake.
________________________________________
0.2: THE DUAL-STREAM LOGIC (PRESERVED)
The separation of data sources remains absolute. These streams/ lanes must not cross.

0.2.1.1 Data Acquisition Segregation
The application must strictly differentiate between Internal Asset Discovery and External Data Exploration. These two systems use different access methods and user flows.
0.2.1.2 LANE 1: The "Asset Library" (Internal/Automatic)
Scope: Managed internal data.
Asset Library Isolation (Rewritten)
•	Original Intent: Recursive discovery of market data. The Asset Library scanner is now Strictly Bound to the Assets/ directory.
•	Strict Constraint: The scanner must utilize an absolute path resolved at runtime. It is explicitly FORBIDDEN from traversing any directory outside of ROOT/Assets/.
•	File Type Lock: The Asset Library scanner shall only index files with the .csv extension. Any other file type (including .json, .txt, or .bin) encountered within the Assets/ tree must be ignored to prevent engine pollution.
•	Location: Strictly limited to the Assets/ folder within the application's root directory.
•	Discovery: Automatic & Recursive. Upon application launch (or "Refresh Library" command), the system must scan this folder for sub-directories (symbols) and CSV files.
•	User Flow: Zero-config. The user expects their organized crypto/forex library to appear instantly without manual selection.
•	Access Method: Uses the AssetLibrary component and the recursive scanDir logic in the Electron main process pointing to a folder named “Assets” in the root directory.
0.2.1.3 LANE 2: The "Data Explorer" (External/Manual)
•	Scope: Ad-hoc external analysis.
•	Location: Any directory on the user's local machine (Desktop, Downloads, External Drives).
•	Discovery: Manual & Targeted. Triggered only by a user-initiated System File Dialog.
•	User Flow: The user clicks "Open Folder" or "Import File," selects a path, and the app loads that specific instance without adding it to the permanent internal library.
•	Access Method: Uses the DataExplorer component and standard OS-level file pickers.
0.2.1.4 LANE 3:  Database folder  
This is a folder in the root dir which acts as a repository for all the "Save" functions on the chart. From sticky notes, trades, drawings, etc. anything that requires saving - short or long term - or has a save button explicitly or not. This is atomic saving which works by creating the relevant sub folder in the Database folder to save specified information.
1.	THE ROOT: The app ensures the existence of a /Database directory in the application's root.
2.	SYSTEM METADATA ONLY: This directory contains StickyNotes/, Layouts/, Settings/, Trades/, and Orders/ etc.
3.	ATOMIC JSON PERSISTENCE: Changes (e.g., creating a new Sticky Note or Drawing) trigger an immediate asynchronous write to a dedicated JSON file within the /Database hierarchy. This ensures data is human-readable and easily portable without full DB migration.
0.2.1.5 LANE 4: Market Overview (Online/Live)
•	Source: Live WebSocket/REST APIs (e.g., Binance API) via `hooks/useLiveData.ts`.
•	Mechanism: Fetches 24h ticker stats, spot prices, and volumes.
•	Constraint: This data is **only** displayed in the "Market Overview" side panel, Watchlist, or Header Ticker. It is **never** plotted on the main candlestick chart.
•	Failure State: If offline, this stream dies gracefully without breaking other lanes of data handling.
High-Frequency Ticker & Fixed Reconnection
To ensure real-time responsiveness in the Market Overview panel, the application utilizes a high-frequency broadcast strategy balanced by renderer-side throttling.
Throttled Broadcasting & Settling
Standard Interval: The Main process broadcasts market updates every 500ms. The UI (useLiveData.ts) implements an additional 100ms throttle via RequestAnimationFrame to prevent React render thrashing.
Settling Delay: Upon a transition from offline to online, the system enforces a "Settling State" until the first successful ticker snapshot is received.
Fixed Heartbeat Reconnection
Failure Handling: If the WebSocket connection is interrupted, the system implements a fixed 3-second heartbeat reconnection strategy.
Manual Reset: Any user-initiated "Retry" or "Refresh" action must immediately attempt to re-establish the stream.
State Integrity & Cleanup
Race Condition Protection: Use Ref-based buffering in the UI to ensure that high-frequency updates do not cause stale data overwrites.
Memory Management: All IPC listeners and WebSocket instances must be terminated during the application shutdown or component unmounting phase.
________________________________________

This is a significant milestone. As Chief Software Engineer, my priority is ensuring the Source of Truth (SoT) reflects the hard-won technical realities we encountered during the "Death Spiral" of the last few days.
The current draft is a strong start, but it lacks the specific "Guardrails" required to prevent the Network Service Crashes and Vite Ready Lags that nearly bricked the project. Below is the revised architectural mandate.
________________________________________

0.3: NEW MANDATE: THE "UI-FIRST" BOOT PROTOCOL
To prevent the Network Service Crash (ERROR:network_service_instance_impl.cc:599)
1.	Asynchronous Module Loading: No heavy business logic (DB init, library indexing) is allowed at the top-level scope of main.js.
2.	Vite Synchronization: Because the Vite Dev Server requires time to map dependencies, the Main Process must implement a 2000ms Handshake Delay before calling mainWindow.loadURL.
3.	Hardware Acceleration: Must remain disabled via app.disableHardwareAcceleration() to ensure stability across varying GPU environments.
0.4: EVENT & RENDER ISOLATION
To prevent UI Thrashing and 3-second "Jank" frames
1.	High-Frequency Input (The 15ms Rule): Mouse movement and cursor tracking must never be stored in React useState. They must be handled via useRef or direct DOM listeners to bypass the React Synthetic Event System.
2.	State Colocation: Global state (Redux/Context) is forbidden for "volatile" data. If a value changes more than 5 times per second (e.g., Live Price), it must be localized to the specific component using it.
3.	The "Yield" Requirement: Any render operation exceeding 50ms must be broken up using React Concurrent Mode (createRoot) and React.lazy to allow the browser to yield to the main thread.
________________________________________
