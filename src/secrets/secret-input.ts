import { readFile as defaultReadFile } from "node:fs/promises";
import { stripTrailingLineEndings } from "./note-value.js";

export type SecretStorage = "note" | "attachment";

/** Raw input as read from its source, before the target form is known. */
export interface SecretInput {
  value: string;
  byteLength: number;
  storage: SecretStorage;
}

/** Input normalized for the storage form it is written to. */
export interface ResolvedSecretValue {
  value: string;
  byteLength: number;
  storage: SecretStorage;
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

/**
 * Reads the selected input source and returns it unnormalized. The empty check
 * here covers raw emptiness only; normalizing for the target storage form can
 * empty the value further, which `resolveSecretValue` validates.
 */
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
  if (decoded.length === 0 && options.allowEmpty !== true) {
    throw new Error("Empty secret input requires --allow-empty");
  }
  return {
    value: decoded,
    byteLength: bytes.length,
    storage: fromFile ? "attachment" : "note",
  };
}

/**
 * Normalizes the raw input for the storage form of the target. Note-backed
 * items hold values, so trailing line endings added by `echo` or `cat` are
 * stripped; attachment-backed items hold files and stay byte-exact. The empty
 * check applies to the resolved value, so input that is only line endings
 * requires `--allow-empty` for a note target but stays valid for an attachment.
 */
export function resolveSecretValue(
  input: SecretInput,
  storage: SecretStorage,
  allowEmpty = false,
): ResolvedSecretValue {
  const value =
    storage === "note" ? stripTrailingLineEndings(input.value) : input.value;
  if (value.length === 0 && !allowEmpty) {
    throw new Error("Empty secret input requires --allow-empty");
  }
  return { value, byteLength: Buffer.byteLength(value, "utf8"), storage };
}

async function readStdin(input: SecretInputStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
  }
  return Buffer.concat(chunks);
}
