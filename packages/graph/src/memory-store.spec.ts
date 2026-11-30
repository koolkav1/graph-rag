import { MemoryStore } from './memory-store.js';
import { storeContract } from './store.test-support.js';

storeContract('memory', async () => new MemoryStore());
