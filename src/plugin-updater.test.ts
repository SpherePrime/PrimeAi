import { expect, it, vi } from "vitest";
import { PluginUpdateChecker, formatUpdateRequiredMessage } from "./plugin-updater.js";

const serverUrl = "https://server.example/prime";

it("uses the required version even if the installed version is newer", async () => {
  const fetchRequest = vi.fn(async () => Response.json({ requiredPluginVersion: "0.2.31" }));
  const checker = new PluginUpdateChecker(".", serverUrl, { currentVersion: "0.2.32", fetchRequest });
  const message = await checker.getRequiredUpdateMessage();
  expect(message).toBe(formatUpdateRequiredMessage("0.2.32", "0.2.31"));
  expect(fetchRequest).toHaveBeenCalledWith(`${serverUrl}/api/plugin/version`, expect.objectContaining({ cache: "no-store" }));
  expect(fetchRequest).toHaveBeenCalledTimes(1);
});

it("rechecks while blocked, retains the last valid setting on failure and accepts an empty requirement", async () => {
  let now = 0;
  const fetchRequest = vi.fn()
    .mockResolvedValueOnce(Response.json({ requiredPluginVersion: "0.2.33" }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ requiredPluginVersion: "invalid" }))
    .mockResolvedValueOnce(Response.json({ requiredPluginVersion: "0.2.32" }))
    .mockResolvedValueOnce(Response.json({ requiredPluginVersion: "0.2.33" }))
    .mockResolvedValueOnce(Response.json({ requiredPluginVersion: "" }));
  const checker = new PluginUpdateChecker(".", serverUrl, {
    currentVersion: "v0.2.32", fetchRequest, now: () => now, checkIntervalMs: 1000,
  });
  const blocked = formatUpdateRequiredMessage("0.2.32", "0.2.33");
  expect(await checker.getRequiredUpdateMessage()).toBe(blocked);
  expect(await checker.getRequiredUpdateMessage()).toBe(blocked);
  expect(fetchRequest).toHaveBeenCalledTimes(1);
  now += 1000;
  expect(await checker.getRequiredUpdateMessage()).toBe(blocked);
  now += 1000;
  expect(await checker.getRequiredUpdateMessage()).toBe(blocked);
  now += 1000;
  expect(await checker.getRequiredUpdateMessage()).toBeNull();
  expect((await checker.check(true)).updateAvailable).toBe(true);
  expect(await checker.check(true)).toMatchObject({ latestVersion: "", updateAvailable: false, message: "" });
});
