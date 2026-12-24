import { describe, expect, it } from "vitest";

import {
  hasLeakedToolTrace,
  parseLeakedToolCall,
  stripLeakedToolTraces,
} from "@/lib/text/tool-trace";

describe("stripLeakedToolTraces", () => {
  it("removes a standalone tool declaration trace completely", () => {
    const leaked = "declaration:default_api:sahbi_app_list_tools(toolkit:canva)";
    expect(stripLeakedToolTraces(leaked)).toBe("");
    expect(hasLeakedToolTrace(leaked)).toBe(true);
  });

  it("removes an inline trace while keeping the real answer", () => {
    const mixed =
      "سأتحقق declaration:default_api:sahbi_app_list_tools(toolkit:canva) باش نعاونك";
    expect(stripLeakedToolTraces(mixed)).toBe("سأتحقق باش نعاونك");
    expect(hasLeakedToolTrace(mixed)).toBe(true);
  });

  it("removes a standalone call line and keeps surrounding text", () => {
    const mixed = "باهي، لحظة:\nsahbi_app_list_tools(toolkit:canva)\nهاني نكمل.";
    expect(stripLeakedToolTraces(mixed)).toBe("باهي، لحظة:\n\nهاني نكمل.");
  });

  it("removes tool_call tags and tool fences", () => {
    const tagged = '<tool_call>sahbi_app_list_tools(toolkit:canva)</tool_call>';
    expect(stripLeakedToolTraces(tagged)).toBe("");

    const fenced = "```tool_code\nsahbi_app_list_tools(toolkit:canva)\n```";
    expect(stripLeakedToolTraces(fenced)).toBe("");
  });

  it("leaves normal answers and user code snippets untouched", () => {
    const normal = "باهي، Canva ما هوش مربوط توة. اربط الحساب باش نجم نعمل التصميم.";
    expect(stripLeakedToolTraces(normal)).toBe(normal);
    expect(hasLeakedToolTrace(normal)).toBe(false);

    const code = "```js\nconst url = myFunction(toolkit);\n```";
    expect(stripLeakedToolTraces(code)).toBe(code);
    expect(hasLeakedToolTrace(code)).toBe(false);

    expect(hasLeakedToolTrace("شوف sahbi.tn")).toBe(false);
  });
});

describe("parseLeakedToolCall", () => {
  it("recovers name and key:value arguments", () => {
    expect(
      parseLeakedToolCall("declaration:default_api:sahbi_app_list_tools(toolkit:canva)"),
    ).toEqual({ name: "sahbi_app_list_tools", args: { toolkit: "canva" } });
  });

  it("recovers JSON arguments", () => {
    expect(
      parseLeakedToolCall('sahbi_app_execute({"toolSlug":"GMAIL_FETCH_EMAILS","arguments":{}})'),
    ).toEqual({
      name: "sahbi_app_execute",
      args: { toolSlug: "GMAIL_FETCH_EMAILS", arguments: {} },
    });
  });

  it("returns null for prose that is not a tool call", () => {
    expect(parseLeakedToolCall("ما عنديش أداة مباشرة")).toBeNull();
  });
});
