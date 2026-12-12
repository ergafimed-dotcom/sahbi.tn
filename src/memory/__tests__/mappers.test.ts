import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/contracts";

import {
  mapApprovalRow,
  mapCommitmentRow,
  mapMessageRow,
  mapPersonRow,
  mapPreferenceRow,
  mapUserRow,
} from "../mappers";

describe("memory mappers", () => {
  it("maps a users row", () => {
    expect(
      mapUserRow({
        id: "u1",
        phone: "+21650123456",
        plan: "pro",
        created_at: "2026-06-01T10:00:00+00:00",
      }),
    ).toEqual({
      id: "u1",
      phone: "+21650123456",
      plan: "pro",
      createdAt: "2026-06-01T10:00:00+00:00",
    });
  });

  it("maps a messages row and tolerates a legacy null trace_id", () => {
    const turn = mapMessageRow({
      id: "m1",
      user_id: "u1",
      role: "assistant",
      content: "مرحبا",
      trace_id: null,
      created_at: "2026-06-01T10:00:00+00:00",
    });
    expect(turn).toEqual({
      id: "m1",
      user_id: "u1",
      role: "assistant",
      content: "مرحبا",
      trace_id: "",
      created_at: "2026-06-01T10:00:00+00:00",
    });
  });

  it("maps a people row, omitting a null role", () => {
    const person = mapPersonRow({
      id: "p1",
      user_id: "u1",
      display_name: "Sami",
      role: null,
      preferences: ["WhatsApp seulement"],
      notes: [],
      last_interaction_at: null,
      open_items: ["facture"],
      created_at: "2026-06-01T10:00:00+00:00",
      updated_at: "2026-06-01T10:05:00+00:00",
    });
    expect(person.display_name).toBe("Sami");
    expect(person.role).toBeUndefined();
    expect(person.preferences).toEqual(["WhatsApp seulement"]);
    expect(person.open_items).toEqual(["facture"]);
    expect(person.last_interaction_at).toBeNull();
  });

  it("maps a commitments row", () => {
    const commitment = mapCommitmentRow({
      id: "c1",
      user_id: "u1",
      title: "Rappeler le client",
      person_ref: "p1",
      direction: "i_owe",
      due_at: "2026-06-02T09:00:00+00:00",
      status: "waiting",
      source_context: "message excerpt",
      snoozed_until: null,
      created_at: "2026-06-01T10:00:00+00:00",
      updated_at: "2026-06-01T10:00:00+00:00",
    });
    expect(commitment.person_ref).toBe("p1");
    expect(commitment.status).toBe("waiting");
    expect(commitment.snoozed_until).toBeNull();
  });

  it("maps preferences and approvals", () => {
    expect(
      mapPreferenceRow({
        user_id: "u1",
        key: "quiet_hours",
        value: "22:00-07:00",
        updated_at: "2026-06-01T10:00:00+00:00",
      }),
    ).toEqual({
      user_id: "u1",
      key: "quiet_hours",
      value: "22:00-07:00",
      updated_at: "2026-06-01T10:00:00+00:00",
    });

    const approval = mapApprovalRow({
      approval_id: "a1",
      user_id: "u1",
      action_type: "send_message",
      preview_summary: "Envoyer un message à Sami",
      expires_at: "2026-06-01T10:15:00+00:00",
      status: "pending",
      action_payload: { to: "Sami" },
      created_at: "2026-06-01T10:00:00+00:00",
      resolved_at: null,
    });
    expect(approval.action_payload).toEqual({ to: "Sami" });
    expect(approval.resolved_at).toBeNull();
  });

  it("rejects rows that violate the contract enums", () => {
    expect(() =>
      mapCommitmentRow({
        id: "c1",
        user_id: "u1",
        title: "x",
        direction: "somewhere",
        due_at: null,
        status: "open",
        source_context: "",
        created_at: "2026-06-01T10:00:00+00:00",
        updated_at: "2026-06-01T10:00:00+00:00",
      }),
    ).toThrowError(AppError);
  });
});
