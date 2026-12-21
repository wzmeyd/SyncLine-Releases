import type { UniWaveAPI } from '../electron/types';

declare global {
  interface Window {
    uniwave: UniWaveAPI;
  }
}

export {};
