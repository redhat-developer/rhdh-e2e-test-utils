import type * as k8s from "@kubernetes/client-node";

/**
 * Progress detection for pod readiness waits: a wait that fails when the pods stop
 * moving, rather than after a fixed total time. No I/O here; the caller samples the
 * cluster and feeds each sample to a {@link StallTracker}.
 */

/** How long pods may show no progress before the wait fails. */
export const DEFAULT_STALL_SECONDS = 300;

/**
 * Backstop for a wait that keeps seeing progress without ever finishing, such as a
 * container stuck in a loop that keeps logging, or a pull that never reports back.
 * Healthy deployments, however slow, finish well before it.
 */
export const DEFAULT_MAX_WAIT_SECONDS = 30 * 60;

/** Events that mean a pod moved forward. Repeated BackOff or Unhealthy events do not. */
const PROGRESS_EVENT_REASONS = new Set([
  "Scheduled",
  "Pulled",
  "Created",
  "Started",
]);

/** Events that tell whether an image pull is running right now. */
const PULL_EVENT_REASONS = new Set(["Pulling", "Pulled", "Failed", "BackOff"]);

/** The waiting reasons of an image pull that failed; the kubelet alternates between them. */
export const IMAGE_PULL_REASONS = new Set(["ImagePullBackOff", "ErrImagePull"]);

/**
 * Waiting messages of an image-pull failure that the kubelet retries on its
 * own. They report throttling, not a bad reference, so the pull succeeds once
 * the limit clears.
 *
 * - `pull QPS exceeded`: the node's kubelet `registryPullQPS` limit, hit when
 *   many deployments start on one node at once.
 * - A registry rate limit (HTTP 429), worded per runtime and registry:
 *   `too many requests to registry` (CRI-O, used by OpenShift),
 *   `429 Too Many Requests` (containerd), `toomanyrequests` (registry error code).
 */
const TRANSIENT_IMAGE_PULL_MESSAGE = /pull QPS exceeded|too ?many ?requests/i;

/**
 * Whether a container waiting state is an image-pull failure the kubelet will
 * recover from. `ErrImagePull` carries the pull error in its message. Since
 * Kubernetes 1.32 `ImagePullBackOff` carries it too; on older clusters the
 * back-off message names only the image, so it is not classified as transient
 * and still fails fast.
 */
export function isTransientImagePullFailure(
  waiting: k8s.V1ContainerStateWaiting | undefined,
): boolean {
  if (!waiting?.reason || !IMAGE_PULL_REASONS.has(waiting.reason)) {
    return false;
  }
  return TRANSIENT_IMAGE_PULL_MESSAGE.test(waiting.message ?? "");
}

/** Init and main container statuses of a pod, init containers first. */
export function allContainerStatuses(pod: k8s.V1Pod): k8s.V1ContainerStatus[] {
  return [
    ...(pod.status?.initContainerStatuses ?? []),
    ...(pod.status?.containerStatuses ?? []),
  ];
}

export function isPodReady(pod: k8s.V1Pod): boolean {
  return (
    pod.status?.conditions?.find((c) => c.type === "Ready")?.status === "True"
  );
}

export type ProgressSample = {
  pods: k8s.V1Pod[];
  events: k8s.CoreV1Event[];
  /** Last log line of each started container that is not ready yet, keyed `pod/container`. */
  logTails: Map<string, string>;
};

function containerState(cs: k8s.V1ContainerStatus): string {
  const { waiting, running, terminated } = cs.state ?? {};
  if (waiting) {
    const reason = waiting.reason ?? "";
    return `waiting:${IMAGE_PULL_REASONS.has(reason) ? "ImagePull" : reason}`;
  }
  if (terminated) {
    return `terminated:${terminated.reason}:${terminated.exitCode}`;
  }
  return running ? "running" : "unknown";
}

function podState(pod: k8s.V1Pod): string {
  const containers = allContainerStatuses(pod).map(
    (cs) => `${cs.name}=${containerState(cs)}:${cs.ready}:${cs.restartCount}`,
  );
  return `${pod.metadata?.name}|${pod.status?.phase}|${isPodReady(pod)}|${containers.join(",")}`;
}

function eventTime(event: k8s.CoreV1Event): number {
  const time =
    event.lastTimestamp ??
    event.series?.lastObservedTime ??
    event.eventTime ??
    event.firstTimestamp;
  return time ? new Date(time).getTime() : 0;
}

/**
 * Events about the sampled pods with one of `reasons`. Matched by UID, because a
 * StatefulSet pod reuses its predecessor's name and would inherit its events.
 */
function podEvents(
  sample: ProgressSample,
  reasons: Set<string>,
): k8s.CoreV1Event[] {
  const uids = new Set(sample.pods.map((p) => p.metadata?.uid));
  return sample.events.filter(
    (e) =>
      e.involvedObject.kind === "Pod" &&
      uids.has(e.involvedObject.uid) &&
      reasons.has(e.reason ?? ""),
  );
}

