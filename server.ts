import simpleGit, { type SimpleGitOptions } from "simple-git";
import { sync, type Changes } from "aframe-watcher-bun";
// @ts-ignore
import aframeInspector from "./node_modules/aframe-inspector/dist/aframe-inspector.min.js" with { type: "text" };
// @ts-ignore
import aframeMin from "./node_modules/aframe/dist/aframe-master.min.js" with { type: "text" };
import { name as projectName } from "./package.json";
import { config } from "dotenv";
import { readdir } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import path from "path";
// @ts-ignore
import envTemplate from "./env.template" with { type: "text" };

// First run with no configuration: start a .env from the commented template.
const dotEnvPath = path.join(process.cwd(), ".env");
if (!process.env.GIT_TEMPLATE_REPO && !existsSync(dotEnvPath)) {
  writeFileSync(dotEnvPath, envTemplate as string);
  console.log(`Created ${dotEnvPath} from the template. Edit it to configure the editor.`);
}

config();

const port = parseInt(process.env.PORT || "3000");

// Git config entries for the commit author/committer. Empty when nothing is configured,
// so git falls back to its own identity.
export function commitIdentityConfig(name: string | undefined, email: string | undefined): [string, string][] {
  const entries: [string, string][] = [];
  if (name) entries.push(["user.name", name]);
  if (email) entries.push(["user.email", email]);
  return entries;
}

const PROJECT_DIR = process.env.PROJECT_DIR || "project";
const GIT_TEMPLATE_REPO = process.env.GIT_TEMPLATE_REPO || "https://github.com/bcopy/my-wonderland";
const GIT_TEMPLATE_BRANCH = process.env.GIT_TEMPLATE_BRANCH || "aframe-git-editor";
const GIT_REMOTE_URL = process.env.GIT_REMOTE_URL;
const GIT_AUTH_TOKEN = process.env.GIT_AUTH_TOKEN;
// Commit author/committer. Needed when the machine has no global git identity.
const GIT_USER_NAME = process.env.GIT_USER_NAME;
const GIT_USER_EMAIL = process.env.GIT_USER_EMAIL;
const SAVE_AUTH_REQUIRED = (process.env.SAVE_AUTH_REQUIRED || "false") === "true";

// Path resolution: CLI arg > ENV > Default ./index.html
const cliPath = process.argv[2];
const envPath = process.env.AFRAME_WATCHER_HTML;
const defaultPath = path.join(PROJECT_DIR, "/*.html");

let examplePath = cliPath || envPath || defaultPath;
const isDefault = !cliPath && !envPath;

const file = Bun.file(examplePath);


// If the PROJECT_DIR does not exist or is empty, clone the template repository
const projectPath = path.join(process.cwd(), PROJECT_DIR);
let projectDirExists = false;
let projectDirIsEmpty = true;
let isDirectory = false;

try {
  const stats = await Bun.file(projectPath).stat();
  projectDirExists = true;
  isDirectory = stats.isDirectory();

  if (isDirectory) {
    const filesInProjectDir = await readdir(projectPath);
    console.log(`Found ${filesInProjectDir.length} files in Project directory ${projectPath}.`);
    projectDirIsEmpty = filesInProjectDir.length === 0;
  }
} catch (error) {
  console.log(`Project dir ${projectPath} does not exist or cannot be accessed.`);
  projectDirExists = false;
  isDirectory = false;
  projectDirIsEmpty = true; // If it doesn't exist, it's considered empty for the cloning logic
}

