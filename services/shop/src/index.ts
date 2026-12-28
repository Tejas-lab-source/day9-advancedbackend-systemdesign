import { loadConfig } from './config.ts';
import { startShop } from './server.ts';

const shop = await startShop(loadConfig());
process.once('SIGTERM', () => void shop.stop().then(() => process.exit(0)));
