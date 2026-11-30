# Azure: Container Apps

The service runs as a container app with a user-assigned managed identity.
Secrets come from Key Vault through that identity, and the identity calls
Azure AI Foundry models, so no model key exists. Sign-in is Entra ID. Read
[the overview](README.md) first.

Placeholders: `<rg>`, `<location>`, `<acr>`, `<vault>`, `<env>`, `<tag>`.

## 1. Image

```sh
az acr create -g <rg> -n <acr> --sku Basic
az acr build -r <acr> -t graph-rag-kit/graph:<tag> -f packages/graph/Dockerfile .
```

## 2. Graph store

Neo4j AuraDB in `<location>` (or Neo4j on a VM in the same network). Load it
from the capabilities repo with the embedding settings the service will use:

```sh
EMBEDDING_PROVIDER=azure-foundry EMBEDDING_MODEL=<deployment name> \
EMBEDDING_ENDPOINT=https://<resource>.openai.azure.com/openai/v1 EMBEDDING_API_KEY=<key, for the load only> \
NEO4J_URI=neo4j+s://<id>.databases.neo4j.io NEO4J_USER=neo4j NEO4J_PASSWORD=... \
node tools/kit/kit-graph.mjs load
```

## 3. Identity and secrets

```sh
az identity create -g <rg> -n capabilities-graph
az keyvault secret set --vault-name <vault> -n neo4j-password --value '<password>'
```

Grant the identity:

- `Key Vault Secrets User` on the vault;
- `AcrPull` on the registry;
- `Cognitive Services OpenAI User` (or `Cognitive Services User`) on the
  Foundry resource that hosts the embedding and triage models.

## 4. Sign-in

Register an app in Entra ID for this API. Expose an application ID URI
(`api://<app id>`) and define app roles for staff (for example `Support`,
`Engineering`); assign them to groups.

- `OIDC_ISSUER_URL=https://login.microsoftonline.com/<tenant id>/v2.0`
- `OIDC_AUDIENCE=<app id>` (v2 tokens carry the app id in `aud`)
- `OIDC_ROLE_CLAIM=roles`, `OIDC_ALLOWED_ROLES=Support,Engineering`
- Client mode across customer directories: `OIDC_TENANT_CLAIM=tid`, or a
  custom claim from your customer identity setup.

## 5. Container app

```sh
ID=$(az identity show -g <rg> -n capabilities-graph --query id -o tsv)
CLIENT_ID=$(az identity show -g <rg> -n capabilities-graph --query clientId -o tsv)
az containerapp create -g <rg> -n capabilities-graph --environment <env> \
  --image <acr>.azurecr.io/graph-rag-kit/graph:<tag> \
  --registry-server <acr>.azurecr.io --registry-identity "$ID" \
  --user-assigned "$ID" \
  --ingress external --target-port 8080 \
  --secrets "neo4j-password=keyvaultref:https://<vault>.vault.azure.net/secrets/neo4j-password,identityref:$ID" \
  --env-vars \
    AZURE_CLIENT_ID="$CLIENT_ID" \
    NEO4J_URI=neo4j+s://<id>.databases.neo4j.io NEO4J_USER=neo4j NEO4J_PASSWORD=secretref:neo4j-password \
    EMBEDDING_PROVIDER=azure-foundry EMBEDDING_MODEL=<deployment name> \
    EMBEDDING_ENDPOINT=https://<resource>.openai.azure.com/openai/v1 \
    LLM_PROVIDER=azure-foundry LLM_MODEL=<deployment name> \
    LLM_ENDPOINT=https://<resource>.openai.azure.com/openai/v1 \
    CHAT_AUDIENCE=internal \
    OIDC_ISSUER_URL=https://login.microsoftonline.com/<tenant id>/v2.0 OIDC_AUDIENCE=<app id> \
    OIDC_ROLE_CLAIM=roles OIDC_ALLOWED_ROLES=Support,Engineering
```

With no `EMBEDDING_API_KEY` or `LLM_API_KEY`, the service asks the managed
identity for a token (`AZURE_CLIENT_ID` picks the user-assigned one). Add a
liveness probe on `/healthz`.

For client mode, deploy a second app with its own database loaded by
`kit-graph load --projection client`, `CHAT_AUDIENCE=client`,
`OIDC_TENANT_CLAIM`, and `client-projection.yaml` mounted from a secret volume
(`CLIENT_PROJECTION_PATH`), as the overview describes.
