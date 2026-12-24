import { isLocalTestTarget } from "../lib/server/test-target";

export function testDatabaseUrl(value: string | undefined) {
  if (value && URL.canParse(value)) {
    const url = new URL(value);
    if (url.username && isLocalTestTarget(url)) return url;
  }
  throw new Error("Refusing tests outside isolated local ddpos_test.");
}

type Identity = { name: string; role: string; host: string; port: number };
export function verifyIdentity(url: URL, target: Identity, actions: boolean) {
  const bridge = actions && target.role === "ddpos_ci" && target.port === 5432 &&
    /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(target.host);
  if (target.name !== "ddpos_test" || target.role !== decodeURIComponent(url.username) ||
      target.port !== Number(url.port || 5432) || (target.host !== "127.0.0.1" && !bridge)) {
    throw new Error("Connected PostgreSQL identity does not match isolated test target.");
  }
}
