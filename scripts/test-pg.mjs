// Runs the test suite against a real PostgreSQL with Row Level Security.
// Uses TEST_DATABASE_URL if given; otherwise starts a throwaway local cluster
// (needs PostgreSQL binaries; set PG_BIN, default /usr/lib/postgresql/16/bin).
// The app connects as a NON-superuser role, so RLS policies are actually enforced.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let url = process.env.TEST_DATABASE_URL;
let stop = () => {};

if (!url) {
  const bin = process.env.PG_BIN ?? "/usr/lib/postgresql/16/bin";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-pg-"));
  const port = 55432 + Math.floor(Math.random() * 1000);
  const asPg = process.getuid?.() === 0; // initdb refuses to run as root
  if (asPg) execFileSync("chown", ["postgres", dir]);
  const run = (cmd, args) => (asPg ? execFileSync("runuser", ["-u", "postgres", "--", path.join(bin, cmd), ...args], { stdio: "inherit" }) : execFileSync(path.join(bin, cmd), args, { stdio: "inherit" }));
  run("initdb", ["-D", path.join(dir, "data"), "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
  run("pg_ctl", ["-D", path.join(dir, "data"), "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1`, "-l", path.join(dir, "log"), "-w", "start"]);
  stop = () => {
    try {
      run("pg_ctl", ["-D", path.join(dir, "data"), "-m", "fast", "stop"]);
    } catch {}
  };
  const psql = (sql) => run("psql", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql]);
  psql("CREATE ROLE jarvis_app LOGIN PASSWORD 'test' NOSUPERUSER NOBYPASSRLS");
  psql("CREATE DATABASE jarvis OWNER jarvis_app");
  url = `postgresql://jarvis_app:test@127.0.0.1:${port}/jarvis`;
}

const res = spawnSync("npx", ["vitest", "run"], { stdio: "inherit", env: { ...process.env, JARVIS_TEST_PG_URL: url } });
stop();
process.exit(res.status ?? 1);
