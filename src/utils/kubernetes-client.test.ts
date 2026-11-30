import { describe, it } from "node:test";
import assert from "node:assert";
import type * as k8s from "@kubernetes/client-node";
import {
  KubernetesClientHelper,
  isTransientImagePullFailure,
  isUnrecoverableWaitingState,
} from "./kubernetes-client.js";

const IMAGE = "quay.io/rhdh/rhdh-hub-rhel10@sha256:abc";

const THROTTLED_PULLS = [
  {
    name: "kubelet pull QPS limit",
    waiting: { reason: "ErrImagePull", message: "pull QPS exceeded" },
  },
  {
    name: "back-off carrying the QPS error (Kubernetes 1.32+)",
    waiting: {
      reason: "ImagePullBackOff",
      message: `Back-off pulling image "${IMAGE}": ErrImagePull: pull QPS exceeded`,
    },
  },
  {
    name: "CRI-O registry rate limit",
    waiting: {
      reason: "ErrImagePull",
      message: `initializing source docker://${IMAGE}: reading manifest sha256:abc in quay.io/rhdh/rhdh-hub-rhel10: too many requests to registry`,
    },
  },
  {
    name: "containerd registry rate limit",
    waiting: {
      reason: "ErrImagePull",
      message: `failed to pull and unpack image "${IMAGE}": unexpected status from HEAD request: 429 Too Many Requests`,
    },
  },
  {
    name: "registry toomanyrequests error code",
    waiting: {
      reason: "ErrImagePull",
      message: "toomanyrequests: Rate exceeded",
    },
  },
];

const BROKEN_PULLS = [
  {
    name: "missing image",
    waiting: {
      reason: "ImagePullBackOff",
      message: `Back-off pulling image "${IMAGE}": ErrImagePull: reading manifest: manifest unknown`,
    },
  },
  {
    name: "authentication error",
    waiting: {
      reason: "ErrImagePull",
      message:
        "unauthorized: access to the requested resource is not authorized",
    },
  },
  {
    name: "back-off without the pull error (before Kubernetes 1.32)",
    waiting: {
      reason: "ImagePullBackOff",
      message: `Back-off pulling image "${IMAGE}"`,
    },
  },
  {
    name: "no message",
    waiting: { reason: "ImagePullBackOff" },
  },
];

describe("isTransientImagePullFailure", () => {
  for (const { name, waiting } of THROTTLED_PULLS) {
    it(`is transient: ${name}`, () => {
      assert.strictEqual(isTransientImagePullFailure(waiting), true);
    });
  }

  for (const { name, waiting } of BROKEN_PULLS) {
    it(`is not transient: ${name}`, () => {
      assert.strictEqual(isTransientImagePullFailure(waiting), false);
    });
  }

  it("ignores non-pull reasons even when the message matches", () => {
    assert.strictEqual(
      isTransientImagePullFailure({
        reason: "CrashLoopBackOff",
        message: "pull QPS exceeded",
      }),
      false,
    );
  });

  it("is not transient without a waiting state", () => {
    assert.strictEqual(isTransientImagePullFailure(undefined), false);
  });
});

describe("isUnrecoverableWaitingState", () => {
  for (const { name, waiting } of THROTTLED_PULLS) {
    it(`keeps waiting on a throttled pull: ${name}`, () => {
      assert.strictEqual(isUnrecoverableWaitingState(waiting), false);
    });
  }

  for (const { name, waiting } of BROKEN_PULLS) {
    it(`fails fast on a broken pull: ${name}`, () => {
      assert.strictEqual(isUnrecoverableWaitingState(waiting), true);
    });
  }

  it("fails fast on a crash loop", () => {
    assert.strictEqual(
      isUnrecoverableWaitingState({ reason: "CrashLoopBackOff" }),
      true,
    );
  });

  it("keeps waiting while a container is still being created", () => {
    assert.strictEqual(
      isUnrecoverableWaitingState({ reason: "ContainerCreating" }),
      false,
    );
  });

  it("keeps waiting without a waiting state", () => {
    assert.strictEqual(isUnrecoverableWaitingState(undefined), false);
  });
});

