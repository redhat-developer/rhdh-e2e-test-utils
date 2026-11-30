import { describe, it } from "node:test";
import assert from "node:assert";
import type * as k8s from "@kubernetes/client-node";
import {
  StallTracker,
  describeNotReady,
  progressSignature,
  pullInFlight,
  type ProgressSample,
} from "./pod-progress.js";

const POD = "redhat-developer-hub-abc";

function pod(
  waiting?: { reason: string; message?: string },
  options: { running?: boolean; ready?: boolean; restarts?: number } = {},
): k8s.V1Pod {
  return {
    metadata: { name: POD },
    status: {
      phase: "Pending",
      conditions: [{ type: "Ready", status: options.ready ? "True" : "False" }],
      containerStatuses: [
        {
          name: "backstage-backend",
          image: "rhdh",
          imageID: "",
          ready: options.ready ?? false,
          restartCount: options.restarts ?? 0,
          state: waiting
            ? { waiting }
            : options.running
              ? { running: {} }
              : undefined,
        },
      ],
    },
  };
}

function event(
  reason: string,
  at: number,
  extra: { uid?: string; count?: number; pod?: string } = {},
): k8s.CoreV1Event {
  return {
    metadata: { uid: extra.uid ?? `${reason}-${at}` },
    involvedObject: { kind: "Pod", name: extra.pod ?? POD },
    reason,
    count: extra.count,
    lastTimestamp: new Date(at),
  };
}

function sample(
  pods: k8s.V1Pod[],
  events: k8s.CoreV1Event[] = [],
  logTails: [string, string][] = [],
): ProgressSample {
  return { pods, events, logTails: new Map(logTails) };
}

describe("progressSignature", () => {
  it("changes when a container moves to another state", () => {
    assert.notStrictEqual(
      progressSignature(sample([pod({ reason: "ContainerCreating" })])),
      progressSignature(sample([pod(undefined, { running: true })])),
    );
  });

  it("does not change while the kubelet alternates between pull errors", () => {
    assert.strictEqual(
      progressSignature(sample([pod({ reason: "ErrImagePull" })])),
      progressSignature(sample([pod({ reason: "ImagePullBackOff" })])),
    );
  });

  it("changes on new log output from a starting container", () => {
    const running = pod(undefined, { running: true });
    assert.notStrictEqual(
      progressSignature(sample([running], [], [[`${POD}/backend`, "a"]])),
      progressSignature(sample([running], [], [[`${POD}/backend`, "b"]])),
    );
  });

  it("changes on a forward-moving event but not on a repeated back-off", () => {
    const p = [pod({ reason: "ContainerCreating" })];
    const base = progressSignature(sample(p));
    assert.notStrictEqual(
      progressSignature(sample(p, [event("Pulled", 1)])),
      base,
    );
    assert.strictEqual(
      progressSignature(sample(p, [event("BackOff", 1, { count: 7 })])),
      base,
    );
  });

  it("ignores events about other pods", () => {
    const p = [pod({ reason: "ContainerCreating" })];
    assert.strictEqual(
      progressSignature(sample(p, [event("Started", 1, { pod: "other" })])),
      progressSignature(sample(p)),
    );
  });
});

describe("pullInFlight", () => {
  it("is true while the latest pull event is Pulling", () => {
    const p = [pod({ reason: "ContainerCreating" })];
    assert.strictEqual(
      pullInFlight(sample(p, [event("Failed", 1), event("Pulling", 2)])),
      true,
    );
  });

  it("is false once the pull has an outcome", () => {
    const p = [pod({ reason: "ImagePullBackOff" })];
    assert.strictEqual(
      pullInFlight(sample(p, [event("Pulling", 1), event("BackOff", 2)])),
      false,
    );
  });

  it("treats a same-second outcome as finished", () => {
    const p = [pod({ reason: "ErrImagePull" })];
    assert.strictEqual(
      pullInFlight(sample(p, [event("Pulling", 1), event("Failed", 1)])),
      false,
    );
  });
});

describe("StallTracker", () => {
  const stuck = sample([pod({ reason: "ImagePullBackOff" })]);

  it("fails once nothing has moved for the stall window", () => {
    const tracker = new StallTracker(300_000);
    assert.strictEqual(tracker.observe(stuck, 0), false);
    assert.strictEqual(tracker.observe(stuck, 299_000), false);
    assert.strictEqual(tracker.observe(stuck, 300_000), true);
  });

  it("starts over on progress", () => {
    const tracker = new StallTracker(300_000);
    tracker.observe(stuck, 0);
    tracker.observe(stuck, 250_000);
    tracker.observe(sample([pod(undefined, { running: true })]), 260_000);
    assert.strictEqual(
      tracker.observe(sample([pod(undefined, { running: true })]), 500_000),
      false,
    );
  });

  it("does not count time spent downloading an image", () => {
    const pulling = sample(
      [pod({ reason: "ContainerCreating" })],
      [event("Pulling", 1)],
    );
    const tracker = new StallTracker(300_000);
    tracker.observe(pulling, 0);
    assert.strictEqual(tracker.observe(pulling, 900_000), false);
  });

  it("adds up back-off gaps between pull attempts that keep failing", () => {
    const tracker = new StallTracker(300_000);
    const backOff = (at: number) =>
      sample(
        [pod({ reason: "ImagePullBackOff" })],
        [event("Pulling", at - 1, { uid: "pull" }), event("BackOff", at)],
      );
    tracker.observe(backOff(1), 0);
    assert.strictEqual(tracker.observe(backOff(2), 160_000), false);
    assert.strictEqual(tracker.observe(backOff(3), 320_000), true);
  });
});

describe("describeNotReady", () => {
  it("names the stuck container and its reason", () => {
    assert.strictEqual(
      describeNotReady([
        pod({ reason: "ImagePullBackOff", message: "pull QPS exceeded" }),
      ]),
      `${POD}/backstage-backend waiting ImagePullBackOff: pull QPS exceeded`,
    );
  });

  it("explains a pod that was never scheduled", () => {
    const pending: k8s.V1Pod = {
      metadata: { name: POD },
      status: {
        phase: "Pending",
        conditions: [
          {
            type: "PodScheduled",
            status: "False",
            message: "0/5 nodes are available",
          },
        ],
      },
    };
    assert.strictEqual(
      describeNotReady([pending]),
      `${POD} not scheduled: 0/5 nodes are available`,
    );
  });
});
