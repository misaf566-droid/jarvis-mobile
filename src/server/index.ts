import { buildApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db";

const config = loadConfig();
const db = await openDb({ dataDir: config.dataDir, databaseUrl: config.databaseUrl });
const { app, deps } = await buildApp({ config, db });

if (process.env.SCHEDULER_ENABLED !== "false") deps.scheduler.start(Number(process.env.SCHEDULER_INTERVAL_MS) || 20_000);

const shutdown = async () => {
  deps.scheduler.stop();
  await app.close();
  await db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: config.port, host: config.host });
console.log(
  `JARVIS MOBILE server on :${config.port} · db=${db.dialect} · ai=${deps.provider ? `${deps.provider.id}/${deps.provider.model}` : "basic mode (no AI key)"} · search=${deps.search?.id ?? "off"} · stt=${deps.stt?.id ?? "browser"} · tts=${deps.tts?.id ?? "browser"}`,
);