describe("waitForPodsReady", () => {
  type Pod = k8s.V1Pod;

  const metadata = { name: "rhdh-abc", uid: "uid-rhdh" };
  const notReady = [{ type: "Ready", status: "False" }];
  const container = { name: "backstage-backend", image: IMAGE, imageID: "" };

  const stuckPod: Pod = {
    metadata,
    status: {
      phase: "Pending",
      conditions: notReady,
      containerStatuses: [
        {
          ...container,
          ready: false,
          restartCount: 0,
          state: {
            waiting: {
              reason: "CreateContainerConfigError",
              message: "secret not found",
            },
          },
        },
      ],
    },
  };
  const bootingPod: Pod = {
    metadata,
    status: {
      phase: "Running",
      conditions: notReady,
      containerStatuses: [
        { ...container, ready: false, restartCount: 0, state: { running: {} } },
      ],
    },
  };
  const readyPod: Pod = {
    metadata,
    status: {
      phase: "Running",
      conditions: [{ type: "Ready", status: "True" }],
    },
  };

  type FakeApi = {
    pods: () => Pod[];
    log?: () => string;
    /** Called per event read; throw to fail that read. */
    events?: (call: number) => k8s.CoreV1Event[];
  };

  /** A helper whose private API client is a fake, so no cluster is needed. */
  function helperWith(api: FakeApi) {
    const calls = { pods: 0, events: 0 };
    const helper = Object.create(
      KubernetesClientHelper.prototype,
    ) as KubernetesClientHelper;
    Reflect.set(helper, "_k8sApi", {
      listNamespacedPod: async () => {
        calls.pods++;
        return { items: api.pods() };
      },
      listNamespacedEvent: async () => ({
        items: api.events?.(++calls.events) ?? [],
      }),
      readNamespacedPodLog: async () => api.log?.() ?? "",
    });
    return { helper, calls };
  }

  const fast = { stallSeconds: 0.05, pollIntervalMs: 10 };

  it("fails on a stall, naming the stuck container and its reason", async () => {
    const { helper } = helperWith({ pods: () => [bootingPod] });
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", fast),
      /No progress for pods \(app=rhdh\) in 0\.05s: rhdh-abc\/backstage-backend running, not ready/,
    );
  });

  it("fails on a stall when no pod matches the selector", async () => {
    const { helper } = helperWith({ pods: () => [] });
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", fast),
      /no pods match the selector/,
    );
  });

  it("returns once the pods become ready", async () => {
    let polls = 0;
    const { helper, calls } = helperWith({
      pods: () => (++polls < 3 ? [bootingPod] : [readyPod]),
    });
    await helper.waitForPodsReady("ns", "app=rhdh", {
      stallSeconds: 5,
      pollIntervalMs: 10,
    });
    assert.strictEqual(calls.pods, 3);
  });

  it("keeps waiting while a starting container writes new log output", async () => {
    let polls = 0;
    const { helper } = helperWith({
      pods: () => (++polls < 30 ? [bootingPod] : [readyPod]),
      log: () => `line ${polls}`,
    });
    // Without the log progress, 30 polls of 10ms outlast the 50ms stall window.
    await helper.waitForPodsReady("ns", "app=rhdh", fast);
  });

  it("still counts log progress when events cannot be listed", async () => {
    let polls = 0;
    const { helper, calls } = helperWith({
      pods: () => (++polls < 30 ? [bootingPod] : [readyPod]),
      log: () => `line ${polls}`,
      events: () => {
        throw new Error("forbidden");
      },
    });
    await helper.waitForPodsReady("ns", "app=rhdh", fast);
    assert.ok(calls.events > 0);
  });

  it("does not take an event read that fails now and then for progress", async () => {
    const started: k8s.CoreV1Event = {
      metadata: { uid: "started" },
      involvedObject: { kind: "Pod", uid: metadata.uid },
      reason: "Started",
    };
    const { helper } = helperWith({
      pods: () => [bootingPod],
      events: (call) => {
        if (call % 2 === 0) throw new Error("timeout");
        return [started];
      },
    });
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", { ...fast, maxSeconds: 2 }),
      /No progress for pods/,
    );
  });

  it("fails fast on an unrecoverable state", async () => {
    const { helper } = helperWith({ pods: () => [stuckPod] });
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", { pollIntervalMs: 10 }),
      /Pod rhdh-abc failed: CreateContainerConfigError/,
    );
  });

  it("does not take a log read that fails now and then for progress", async () => {
    let reads = 0;
    const { helper } = helperWith({
      pods: () => [bootingPod],
      log: () => {
        if (++reads % 2 === 0) throw new Error("container not found");
        return "waiting for database";
      },
    });
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", { ...fast, maxSeconds: 2 }),
      /No progress for pods/,
    );
  });

  it("fails on a stall when the Kubernetes API keeps failing", async () => {
    const { helper } = helperWith({
      pods: () => {
        throw new Error("Unauthorized");
      },
    });
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", fast),
      /the Kubernetes API kept failing \(Error: Unauthorized\)/,
    );
  });

  it("keeps the fixed deadline and skips progress tracking for the legacy wait", async () => {
    const { helper, calls } = helperWith({ pods: () => [bootingPod] });
    await assert.rejects(
      helper.waitForPodsWithFailureDetection("ns", "app=rhdh", 0.05, 10),
      /Timeout waiting for pods \(app=rhdh\) after 0\.05s/,
    );
    assert.strictEqual(calls.events, 0);
  });
});
