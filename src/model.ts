export type ProxyIssue = { reason: 'control' | 'auth' | 'connection'; profileId?: string };

export interface ProxyConfig {
  scheme: 'http' | 'https';
  host: string;
  port: number;
  username?: string;
  password?: string;
  hasCredentials?: boolean;
  clearCredentials?: boolean;
}

export interface Profile {
  id: string;
  name: string;
  kind: 'real' | 'low' | 'medium' | 'high' | 'fixed';
  latitude?: number;
  longitude?: number;
  address?: string;
  radius?: number;
  minutes?: number;
  languages?: string[];
  locale?: string;
  timeZone?: string;
  paranoid?: boolean;
  proxy?: ProxyConfig;
}

export interface Config {
  revision?: number;
  profiles: Profile[];
  defaultId: string;
  mode: 'except' | 'only';
  lists: {
    except: Record<string, { enabled: boolean; native?: boolean }>;
    only: Record<string, boolean>;
  };
  rules: Record<string, { profileId: string; enabled: boolean }>;
}