if (!projectDirExists || projectDirIsEmpty) {
  console.log(`[${projectName}] Project directory ${projectPath} not found or is empty. Exporting template...`);
  const git = simpleGit();
  
  // Export: clone with depth 1
  await git.clone(GIT_TEMPLATE_REPO, PROJECT_DIR, [
    "--depth", "1",
    "--single-branch",
    "--branch", GIT_TEMPLATE_BRANCH
  ]);
  
  // Remove .git to reinitialize a fresh repository if needed
  await Bun.$`rm -rf ${PROJECT_DIR}/.git`;

  // Initialize a fresh repository only if GIT_REMOTE_URL is specified
  if (GIT_REMOTE_URL) {
    console.log(`[${projectName}] Initializing fresh git repository...`);
    const projectGit = simpleGit(PROJECT_DIR);
    await projectGit.init();
    await projectGit.addRemote("origin", GIT_REMOTE_URL);
  }
} else {
  console.warn(`[${projectName}] Warning: Project directory ${PROJECT_DIR} already exists and is not empty. Skipping git export of template repository.`);
}

console.log(`[${projectName}] Starting A-Frame Bun Watcher on http://localhost:${port}...`);
console.log(`[${projectName}] Targeting file: ${examplePath}`);

export const serverOptions = {
  port,
  async fetch(req: Request) {
    const url = new URL(req.url);

    // 1. Serve static files from the PROJECT_DIR
    if (url.pathname === "/") {
      // Serve index.html from the project root
      const indexFilePath = path.join(PROJECT_DIR, "index.html");
      const indexFile = Bun.file(indexFilePath);
      if (await indexFile.exists()) {
        return new Response(indexFile, { headers: { "Content-Type": "text/html" } });
      }
    }

    const filePath = path.join(PROJECT_DIR, url.pathname);
    const file = Bun.file(filePath);

    if (await file.exists()) {
      return new Response(file);
    }

    // Serve A-Frame library (Bundled)
    if (url.pathname === "/aframe.min.js") {
      return new Response(aframeMin as any, {
        headers: { "Content-Type": "application/javascript" }
      });
    }

    // Serve A-Frame Inspector (Bundled)
    if (url.pathname === "/aframe-inspector.min.js") {
      return new Response(aframeInspector as any, {
        headers: { "Content-Type": "application/javascript" }
      });
    }

    // Handle Save Endpoint
    if (req.method === "POST" && url.pathname === "/save") {
      console.log("Triggering save...");
      try {
        // Authentication check (Optional based on AUTH_REQUIRED)
        if (SAVE_AUTH_REQUIRED && GIT_AUTH_TOKEN) {
          const authHeader = req.headers.get("authorization");
          const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
          if (token !== GIT_AUTH_TOKEN) {
            return new Response("Unauthorized", { 
              status: 401,
              headers: { "Access-Control-Allow-Origin": "*" }
            });
          }
        }

        const changes = (await req.json()) as Changes;
        console.log("Syncing save...");
        sync(changes, [examplePath]);
        console.log("Synched save.");

        // Commit changes to Git
        if (GIT_REMOTE_URL && GIT_AUTH_TOKEN) {
          const git = simpleGit(PROJECT_DIR);
          for (const [key, value] of commitIdentityConfig(GIT_USER_NAME, GIT_USER_EMAIL)) {
            await git.addConfig(key, value);
          }

          // Securely provide token via extraHeader to avoid cleartext in URL
          await git.addConfig(`http.${GIT_REMOTE_URL}.extraHeader`, `Authorization: Bearer ${GIT_AUTH_TOKEN}`);

          // Stage the whole project, not only the saved file: the first commit must include
          // the template's assets and components, or the live page will be missing them.
          await git.add(".");
          await git.commit("A-Frame scene update");
          // Push the current commit to main: the git server publishes its main branch to the live view
          await git.push(GIT_REMOTE_URL, "HEAD:main", { "--set-upstream": null, "--force": true } as any);
        }

        return new Response("OK", { 
          status: 200,
          headers: { "Access-Control-Allow-Origin": "*" }
        });
      } catch (e) {
        console.error("Error on save:", e);
        return new Response("Error on save", { status: 500 });
      }
    }

    // CORS Preflight
    if (req.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};

let server: any;
if (import.meta.main) {
  server = Bun.serve(serverOptions);
  console.log(`[${projectName}] ready at ${server.url}`);
}
