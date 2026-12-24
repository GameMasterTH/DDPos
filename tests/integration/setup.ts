import verifyDatabase from "../verify-database";

// Await before collecting a suite, including single-file runs with destructive hooks.
await verifyDatabase();
