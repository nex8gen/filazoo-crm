import { createAiFailureDiagnostic } from "./failure.ts";
import { classifyAiFailure } from "./failure-server.ts";

export function assistantProviderError(error: unknown) {
  const { message, action } = createAiFailureDiagnostic(classifyAiFailure(error));
  return `${message} ${action}`;
}
