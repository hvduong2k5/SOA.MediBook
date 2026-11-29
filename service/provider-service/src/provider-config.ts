import { Injectable } from "@nestjs/common";
import type { PoolConfig } from "pg";

function readPort(name: string, fallback: number): number {
  const setting = process.env[name];
  if (setting === undefined) {
    return fallback;
  }

  const port = Number(setting);
  if (!/^\d+$/.test(setting) || port < 1 || port > 65535) {
    throw new Error(`${name} must be a TCP port between 1 and 65535`);
  }
  return port;
}

function readDatabaseConfig(): PoolConfig {
  const connectionString = process.env.PROVIDER_DB_URL?.trim();
  if (connectionString) {
    const url = URL.parse(connectionString);
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol)) {
      throw new Error("PROVIDER_DB_URL must be a PostgreSQL connection URL");
    }
    return { connectionString };
  }

  const password = process.env.PROVIDER_DB_PASSWORD;
  if (!password) {
    throw new Error("Set PROVIDER_DB_URL or PROVIDER_DB_PASSWORD");
  }

  return {
    host: "127.0.0.1",
    port: readPort("PROVIDER_DB_PORT", 55433),
    database: "provider_db",
    user: "provider",
    password,
  };
}

@Injectable()
export class ProviderConfig {
  readonly host = process.env.PROVIDER_HOST?.trim() || "127.0.0.1";
  readonly port = readPort("PROVIDER_PORT", 8083);
  readonly database = readDatabaseConfig();
}
