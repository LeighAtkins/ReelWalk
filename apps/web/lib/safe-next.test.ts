import { expect, it } from "vitest";
import { safeNext } from "./safe-next";

it.each([undefined, null, "", "//example.org", "/\\example.org", "https://example.org", "/x/..//example.org", "/\t/example.org"])("rejects an unsafe target %s", (value) => {
  expect(safeNext(value)).toBe("/");
});

it("preserves the path, query and fragment of the first target", () => {
  expect(safeNext(["/pricing?plan=agent#year", "/account"])).toBe("/pricing?plan=agent#year");
});
