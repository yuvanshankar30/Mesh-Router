import { makeSecretProviderDefinitionRegistry } from "@meshrouter/secret-provider-core/shared/definition";
import * as OnePassword from "@meshrouter/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
