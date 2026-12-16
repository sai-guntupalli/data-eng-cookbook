import { BrowserWorkerAdapter } from './browserAdapter';
import { RemoteHttpExecutionAdapter } from './remoteAdapter';
import type { ExecutionAdapter } from './types';

let singletonAdapter: ExecutionAdapter | null = null;

export function getExecutionAdapter(): ExecutionAdapter {
  if (!singletonAdapter) {
    const mode = import.meta.env.VITE_EXECUTION_MODE as string | undefined;
    const apiUrl = import.meta.env.VITE_EXECUTION_API_URL as string | undefined;
    if (mode === 'remote' && apiUrl) {
      singletonAdapter = new RemoteHttpExecutionAdapter(apiUrl);
    } else {
      singletonAdapter = new BrowserWorkerAdapter();
    }
  }
  return singletonAdapter;
}
