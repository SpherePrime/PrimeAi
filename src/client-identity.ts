import type { PluginContext } from "astra-plugin-sdk";
import { getInstanceId } from "./instance-id.js";

export async function resolveClientId(
  ctx: Pick<PluginContext, "getUserIdentity"> | undefined,
  pluginDirectory: string,
): Promise<string> {
  if (ctx) {
    try {
      const identity = await ctx.getUserIdentity();
      const id = identity.accountId.trim() || identity.installId.trim();
      if (id) return id;
    } catch {
      return getInstanceId(pluginDirectory);
    }
  }
  return getInstanceId(pluginDirectory);
}
