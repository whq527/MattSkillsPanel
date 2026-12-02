import { createHttpHostAdapter } from './http-host-adapter.mjs';
import { startPanel } from './client.js';

startPanel(createHttpHostAdapter());
