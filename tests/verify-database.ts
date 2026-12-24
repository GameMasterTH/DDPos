import "dotenv/config";
import { Client } from "pg";
import { testDatabaseUrl, verifyIdentity } from "./database-target";

export default async function verifyDatabase() {
  const url = testDatabaseUrl(process.env.TEST_DATABASE_URL);
  const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const result = await client.query(`SELECT current_database() AS name, current_user AS role,
      host(inet_server_addr()) AS host, inet_server_port() AS port`);
    verifyIdentity(url, result.rows[0], process.env.GITHUB_ACTIONS === "true");
  } finally {
    await client.end();
  }
}
