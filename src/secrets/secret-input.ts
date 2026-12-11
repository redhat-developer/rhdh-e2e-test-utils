import { readFile as defaultReadFile } from "node:fs/promises";
import { stripTrailingLineEndings } from "./note-value.js";

export interface SecretInput {
  value: string;
  byteLength: number;
  storage: "note" | "attachment";
}

export interface SecretInputOptions {
  fromFile?: string;
  fromStdin?: boolean;
  allowEmpty?: boolean;
  readFile?: (path: string) => Promise<Buffer>;
  stdin?: SecretInputStream;
}

export type SecretInputStream = (
  | Iterable<Buffer | string>
  | AsyncIterable<Buffer | string>
) & { isTTY?: boolean };

export async function readSecretInput(
  options: SecretInputOptions,
): Promise<SecretInput> {
  const sourceCount =
    Number(options.fromFile !== undefined) + Number(options.fromStdin === true);
  if (sourceCount !== 1) {
    throw new Error("Exactly one of --from-file or --from-stdin is required");
  }

  const fromFile = options.fromFile !== undefined;
  const stdin = options.stdin ?? process.stdin;
  if (!fromFile && stdin.isTTY === true) {
    throw new Error(
      "--from-stdin requires piped input; use --from-file for a file",
    );
  }
  const bytes = fromFile
    ? await (options.readFile ?? defaultReadFile)(options.fromFile!)
    : await readStdin(stdin);
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
  } catch {
    throw new Error("Secret input must be valid UTF-8");
  }
  const value = fromFile ? decoded : stripTrailingLineEndings(decoded);
  if (value.length === 0 && options.allowEmpty !== true) {
    throw new Error("Empty secret input requires --allow-empty");
  }
  return {
    value,
    byteLength: fromFile ? bytes.length : Buffer.byteLength(value, "utf8"),
    storage: fromFile ? "attachment" : "note",
  };
}

async function readStdin(input: SecretInputStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
  }
  return Buffer.concat(chunks);
}
