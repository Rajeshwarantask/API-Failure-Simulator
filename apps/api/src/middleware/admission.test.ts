import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { expect, it, vi } from "vitest";
import { admission } from "./admission.js";

it("limits active work, isolates users, and replenishes the window", () => {
  let now = 0;
  const gate = admission(1, 1, () => now);
  const enter = (userId: string) => {
    const response = Object.assign(new EventEmitter(), {
      set: vi.fn().mockReturnThis(),
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    });
    const next = vi.fn();
    gate(
      { userId } as unknown as Request,
      response as unknown as Response,
      next,
    );
    return { response, next };
  };
  const first = enter("a");
  expect(first.next).toHaveBeenCalledOnce();
  expect(enter("b").response.status).toHaveBeenCalledWith(503);
  first.response.emit("close");
  expect(enter("a").response.status).toHaveBeenCalledWith(429);
  const other = enter("b");
  expect(other.next).toHaveBeenCalledOnce();
  other.response.emit("close");
  now = 60000;
  expect(enter("a").next).toHaveBeenCalledOnce();
});
