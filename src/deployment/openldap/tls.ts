import { spawn } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const COMMAND_TIMEOUT_MS = 30_000;

export type OpenldapTlsMaterial = {
  directory: string;
  certPath: string;
  keyPath: string;
  caPath: string;
};

/**
 * Runs a command. Stdout is returned to the caller. Stderr is included only
 * when the process fails, and stdout is not, so a dry-run Secret manifest
 * cannot land in the thrown error.
 */
function runCommand(
  file: string,
  args: string[],
  input?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;

    const finish = (settle: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      settle();
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => {
        reject(
          new Error(
            `${file} ${args[0]} timed out after ${COMMAND_TIMEOUT_MS}ms`,
          ),
        );
      });
    }, COMMAND_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr.push(chunk);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.code === "ENOENT") {
          reject(new Error(`${file} is not available on PATH`));
          return;
        }
        reject(error);
      });
    });
    child.on("close", (code) => {
      finish(() => {
        if (code !== 0) {
          const errText = Buffer.concat(stderr).toString("utf8").trim();
          reject(new Error(`${file} ${args[0]} failed (${code}): ${errText}`));
          return;
        }
        resolve(Buffer.concat(stdout).toString("utf8"));
      });
    });

    child.stdin.end(input ?? "");
  });
}

/**
 * Self-signed certificate for OpenLDAP LDAPS. The image requires tls.crt,
 * tls.key, and ca.crt — for a self-signed peer the cert doubles as the CA.
 */
export async function generateOpenldapTls(
  hostname: string,
): Promise<OpenldapTlsMaterial> {
  const directory = await mkdtemp(path.join(tmpdir(), "openldap-tls-"));
  const keyPath = path.join(directory, "tls.key");
  const certPath = path.join(directory, "tls.crt");
  const caPath = path.join(directory, "ca.crt");

  try {
    // CN is limited to 64 characters. The namespace DNS name is longer than
    // that, so it goes in the SAN.
    await runCommand("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "2",
      "-subj",
      "/CN=openldap",
      "-addext",
      `subjectAltName=DNS:${hostname}`,
    ]);
    await copyFile(certPath, caPath);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }

  return { directory, certPath, keyPath, caPath };
}

export async function deleteOpenldapTls(
  material: OpenldapTlsMaterial,
): Promise<void> {
  await rm(material.directory, { recursive: true, force: true });
}

/** OpenLDAP TLS secret. The manifest is not logged. */
export async function applyOpenldapTlsSecret(
  namespace: string,
  secretName: string,
  material: OpenldapTlsMaterial,
): Promise<void> {
  const manifest = await runCommand("kubectl", [
    "create",
    "secret",
    "generic",
    secretName,
    "--namespace",
    namespace,
    "--from-file",
    `tls.crt=${material.certPath}`,
    "--from-file",
    `tls.key=${material.keyPath}`,
    "--from-file",
    `ca.crt=${material.caPath}`,
    "--dry-run=client",
    "-o",
    "yaml",
  ]);
  await runCommand("kubectl", ["apply", "-f", "-", "-n", namespace], manifest);
}
