import { buildApp } from './app';
import { createPool } from './db';
import { migrate } from './migrate';

const db = createPool();
await migrate(db);
const app = buildApp(db);
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
