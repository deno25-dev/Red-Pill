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

  const getElectronAPI = () => {
    const api = (window as any).electronAPI;
    return api && api.onMarketUpdate ? api : null;
  };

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

    const unsubscribe = electron.onMarketUpdate((data: Record<string, LiveTicker>) => {
        const symbolList = Object.keys(data).map(key => data[key]);
        setTickers(symbolList);
        setLastUpdated(Date.now());
        
        if (!hasInitialData.current && symbolList.length > 0) {
            hasInitialData.current = true;
            setIsSettling(false);
        }
    });

    return () => {
        unsubscribe();
    };
  }, []);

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
