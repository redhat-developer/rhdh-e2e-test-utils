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

  const stuckPod: Pod = {
    metadata: { name: "rhdh-abc" },
    status: {
      phase: "Pending",
      conditions: [{ type: "Ready", status: "False" }],
      containerStatuses: [
        {
          name: "backstage-backend",
          image: IMAGE,
          imageID: "",
          ready: false,
          restartCount: 0,
          state: {
            waiting: {
              reason: "ImagePullBackOff",
              message: `Back-off pulling image "${IMAGE}": ErrImagePull: pull QPS exceeded`,
            },
          },
        },
      ],
    },
  };
  const readyPod: Pod = {
    metadata: { name: "rhdh-abc" },
    status: {
      phase: "Running",
      conditions: [{ type: "Ready", status: "True" }],
    },
  };

  /** A helper whose API answers each listNamespacedPod with the next pod list. */
  function helperWith(podLists: Pod[][]) {
    const calls = { pods: 0, events: 0 };
    const helper = Object.create(
      KubernetesClientHelper.prototype,
    ) as KubernetesClientHelper;
    // The private API client, replaced with a fake: no cluster is needed.
    Reflect.set(helper, "_k8sApi", {
      listNamespacedPod: async () => ({
        items: podLists[Math.min(calls.pods++, podLists.length - 1)],
      }),
      listNamespacedEvent: async () => {
        calls.events++;
        return { items: [] };
      },
      readNamespacedPodLog: async () => "",
    });
    return { helper, calls };
  }

  it("fails on a stall, naming the stuck container and its reason", async () => {
    const { helper } = helperWith([[stuckPod]]);
    await assert.rejects(
      helper.waitForPodsReady("ns", "app=rhdh", {
        stallSeconds: 0.05,
        pollIntervalMs: 10,
      }),
      /No progress for pods \(app=rhdh\) in 0\.05s: rhdh-abc\/backstage-backend waiting ImagePullBackOff: .*pull QPS exceeded/,
    );
  });

  it("returns once the pods become ready", async () => {
    const { helper } = helperWith([[stuckPod], [stuckPod], [readyPod]]);
    await helper.waitForPodsReady("ns", "app=rhdh", { pollIntervalMs: 10 });
  });

  it("keeps the fixed deadline and skips progress tracking for the legacy wait", async () => {
    const { helper, calls } = helperWith([[stuckPod]]);
    await assert.rejects(
      helper.waitForPodsWithFailureDetection("ns", "app=rhdh", 0.05, 10),
      /Timeout waiting for pods \(app=rhdh\) after 0\.05s/,
    );
    assert.strictEqual(calls.events, 0);
  });
});
