import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it, vi } from "vitest";

it("checks the accepted job after status drops without starting another generation", async () => {
  const source = ts.createSourceFile("panel.tsx", readFileSync(new URL("./ai-video-panel.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const functions: string[] = [];
  function collect(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && ["submitVideo", "generate"].includes(node.name?.text ?? "")) functions.push(node.getText(source));
    ts.forEachChild(node, collect);
  }
  collect(source);
  const acceptedJob = { current: null };
  const requestId = { current: "request" };
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "accepted" }) });
  const refresh = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue({});
  const environment = { acceptedJob, requestId, requestSignature: { current: "" }, crypto: { randomUUID: () => "request" }, fetch, refresh,
    card: undefined, connectionError: null, busy: false, beforeGenerate: undefined, setError: vi.fn(), setBusy: vi.fn(),
    videoPayload: () => ({ prompt: "Move through the room" }), setState: vi.fn(), setConnectionError: vi.fn() };
  const code = ts.transpileModule(functions.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const generate = new Function(...Object.keys(environment), `${code};return generate;`)(...Object.values(environment));
  await generate({ preventDefault() {} });
  expect(acceptedJob.current).toEqual({ id: "accepted", requestId: "request" });
  expect(requestId.current).toBe("request");
  await generate({ preventDefault() {} });
  expect(fetch).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenCalledTimes(2);
});
