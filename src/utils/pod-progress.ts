import type * as k8s from "@kubernetes/client-node";

/**
 * Progress detection for pod readiness waits: a wait that fails when the pods stop
 * moving, rather than after a fixed total time. No I/O here; the caller samples the
 * cluster and feeds each sample to a {@link StallTracker}.
 */

/** How long pods may show no progress before the wait fails. */
export const DEFAULT_STALL_SECONDS = 300;

/** Events that mean a pod moved forward. Repeated BackOff or Unhealthy events do not. */
const PROGRESS_EVENT_REASONS = new Set([
  "Scheduled",
  "Pulled",
  "Created",
  "Started",
]);

/** Events that tell whether an image pull is running right now. */
const PULL_EVENT_REASONS = new Set(["Pulling", "Pulled", "Failed", "BackOff"]);

/** The kubelet alternates between these while retrying one pull; neither is progress. */
const IMAGE_PULL_REASONS = new Set(["ErrImagePull", "ImagePullBackOff"]);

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
  if (terminated)
    return `terminated:${terminated.reason}:${terminated.exitCode}`;
  return running ? "running" : "unknown";
}

function podState(pod: k8s.V1Pod): string {
  const ready = pod.status?.conditions?.find((c) => c.type === "Ready")?.status;
  const containers = [
    ...(pod.status?.initContainerStatuses ?? []),
    ...(pod.status?.containerStatuses ?? []),
  ].map(
    (cs) => `${cs.name}=${containerState(cs)}:${cs.ready}:${cs.restartCount}`,
  );
  return `${pod.metadata?.name}|${pod.status?.phase}|${ready}|${containers.join(",")}`;
}

function eventTime(event: k8s.CoreV1Event): number {
  const time =
    event.lastTimestamp ??
    event.series?.lastObservedTime ??
    event.eventTime ??
    event.firstTimestamp;
  return time ? new Date(time).getTime() : 0;
}

function podEvents(
  sample: ProgressSample,
  reasons: Set<string>,
): k8s.CoreV1Event[] {
  const names = new Set(sample.pods.map((p) => p.metadata?.name));
  return sample.events.filter(
    (e) =>
      e.involvedObject.kind === "Pod" &&
      names.has(e.involvedObject.name) &&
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
 * Whether any pod has an image pull running: its latest pull event is `Pulling`. A
 * large image downloads for minutes with no other sign of life, so that time does not
 * count as a stall.
 */
export function pullInFlight(sample: ProgressSample): boolean {
  const latest = new Map<string, k8s.CoreV1Event>();
  for (const event of podEvents(sample, PULL_EVENT_REASONS)) {
    const pod = event.involvedObject.name ?? "";
    const seen = latest.get(pod);
    // On a timestamp tie, the outcome wins over "Pulling": assume the pull finished.
    if (
      !seen ||
      eventTime(event) > eventTime(seen) ||
      (eventTime(event) === eventTime(seen) && event.reason !== "Pulling")
    ) {
      latest.set(pod, event);
    }
  }
  return [...latest.values()].some((e) => e.reason === "Pulling");
}

/**
 * Accumulates the time pods show no progress. Progress resets it; a pull in flight
 * pauses it, so a throttled pull that keeps failing between attempts still adds up
 * to a stall, while one that is downloading does not.
 */
export class StallTracker {
  private signature: string | undefined;
  private lastSampleAt = 0;
  private stalledMs = 0;

  constructor(private readonly stallMs: number) {}

  /** Records a sample; returns true once the pods have stalled. */
  observe(sample: ProgressSample, now: number): boolean {
    const signature = progressSignature(sample);
    if (signature !== this.signature) {
      this.stalledMs = 0;
    } else if (!pullInFlight(sample)) {
      this.stalledMs += now - this.lastSampleAt;
    }
    this.signature = signature;
    this.lastSampleAt = now;
    return this.stalledMs >= this.stallMs;
  }
}

/** One line per container that is not ready, for the stall error. */
export function describeNotReady(pods: k8s.V1Pod[]): string {
  const lines = pods.flatMap((pod) =>
    [
      ...(pod.status?.initContainerStatuses ?? []),
      ...(pod.status?.containerStatuses ?? []),
    ]
      .filter((cs) => !cs.ready && !cs.state?.terminated)
      .map((cs) => {
        const waiting = cs.state?.waiting;
        const state = waiting
          ? `waiting ${waiting.reason}${waiting.message ? `: ${waiting.message}` : ""}`
          : "running, not ready";
        return `${pod.metadata?.name}/${cs.name} ${state}`;
      }),
  );
  if (lines.length) return lines.join("; ");
  const unscheduled = pods
    .map((pod) => ({
      name: pod.metadata?.name,
      cond: pod.status?.conditions?.find(
        (c) => c.type === "PodScheduled" && c.status !== "True",
      ),
    }))
    .filter((p) => p.cond)
    .map(
      (p) => `${p.name} not scheduled: ${p.cond?.message ?? p.cond?.reason}`,
    );
  return unscheduled.length
    ? unscheduled.join("; ")
    : `${pods.length} pod(s) not ready`;
}
