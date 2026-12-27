import { app } from 'electron';
import path from 'node:path';

/** Icons live in /resources (dev) or next to app.asar (packaged). */
export function assetPath(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'resources', name)
    : path.join(__dirname, '../../resources', name);
}
