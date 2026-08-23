import { spawn, spawnSync } from "node:child_process";
import { access, mkdir, readFile, readdir } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseMusicXmlFiles } from "../lib/musicxml";
import type { StructuredScore } from "../lib/score";

export type OmrStatus = {
  available: boolean;
  engine: "Audiveris";
  command?: string;
  version?: string;
  reason?: string;
};

type OutputFile = { name: string; data: Uint8Array };
let statusCache: { at: number; value: OmrStatus } | undefined;

function candidateCommands(): string[] {
  const configured = process.env.AUDIVERIS_COMMAND?.trim();
  const candidates = [
    configured,
    process.platform === "darwin" ? "/Applications/Audiveris.app/Contents/MacOS/Audiveris" : undefined,
    process.platform === "darwin" ? path.join(homedir(), "Applications/Audiveris.app/Contents/MacOS/Audiveris") : undefined,
    process.platform === "win32" ? "C:\\Program Files\\Audiveris\\Audiveris.exe" : undefined,
    process.platform !== "win32" ? "/usr/local/bin/audiveris" : undefined,
    process.platform !== "win32" ? "/usr/bin/audiveris" : undefined,
  ];
  return [...new Set(candidates.filter((candidate): candidate is string => Boolean(candidate)))];
}

function locateCommand(): string | undefined {
  for (const command of candidateCommands()) {
    if (path.isAbsolute(command) && existsSync(command)) return command;
  }
  const lookup = spawnSync(process.platform === "win32" ? "where" : "which", ["audiveris"], { encoding: "utf8", timeout: 3_000 });
  const found = lookup.status === 0 ? lookup.stdout.trim().split(/\r?\n/)[0] : "";
  return found || undefined;
}

function runProcess(command: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_UPDATE_CHECK: "1" } });
    let stdout = "";
    let stderr = "";
    const append = (current: string, chunk: Buffer) => (current + chunk.toString("utf8")).slice(-96_000);
    child.stdout.on("data", (chunk: Buffer) => { stdout = append(stdout, chunk); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = append(stderr, chunk); });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Local recognition exceeded the ${Math.round(timeoutMs / 60_000)} minute limit.`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const detail = (stderr || stdout).split(/\r?\n/).filter(Boolean).slice(-5).join(" ").replace(/(key|token|secret)=[^\s]+/gi, "$1=[redacted]");
        reject(new Error(`Audiveris stopped with exit code ${code ?? "unknown"}.${detail ? ` ${detail}` : ""}`));
      }
    });
  });
}

export async function getOmrStatus(force = false): Promise<OmrStatus> {
  if (!force && statusCache && Date.now() - statusCache.at < 30_000) return statusCache.value;
  const command = locateCommand();
  if (!command) {
    const value: OmrStatus = {
      available: false,
      engine: "Audiveris",
      reason: "Audiveris is not installed or AUDIVERIS_COMMAND is not configured.",
    };
    statusCache = { at: Date.now(), value };
    return value;
  }
  try {
    await access(command, constants.X_OK);
    const { stdout, stderr } = await runProcess(command, ["-version"], 20_000);
    const version = `${stdout}\n${stderr}`.match(/Version:\s*([^\r\n]+)/i)?.[1]?.trim()
      ?? `${stdout}\n${stderr}`.match(/Audiveris\s+([\d.]+)/i)?.[1];
    const value: OmrStatus = { available: true, engine: "Audiveris", command, version: version || "installed" };
    statusCache = { at: Date.now(), value };
    return value;
  } catch (error) {
    const value: OmrStatus = { available: false, engine: "Audiveris", command, reason: error instanceof Error ? error.message : "Audiveris could not start." };
    statusCache = { at: Date.now(), value };
    return value;
  }
}

async function collectOutputs(directory: string): Promise<OutputFile[]> {
  const outputs: OutputFile[] = [];
  async function visit(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(fullPath);
      else if (/\.(mxl|musicxml)$/i.test(entry.name) || (/\.xml$/i.test(entry.name) && !entry.name.endsWith("playlist.xml"))) {
        outputs.push({ name: entry.name, data: new Uint8Array(await readFile(fullPath)) });
      }
    }
  }
  await visit(directory);
  return outputs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export async function scanWithAudiveris(options: {
  inputPath: string;
  outputDirectory: string;
  source: NonNullable<StructuredScore["source"]>;
}): Promise<{ score: StructuredScore; musicXml: string[]; engine: string }> {
  const status = await getOmrStatus();
  if (!status.available || !status.command) throw new Error(status.reason ?? "Audiveris is unavailable.");
  await mkdir(options.outputDirectory, { recursive: true });
  const timeoutMs = Math.max(60_000, Number(process.env.OMR_TIMEOUT_MS) || 10 * 60_000);
  await runProcess(status.command, [
    "-batch",
    "-transcribe",
    "-export",
    "-output",
    options.outputDirectory,
    "--",
    options.inputPath,
  ], timeoutMs);
  const outputs = await collectOutputs(options.outputDirectory);
  const parsed = await parseMusicXmlFiles(outputs, { ...options.source, omrEngine: `Audiveris ${status.version ?? "installed"}` });
  const pageCount = Math.max(1, ...parsed.score.measures.map((measure) => measure.page));
  parsed.score.source = { ...parsed.score.source!, pageCount };
  return { ...parsed, engine: parsed.score.source.omrEngine! };
}
