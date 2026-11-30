import { execFileSync } from "node:child_process";
import path from "node:path";

/** Migrate and reseed the isolated end-to-end database before every run. */
export default function globalSetup(): void {
  const backend = path.resolve(import.meta.dirname, "../../backend");
  const env = { ...process.env, PATHWISE_DATABASE_URL: process.env.E2E_DATABASE_URL!, PATHWISE_ENVIRONMENT: "test", PATHWISE_AI_PROVIDER: "disabled" };
  const run = (args: string[]) => execFileSync(path.join(backend, ".venv/bin/python"), args, { cwd: backend, env, stdio: "pipe" });
  run(["-m", "alembic", "upgrade", "head"]);
  run(["-m", "pathwise.cli.seed", "--reset"]);
}
