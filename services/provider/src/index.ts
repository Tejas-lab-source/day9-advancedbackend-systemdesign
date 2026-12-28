import { loadConfig } from './config.ts';
import { startProvider } from './server.ts';

const provider = await startProvider(loadConfig());
// Docker sends SIGTERM on "stop": finish the open deliveries first
process.once('SIGTERM', () => void provider.stop().then(() => process.exit(0)));
