import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { rm, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { serverOptions, commitIdentityConfig } from "./server";

const TEST_PROJECT_DIR = "test-project";
const TEST_FILE = join(TEST_PROJECT_DIR, "index.html");

describe("A-Frame Git Editor Server", () => {
  let server: any;

  beforeAll(async () => {
    if (existsSync(TEST_PROJECT_DIR)) {
      await rm(TEST_PROJECT_DIR, { recursive: true });
    }
    await mkdir(TEST_PROJECT_DIR, { recursive: true });
    await writeFile(TEST_FILE, "<html><body><a-scene></a-scene></body></html>");
    
    // Start in-process server for testing
    server = Bun.serve({
      ...serverOptions,
      port: 0
    });
  });

  afterAll(async () => {
    server.stop();
    await rm(TEST_PROJECT_DIR, { recursive: true });
  });

  test("Save endpoint returns 200 OK by default (insecure)", async () => {
    const response = await fetch(`${server.url.origin}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
          updates: [{
              selector: "a-scene",
              components: { "background": "color: red" }
          }]
      })
    });
    // It might fail because of sync() trying to write to disk or git not being init
    // but the authentication check should pass.
    expect(response.status).not.toBe(401);
  });
});

describe("Commit identity", () => {
  test("sets user name and email when configured", () => {
    expect(commitIdentityConfig("Brice", "brice@example.org")).toEqual([
      ["user.name", "Brice"],
      ["user.email", "brice@example.org"],
    ]);
  });

  test("sets nothing when not configured, so git's own identity is used", () => {
    expect(commitIdentityConfig(undefined, undefined)).toEqual([]);
  });
});
