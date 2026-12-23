import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function parseEnvContent(content: string): Record<string, string> {
  const values: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    if (line.startsWith("export ")) {
      line = line.slice("export ".length).trim();
    }

    const equalsIndex = line.indexOf("=");

    if (equalsIndex <= 0) {
      continue;
    }

    const key = line.slice(0, equalsIndex).trim();
    let value = line.slice(equalsIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);

      if (quote === '"') {
        value = value
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    } else {
      const commentIndex = value.indexOf(" #");
      if (commentIndex >= 0) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    if (key) {
      values[key] = value;
    }
  }

  return values;
}

function loadRootEnvFile(): void {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(moduleDir, "../.env"),
    path.resolve(moduleDir, "../../../.env"),
  ];

  for (const filePath of candidates) {
    if (!existsSync(filePath)) {
      continue;
    }

    try {
      const parsed = parseEnvContent(readFileSync(filePath, "utf8"));

      for (const [key, value] of Object.entries(parsed)) {
        if (process.env[key] === undefined) {
          process.env[key] = value;
        }
      }
    } catch (error) {
      console.error(`[env] Failed to read ${filePath}`, error);
    }
  }
}

loadRootEnvFile();

function parsePort(raw: string | undefined): number {
  if (!raw) {
    return 8787;
  }

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65_535) {
    console.warn(
      `[env] Invalid PORT "${raw}", falling back to 8787.`,
    );
    return 8787;
  }

  return parsed;
}

export const env = {
  host: process.env.HOST?.trim() || "0.0.0.0",
  port: parsePort(process.env.PORT ?? process.env.WS_PORT),
  wsPath: process.env.WS_PATH?.trim() || "/ws",
  nodeEnv: process.env.NODE_ENV ?? "development",
};
