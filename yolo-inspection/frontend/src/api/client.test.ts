import { describe, expect, it } from "vitest";
import { resolveApiBase } from "./client";

describe("resolveApiBase", () => {
  it("uses the browser host so LAN clients call the computer backend", () => {
    expect(resolveApiBase(undefined, "192.168.1.114")).toBe("http://192.168.1.114:8000");
  });

  it("keeps an explicit configured API base", () => {
    expect(resolveApiBase("https://training.example/api/", "192.168.1.114")).toBe("https://training.example/api");
  });
});
