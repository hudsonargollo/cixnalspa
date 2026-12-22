import * as path from 'path';

// Electron's app.getPath('userData') when packaged; CIXNAILARTIST_DATA_DIR overrides
// for headless (web) deployments; project root fallback for dev.
export function resolveDataDir(): string {
  if (process.env.CIXNAILARTIST_DATA_DIR) return process.env.CIXNAILARTIST_DATA_DIR;
  try {
    const electron: any = require('electron');
    const app = electron && typeof electron === 'object' ? electron.app : null;
    if (app && typeof app.getPath === 'function') {
      return app.isPackaged ? app.getPath('userData') : path.join(__dirname, '../');
    }
  } catch {
    // not running inside Electron
  }
  return path.join(__dirname, '../');
}

export function getDbPath(): string {
  return path.join(resolveDataDir(), 'cixnailartist.db');
}