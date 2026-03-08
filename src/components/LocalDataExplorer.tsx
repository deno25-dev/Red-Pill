
import React, { useState } from 'react';
import { 
  FolderSearch, 
  X, 
  FileText, 
  Search, 
  HardDrive,
  Info,
  Clock,
  ExternalLink
} from 'lucide-react';

interface LocalDataExplorerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (file: any) => void;
}

const LocalDataExplorer: React.FC<LocalDataExplorerProps> = ({ 
  isOpen, 
  onClose, 
  onSelect 
}) => {
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isScanning, setIsScanning] = useState(false);

  const electron = (window as any).electronAPI;

  const handleSelectFolder = async () => {
    if (!electron || !electron.exploreFolder) {
      console.error("Explorer API not available");
      return;
    }
    setIsScanning(true);
    try {
      const result = await electron.exploreFolder();
      if (result.success) {
        setFolderPath(result.folderPath);
        setFolderName(result.folderName);
        setFiles(result.files);
      }
    } catch (error) {
      console.error("Failed to explore folder", error);
    } finally {
      setIsScanning(false);
    }
  };

  const filteredFiles = files.filter(f => 
    f.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-6 animate-in fade-in duration-200">
      <div className="w-full max-w-4xl h-[75vh] bg-[#0f172a] border border-[#334155] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between px-8 py-6 border-b border-[#334155] bg-[#1e293b]">
          <div className="flex flex-col gap-1">
            <h2 className="text-2xl font-bold text-white flex items-center gap-3">
              <FolderSearch className="text-emerald-500 fill-emerald-500/20" size={28} />
              Local Data Explorer
            </h2>
            <p className="text-slate-400 text-sm">
              Ad-hoc exploration for external drives or network folders.
            </p>
          </div>
          <button 
            onClick={onClose}
            className="p-2 bg-[#334155] hover:bg-[#475569] rounded-full text-slate-300 hover:text-white transition-colors"
          >
            <X size={24} />
          </button>
        </div>

        {/* Action Bar */}
        <div className="px-8 py-6 border-b border-[#334155] bg-[#0f172a] flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <button
              onClick={handleSelectFolder}
              disabled={isScanning}
              className={`
                flex items-center gap-2 px-6 py-3 rounded-xl font-bold transition-all
                ${isScanning 
                  ? 'bg-slate-700 text-slate-400 cursor-not-allowed' 
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-900/20 active:scale-95'}
              `}
            >
              <HardDrive size={20} className={isScanning ? 'animate-pulse' : ''} />
              {isScanning ? 'Scanning...' : 'Select Folder'}
            </button>

            {folderPath && (
              <div className="flex-1 min-w-0 bg-[#1e293b] border border-[#334155] rounded-xl px-4 py-3 flex items-center gap-3">
                <Info size={16} className="text-blue-400 shrink-0" />
                <span className="text-slate-300 text-sm truncate font-mono">
                  {folderPath}
                </span>
              </div>
            )}
          </div>

          {folderPath && (
            <div className="relative">
              <Search className="absolute left-4 top-3 text-slate-500" size={18} />
              <input 
                type="text" 
                placeholder={`Search in ${folderName}...`}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-[#1e293b] border border-[#334155] rounded-xl py-2.5 pl-11 pr-4 text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/50 transition-all"
              />
            </div>
          )}
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-8 custom-scrollbar bg-[#0b0f19]">
          {!folderPath ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 opacity-50 space-y-4">
              <FolderSearch size={64} />
              <div className="text-center">
                <p className="text-lg font-medium">No folder selected</p>
                <p className="text-sm max-w-xs">Select a directory to scan for CSV data. This will not index files permanently.</p>
              </div>
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 opacity-50 space-y-4">
              <FileText size={48} />
              <p className="text-lg">No CSV files found in this directory</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2">
              {filteredFiles.map((file, idx) => (
                <div 
                  key={idx}
                  className="group flex items-center justify-between p-4 rounded-xl bg-[#1e293b] border border-[#334155] hover:border-emerald-500/50 transition-all hover:bg-[#243146]"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-[#0f172a] flex items-center justify-center text-emerald-500 group-hover:scale-110 transition-transform">
                      <FileText size={20} />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-bold text-slate-100 truncate">{file.name}</span>
                      <div className="flex items-center gap-3 text-xs text-slate-500">
                        <span className="flex items-center gap-1">
                          <Clock size={12} />
                          {new Date(file.modified).toLocaleDateString()}
                        </span>
                        <span>•</span>
                        <span>{formatSize(file.size)}</span>
                      </div>
                    </div>
                  </div>
                  
                  <button
                    onClick={() => onSelect(file)}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600/10 hover:bg-emerald-600 text-emerald-400 hover:text-white border border-emerald-500/20 transition-all font-bold text-sm"
                  >
                    Open
                    <ExternalLink size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-8 py-3 bg-[#1e293b] border-t border-[#334155] text-xs text-slate-500 flex justify-between items-center">
            <div className="flex items-center gap-4">
              <span>{filteredFiles.length} files found</span>
              {folderPath && <span className="text-emerald-500/50 font-bold uppercase tracking-tighter">Lane 2: Lazy-Scan Active</span>}
            </div>
            <span>ESC to close</span>
        </div>
      </div>
    </div>
  );
};

export default LocalDataExplorer;
