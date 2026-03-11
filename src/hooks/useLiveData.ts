import { useState, useCallback, useEffect, useRef } from 'react';
import { useOnlineStatus } from './useOnlineStatus';

export interface LiveTicker {
  symbol: string;
  lastPrice: string;
  priceChange: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
}

const DEFAULT_SYMBOLS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 
  'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'DOTUSDT', 'MATICUSDT',
  'LINKUSDT', 'LTCUSDT', 'UNIUSDT', 'ATOMUSDT'
];

const STORAGE_KEY = 'redpill_market_symbols';
const THROTTLE_MS = 100;

export const useMarketPrices = (userSymbol?: string) => {
  const isConnected = useOnlineStatus();
  
  const [watchedSymbols, setWatchedSymbols] = useState<string[]>(() => {
      try {
          const saved = localStorage.getItem(STORAGE_KEY);
          return saved ? JSON.parse(saved) : DEFAULT_SYMBOLS;
      } catch (e) {
          return DEFAULT_SYMBOLS;
      }
  });

  const [lastUpdated, setLastUpdated] = useState<number>(Date.now());
  const [tickers, setTickers] = useState<LiveTicker[]>([]);
  const [isSyncing] = useState(false);
  const [isSettling, setIsSettling] = useState(true);
  const hasInitialData = useRef(false);
  
  const pendingUpdateRef = useRef<Record<string, LiveTicker> | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastUpdateTimeRef = useRef<number>(0);

  const getElectronAPI = () => {
    const api = (window as any).electronAPI;
    return api && api.onMarketUpdate ? api : null;
  };

  const flushPendingUpdate = useCallback(() => {
    if (!pendingUpdateRef.current) return;
    
    const symbolList = Object.keys(pendingUpdateRef.current).map(key => pendingUpdateRef.current![key]);
    setTickers(symbolList);
    setLastUpdated(Date.now());
    pendingUpdateRef.current = null;
    rafIdRef.current = null;
    
    if (!hasInitialData.current && symbolList.length > 0) {
        hasInitialData.current = true;
        setIsSettling(false);
    }
  }, []);

  useEffect(() => {
    const electron = getElectronAPI();
    if (!electron) {
        setIsSettling(false);
        return;
    }

    electron.marketGetInitial().then((result: any) => {
        if (result.success && result.data) {
            const buffer = result.data;
            const symbolList = Object.keys(buffer).map(key => buffer[key]);
            if (symbolList.length > 0) {
                setTickers(symbolList);
                setLastUpdated(Date.now());
                hasInitialData.current = true;
                setIsSettling(false);
            }
        }
    });

    let unsubscribe: (() => void) | undefined;
    
    const handleUpdate = (data: Record<string, LiveTicker>) => {
        pendingUpdateRef.current = data;
        
        const now = performance.now();
        if (now - lastUpdateTimeRef.current >= THROTTLE_MS) {
            lastUpdateTimeRef.current = now;
            if (rafIdRef.current) {
                cancelAnimationFrame(rafIdRef.current);
            }
            rafIdRef.current = requestAnimationFrame(flushPendingUpdate);
        }
    };
    
    unsubscribe = electron.onMarketUpdate(handleUpdate);

    return () => {
        if (unsubscribe) {
            unsubscribe();
        }
        if (rafIdRef.current) {
            cancelAnimationFrame(rafIdRef.current);
        }
    };
  }, [flushPendingUpdate]);

  const addSymbol = useCallback((input: string) => {
      const normalized = input.trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      if (!normalized) return;
      
      let symbolToAdd = normalized;
      if (normalized.length <= 5 && !normalized.endsWith('USDT') && !normalized.endsWith('USD') && !normalized.endsWith('BTC') && !normalized.endsWith('ETH')) {
          symbolToAdd = `${normalized}USDT`;
      }

      setWatchedSymbols(prev => {
          if (prev.includes(symbolToAdd)) return prev;
          const newList = [symbolToAdd, ...prev]; 
          localStorage.setItem(STORAGE_KEY, JSON.stringify(newList));
          return newList;
      });
  }, []);

  const removeSymbol = useCallback((symbol: string) => {
      setWatchedSymbols(prev => {
          const newList = prev.filter(s => s !== symbol);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(newList));
          return newList;
      });
  }, []);

  const refetch = useCallback(() => {
      const electron = getElectronAPI();
      if (electron) {
          electron.marketGetInitial();
      }
  }, []);

  return {
    tickers,
    isConnected,
    isSyncing,
    isSettling,
    lastUpdated,
    error: null,
    addSymbol,
    removeSymbol,
    watchedSymbols,
    refetch
  };
};
