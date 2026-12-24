/**
 * Parsed container image reference for the RHDH Helm chart (`image`).
 *
 * `tag` and `digest` are both optional individually, but at least one of them
 * must be present. When both are set the digest wins — that is how the chart's
 * Bitnami `common.images.image` helper renders the reference.
 */
export interface ImageReference {
  registry: string;
  repository: string;
  tag?: string;
  digest?: string;
}

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

/**
 * Parse an image reference such as
 * `quay.io/rhdh-community/rhdh:pr-5699-be9a90d5` or
 * `quay.io/rhdh-community/rhdh@sha256:…` into the registry/repository/(tag|digest)
 * fields the chart expects.
 *
 * The registry is required: a bare `repo:tag` would be ambiguous between Docker
 * Hub and a local registry.
 */
export function parseImageReference(reference: string): ImageReference {
  const trimmed = reference.trim();
  if (!trimmed) {
    throw new Error("RHDH_IMAGE is empty");
  }
  if (/\s/.test(trimmed)) {
    throw new Error(`RHDH_IMAGE contains whitespace: "${reference}"`);
  }

  let name = trimmed;
  let digest: string | undefined;
  const atIndex = name.indexOf("@");
  if (atIndex !== -1) {
    digest = name.slice(atIndex + 1);
    name = name.slice(0, atIndex);
    if (!DIGEST_PATTERN.test(digest)) {
      throw new Error(
        `RHDH_IMAGE digest must be "sha256:<64 hex characters>": "${reference}"`,
      );
    }
  }

  let tag: string | undefined;
  const lastSlash = name.lastIndexOf("/");
  const lastColon = name.lastIndexOf(":");
  if (lastColon > lastSlash) {
    tag = name.slice(lastColon + 1);
    name = name.slice(0, lastColon);
  }

  const firstSlash = name.indexOf("/");
  if (firstSlash === -1) {
    throw new Error(`RHDH_IMAGE must include a registry: "${reference}"`);
  }

  const registry = name.slice(0, firstSlash);
  const repository = name.slice(firstSlash + 1);
  if (
    !registry.includes(".") &&
    !registry.includes(":") &&
    registry !== "localhost"
  ) {
    throw new Error(`RHDH_IMAGE registry looks invalid: "${registry}"`);
  }
  if (!repository) {
    throw new Error(`RHDH_IMAGE has no repository: "${reference}"`);
  }
  if (!tag && !digest) {
    throw new Error(
      `RHDH_IMAGE must include a tag or a digest: "${reference}"`,
    );
  }
  if (tag === "") {
    throw new Error(`RHDH_IMAGE has an empty tag: "${reference}"`);
  }

  return {
    registry,
    repository,
    ...(tag ? { tag } : {}),
    ...(digest ? { digest } : {}),
  };
}

/**
 * Merge a parsed image reference into Helm values at `image`, preserving any
 * other values in that tree. The RHDH chart renders that block through the
 * Bitnami `common.images.image` helper, so a digest wins over a tag.
 *
 * When a tag-only override is applied we clear `digest` to `""` so the chart's
 * default digest (if any) does not win over the requested tag.
 */
export function setHelmImage(
  values: Record<string, unknown>,
  image: ImageReference,
): void {
  const current = (values.image as Record<string, unknown> | undefined) ?? {};
  const merged: Record<string, unknown> = {
    ...current,
    ...image,
  };
  if (image.tag && !image.digest) {
    merged.digest = "";
  }
  values.image = merged;
}
