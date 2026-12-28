import { ModelSelectionService } from "../model-intelligence/model-selection.service";
import { PrismaModelRepository } from "../model-intelligence/prisma-model.repository";
import { SmartModelRouterService } from "../model-intelligence/smart-model-router.service";
import { SecretVaultService } from "../secrets/secret-vault.service";
import { ProviderAdapterRegistry } from "./provider-adapter.registry";
import { ProviderManagementService } from "./provider-management.service";
import { PrismaProviderRepository } from "./prisma-provider.repository";
import { PrismaProviderUsageRecorder } from "./prisma-provider-usage.recorder";
import { PrismaFreeQuotaGuard } from "./free-quota.guard";
import { ProviderVerificationService } from "../verification/provider-verification.service";
import { PrismaPaidSpendGuard } from "../billing/paid-spend.guard";
import { FreeOnlyProviderPolicy, UnifiedGatewayService } from "./unified-gateway.service";

/** Production composition boundary for persisted provider/model routing. */
export function createProviderRuntime() {
  const providers = new PrismaProviderRepository();
  const adapters = new ProviderAdapterRegistry();
  const credentials = new SecretVaultService();
  const gateway = new UnifiedGatewayService(
    providers,
    adapters,
    credentials,
    new PrismaProviderUsageRecorder(),
    new FreeOnlyProviderPolicy(),
    new PrismaFreeQuotaGuard(),
    new PrismaPaidSpendGuard(),
  );
  const modelSelection = new ModelSelectionService(new PrismaModelRepository());
  const management = new ProviderManagementService(undefined, adapters, credentials);
  return {
    gateway,
    verification: new ProviderVerificationService(management, gateway),
    modelSelection,
    router: new SmartModelRouterService(modelSelection, gateway),
    management,
  };
}
