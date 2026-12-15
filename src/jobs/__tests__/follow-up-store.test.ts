import { describe, expect, it, vi } from "vitest";

import {
  createFollowUpTargetReader,
  mapCommitmentRow,
  mapJobRow,
} from "@/jobs/follow-up-store";

describe("mapJobRow", () => {
  it("maps every durable job status", () => {
    expect(mapJobRow({ status: "done" })).toEqual({ status: "done" });
    expect(mapJobRow({ status: "failed", last_error: "worker 503" })).toEqual({
      status: "failed",
      reason: "worker 503",
    });
    expect(mapJobRow({ status: "failed" })).toEqual({ status: "failed" });
    expect(mapJobRow({ status: "cancelled" })).toEqual({ status: "cancelled" });
    expect(mapJobRow({ status: "running" })).toEqual({
      status: "pending",
      progress: "some",
    });
    expect(mapJobRow({ status: "pending" })).toEqual({
      status: "pending",
      progress: "none",
    });
  });

  it("admits when the row does not exist", () => {
    expect(mapJobRow(null)).toEqual({ status: "untrackable" });
  });
});

describe("mapCommitmentRow", () => {
  it("maps the commitment statuses", () => {
    expect(mapCommitmentRow({ status: "completed" })).toEqual({ status: "done" });
    expect(mapCommitmentRow({ status: "cancelled" })).toEqual({ status: "cancelled" });
    expect(mapCommitmentRow({ status: "open" })).toEqual({
      status: "pending",
      progress: "none",
    });
    expect(mapCommitmentRow(null)).toEqual({ status: "untrackable" });
  });
});

describe("createFollowUpTargetReader", () => {
  it("routes each target kind to its source", async () => {
    const getJob = vi.fn(async () => ({ status: "running" }));
    const getCommitment = vi.fn(async () => ({ status: "completed" }));
    const read = createFollowUpTargetReader({ getJob, getCommitment });

    await expect(read({ kind: "job", id: "j-1" })).resolves.toEqual({
      status: "pending",
      progress: "some",
    });
    await expect(read({ kind: "commitment", id: "c-1" })).resolves.toEqual({
      status: "done",
    });
    expect(getJob).toHaveBeenCalledWith("j-1");
    expect(getCommitment).toHaveBeenCalledWith("c-1");
  });

  it("is honest for a kind without a completion record", async () => {
    const read = createFollowUpTargetReader({
      getJob: async () => null,
      getCommitment: async () => null,
    });

    await expect(read({ kind: "action", id: "a-1" })).resolves.toEqual({
      status: "untrackable",
    });
  });
});
