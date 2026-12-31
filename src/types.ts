export type ModelKind = "text" | "image" | "video";

export interface WebSearchResult {
  query: string;
  provider: "duckduckgo";
  result: string;
}

export interface PublicModel {
  id: string;
  name: string;
  routeCount: number;
  kind?: ModelKind;
  supportsVision?: boolean;
  acceptsInputImages?: boolean;
  maxOutputTokens?: number;
  reasoningEfforts?: string[];
  generationLimit?: { hours: number; requests: number };
  locked?: boolean;
  planLabel?: string | null;
  allowedTariffIds?: string[];
  allowedTariffNames?: string[];
  tokenMultiplier?: number;
  imageGenerationTokens?: number;
}

export interface PluginLimitWindowSnapshot {
  usedTokens: number;
  limitTokens: number;
  usedRequests: number;
  limitRequests: number;
  percent: number;
  resetAt: string | null;
  resetInSeconds: number;
}

export interface PluginLimitsSnapshot {
  planName: string;
  cacheWeightPercent: number;
  fiveHour: PluginLimitWindowSnapshot;
  weekly: PluginLimitWindowSnapshot;
  monthly?: PluginLimitWindowSnapshot | null;
  tokenBalance?: number;
  billingSource?: "subscription" | "token_balance";
}

export interface TokenDiscountTier {
  minTokens: number;
  discountPercent: number;
}

export interface TokenPricingConfig {
  enabled?: boolean;
  pricePerMillionRub: number;
  minAmountRub: number;
  maxAmountRub: number;
  discountTiers: TokenDiscountTier[];
}

export interface PluginTokenBillingConfig {
  pricing: TokenPricingConfig;
  tokenBalance: number;
  balance: number;
}

export interface PluginBillingTerm {
  months: number;
  discountPercent: number;
  amount: number;
  originalAmount: number;
  monthlyAmount: number;
}

export interface PluginBillingPlan {
  id: string;
  name: string;
  priceMonthly: number;
  originalPriceMonthly?: number;
  discountPercent?: number;
  terms?: PluginBillingTerm[];
  recommended: boolean;
  requestsPer5h: number;
  tokensPer5h: number;
  requestsPerWeek: number;
  tokensPerWeek: number;
  monthlyEnabled: boolean;
  requestsPerMonth: number;
  tokensPerMonth: number;
  cacheTokenWeightPercent: number;
}

export interface PluginBillingOverview {
  plans: PluginBillingPlan[];
  basePlan?: {
    id: string;
    name: string;
    requestsPer5h: number;
    tokensPer5h: number;
    requestsPerWeek: number;
    tokensPerWeek: number;
  } | null;
  currentPlan: {
    id: string;
    name: string;
    expiresAt: string | null;
  };
  balance: number;
}

export type BillingPaymentMethod = "sbp" | "crypto" | "balance";

export type BillingCheckoutStep = "idle" | "loading" | "pending" | "paid" | "failed" | "error";

export interface PluginBillingCheckoutView {
  active: boolean;
  step: BillingCheckoutStep;
  planId: string;
  planName: string;
  method: BillingPaymentMethod;
  amount: number;
  orderId: string;
  paymentUrl: string | null;
  qrCodeDataUrl: string | null;
  qrText: string | null;
  errorMessage: string;
  expiresAt: string | null;
}

export type GenerationKind = Exclude<ModelKind, "text">;

export interface GenerationResult {
  assets: Array<{ url?: string; base64?: string; contentType?: string }>;
  providerName: string;
  publicModelId: string;
  upstreamModelId: string;
  substituted: boolean;
  limitRemaining?: number;
  limits?: PluginLimitsSnapshot | null;
}

export interface GenerationRequest {
  kind: GenerationKind;
  prompt: string;
  model?: string;
  n?: number;
  size?: string;
  durationSeconds?: number;
  inputReference?: string;
  inputImages?: string[];
  clientId?: string;
}

export interface ModelTestResult {
  ok: boolean;
  latencyMs: number;
  modelId?: string;
  error?: string;
}

export type RouterContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export interface RouterMessage {
  role: string;
  content: string | null | RouterContentPart[];
  toolCallId?: string;
  toolCalls?: Array<{ id: string; name: string; argumentsJson: string }>;
}

export interface RouterCompletionRequest {
  model: string;
  messages: RouterMessage[];
  tools?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
  systemPrompt?: string;
  conciseResponses?: boolean;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: string;
  showReasoning?: boolean;
  strictModel?: boolean;
}

export type RouterEvent =
  | { type: "route"; providerName: string; modelId: string; substituted: boolean }
  | { type: "text"; delta: string }
  | { type: "thinking"; delta: string }
  | { type: "tool_call"; call: { id: string; name: string; argumentsJson: string } }
  | { type: "limits"; limits: PluginLimitsSnapshot }
  | { type: "done" }
  | { type: "error"; code: string; retryable: boolean; detail?: string };