/**
 * Everything that changes when pods make progress: container state transitions,
 * restarts, readiness, forward-moving events, and new log output from containers
 * still starting. Two samples with the same signature mean nothing moved.
 */
export function progressSignature(sample: ProgressSample): string {
  const pods = sample.pods.map(podState).sort();
  const events = podEvents(sample, PROGRESS_EVENT_REASONS)
    .map((e) => `${e.metadata.uid}:${e.count ?? e.series?.count ?? 1}`)
    .sort();
  const logs = [...sample.logTails].map(([k, v]) => `${k}:${v}`).sort();
  return JSON.stringify([pods, events, logs]);
}

/**
 * Whether any container's latest pull event is `Pulling`: an image is downloading now.
 * Tracked per container (`fieldPath`), because the kubelet starts one container and
 * begins pulling the next within the same second.
 */
export function pullInFlight(sample: ProgressSample): boolean {
  const latest = new Map<string, k8s.CoreV1Event>();
  for (const event of podEvents(sample, PULL_EVENT_REASONS)) {
    const container = `${event.involvedObject.uid}/${event.involvedObject.fieldPath ?? ""}`;
    const seen = latest.get(container);
    // On a timestamp tie, the outcome wins over "Pulling": assume the pull finished.
    if (
      !seen ||
      eventTime(event) > eventTime(seen) ||
      (eventTime(event) === eventTime(seen) && event.reason !== "Pulling")
    ) {
      latest.set(container, event);
    }
  }
  return [...latest.values()].some((e) => e.reason === "Pulling");
}

/**
 * Whether the pods are waiting on the kubelet rather than stuck: an image is
 * downloading, or a throttled pull is backing off before the kubelet retries it. Both
 * look idle for minutes; neither is a reason to fail.
 */
export function waitingOnKubelet(sample: ProgressSample): boolean {
  return (
    pullInFlight(sample) ||
    sample.pods.some((pod) =>
      allContainerStatuses(pod).some((cs) =>
        isTransientImagePullFailure(cs.state?.waiting),
      ),
    )
  );
}

/**
 * Accumulates the time pods show no progress. Progress resets it; waiting on the
 * kubelet pauses it; anything else, including samples that could not be taken, adds
 * to it.
 */
export class StallTracker {
  private signature: string | undefined;
  private lastSampleAt: number | undefined;
  private stalledMs = 0;

  constructor(private readonly stallMs: number) {
    if (!(stallMs > 0)) {
      throw new RangeError(`stall window must be positive, got ${stallMs}ms`);
    }
  }

  /** Records a sample; returns true once the pods have stalled. */
  observe(sample: ProgressSample, now: number): boolean {
    const signature = progressSignature(sample);
    if (signature !== this.signature) {
      this.stalledMs = 0;
    } else if (!waitingOnKubelet(sample)) {
      this.addIdle(now);
    }
    this.signature = signature;
    this.lastSampleAt = now;
    return this.hasStalled();
  }

  /** Records a poll that could not sample the pods; it counts toward a stall. */
  sampleFailed(now: number): boolean {
    this.addIdle(now);
    this.lastSampleAt = now;
    return this.hasStalled();
  }

  private addIdle(now: number): void {
    if (this.lastSampleAt !== undefined)
      this.stalledMs += now - this.lastSampleAt;
  }

  private hasStalled(): boolean {
    return this.stalledMs >= this.stallMs;
  }
}

/** Why a pod that has no container statuses yet is not running. */
function unscheduledReason(pod: k8s.V1Pod): string | undefined {
  const condition = pod.status?.conditions?.find(
    (c) => c.type === "PodScheduled" && c.status !== "True",
  );
  return condition && (condition.message ?? condition.reason);
}

/** One line per container that is not ready, for the stall error. */
export function describeNotReady(pods: k8s.V1Pod[]): string {
  if (pods.length === 0) return "no pods match the selector";
  const lines = pods.flatMap((pod) => {
    const unscheduled = unscheduledReason(pod);
    if (unscheduled) {
      return [`${pod.metadata?.name} not scheduled: ${unscheduled}`];
    }
    return allContainerStatuses(pod)
      .filter((cs) => !cs.ready && !cs.state?.terminated)
      .map((cs) => {
        const waiting = cs.state?.waiting;
        const state = waiting
          ? `waiting ${waiting.reason}${waiting.message ? `: ${waiting.message}` : ""}`
          : "running, not ready";
        return `${pod.metadata?.name}/${cs.name} ${state}`;
      });
  });
  return lines.length ? lines.join("; ") : `${pods.length} pod(s) not ready`;
}
