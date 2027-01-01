import { expect, it } from "vitest";
import { createTokenWorkLimit } from "./token-work.js";

it("bounds expensive authentication work and releases the slot on success or failure", async () => {
  const run = createTokenWorkLimit(1);
  let release!: () => void;
  const pending = run(() => new Promise<void>(resolve => { release = resolve; }));
  expect(await run(async () => "unexpected")).toBeUndefined();
  release();
  await pending;
  await expect(run(async () => { throw Error("fixture"); })).rejects.toThrow("fixture");
  expect(await run(async () => true)).toBe(true);
});
