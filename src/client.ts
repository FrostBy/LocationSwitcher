import type { Config, ProxyIssue } from './model';

async function request<T>(action: string, config?: Config): Promise<T> {
  const response = await chrome.runtime.sendMessage({ action, config });
  if (response.error) throw new Error(response.error);
  return response.value;
}

export const loadConfig = () => request<Config>('load');
export const saveConfig = (config: Config) => request<Config>('save', config);
export const proxyStatus = () => request<ProxyIssue | null>('proxyStatus');
export const resetConfig = () => request<Config>('resetConfig');
export const resetCache = () => request<void>('resetCache');

export async function tabStatus(tabId: number): Promise<number | undefined> {
  try {
    return await chrome.tabs.sendMessage(tabId, { action: 'revision' }, { frameId: 0 });
  } catch {
    return undefined;
  }
}
