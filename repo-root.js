import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path to the Meridian code — stable under PM2, npm start, and CLI. */
export const REPO_ROOT = __dirname;

/**
 * Where config, secrets (.env), runtime state and logs live. Defaults to the
 * repo root; MERIDIAN_STATE_DIR moves them out of the code (e.g. a Docker volume).
 */
export const STATE_ROOT = process.env.MERIDIAN_STATE_DIR ? path.resolve(process.env.MERIDIAN_STATE_DIR) : REPO_ROOT;

/** Path to a config/state/log file under STATE_ROOT. */
export function repoPath(...segments) {
  return path.join(STATE_ROOT, ...segments);
}

/** Path to a file shipped with the code (always under REPO_ROOT). */
export function codePath(...segments) {
  return path.join(REPO_ROOT, ...segments);
}
