/// <reference types="vite/client" />
import type { QuehunAPI } from '../../electron/preload';

declare global {
  interface Window {
    quehunAPI?: QuehunAPI;
  }
}

export {};
