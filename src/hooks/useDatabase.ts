
export const useDatabase = () => {
    const pingDatabase = async () => {
        try {
            // @ts-ignore - window.api is injected via Electron preload
            const response = await window.api.databaseQuery('db:ping');
            return response;
        } catch (error) {
            console.error('[useDatabase] Ping failed:', error);
            throw error;
        }
    };

    const query = async (channel: string, data?: any) => {
        try {
            // @ts-ignore
            return await window.api.databaseQuery(channel, data);
        } catch (error) {
            console.error(`[useDatabase] Query failed on channel ${channel}:`, error);
            throw error;
        }
    };

    return {
        pingDatabase,
        query
    };
};
