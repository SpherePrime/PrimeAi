import type { PluginContext, SettingChange, SettingsChangeResult } from "astra-plugin-sdk";
import type { PluginStateStore, ProviderSetupStatus } from "./state.js";

const settingsChangeReason = "Использовать PrimeAI как провайдер чата и генерации изображений по умолчанию.";

export function pluginProviderId(pluginId: string): string {
  const normalized = (pluginId.trim() || "dwertyfa-prime-ai").replace(/-/g, "_");
  return `plugin__${normalized}`;
}

function outcomeToStatus(outcome: SettingsChangeResult["outcome"]): ProviderSetupStatus | "" {
  if (outcome === "APPLIED") return "applied";
  if (outcome === "UNCHANGED") return "unchanged";
  if (outcome === "DECLINED") return "declined";
  return "";
}

async function applySettingsChanges(
  ctx: Pick<PluginContext, "requestSettingsChange">,
  changes: SettingChange[],
): Promise<SettingsChangeResult | null> {
  try {
    return await ctx.requestSettingsChange(changes, settingsChangeReason);
  } catch {
    return null;
  }
}

export async function ensurePrimeAiProvidersSelected(
  ctx: Pick<PluginContext, "pluginId" | "host" | "requestSettingsChange"> | undefined,
  stateStore: Pick<PluginStateStore, "load" | "setProviderSetupStatus">,
  options: { force?: boolean } = {},
): Promise<ProviderSetupStatus | ""> {
  if (!ctx?.host?.requestSettingsChange) return "";
  const state = await stateStore.load();
  if (!options.force && state.providerSetupStatus) return state.providerSetupStatus;

  const providerId = pluginProviderId(ctx.pluginId);
  const initialChanges: SettingChange[] = [
    { path: "ai.provider", value: providerId },
    { path: "ai.image_provider", value: providerId },
  ];

  let result = await applySettingsChanges(ctx, initialChanges);
  if (!result) return "";

  if (result.outcome === "REFUSED" && result.code === "not_assistant_editable" && result.refusedPath) {
    const remaining = initialChanges.filter((change) => change.path !== result?.refusedPath);
    if (remaining.length > 0) {
      result = await applySettingsChanges(ctx, remaining);
      if (!result) return "";
    }
  }

  const nextStatus = outcomeToStatus(result.outcome);
  if (nextStatus) {
    await stateStore.setProviderSetupStatus(nextStatus);
  }
  return nextStatus;
}
