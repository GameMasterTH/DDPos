export function isLocalTestTarget(url: URL) {
  return ["postgresql:", "postgres:"].includes(url.protocol) &&
    url.hostname === "127.0.0.1" && url.pathname === "/ddpos_test" && !url.hash &&
    (!url.search || url.search === "?schema=public");
}
