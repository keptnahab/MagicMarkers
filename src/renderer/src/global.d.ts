import { ElectronApi } from '@shared/ipc';

declare global {
  interface Window {
    api: ElectronApi;
  }
}

export {};
