# Google Cloud: Cloud Run

The service runs on Cloud Run as its own service account. Secrets come from
Secret Manager, and Vertex AI is called with the service account's token
from the metadata server, so no model key exists. Read
[the overview](README.md) first.

Placeholders: `<project>`, `<region>`, `<tag>`.

## 1. Image

```sh
gcloud artifacts repositories create graph-rag-kit --repository-format=docker --location=<region>
gcloud auth configure-docker <region>-docker.pkg.dev
docker build -f packages/graph/Dockerfile -t <region>-docker.pkg.dev/<project>/graph-rag-kit/graph:<tag> .
docker push <region>-docker.pkg.dev/<project>/graph-rag-kit/graph:<tag>
```

## 2. Graph store

Neo4j AuraDB on Google Cloud in `<region>` (or Neo4j on Compute Engine). Load
it from the capabilities repo with the embedding settings the service will
use (locally, `gcloud auth print-access-token` gives the token):

```sh
EMBEDDING_PROVIDER=vertex EMBEDDING_MODEL=text-embedding-005 \
VERTEX_PROJECT=<project> VERTEX_LOCATION=<region> EMBEDDING_API_KEY=$(gcloud auth print-access-token) \
NEO4J_URI=neo4j+s://<id>.databases.neo4j.io NEO4J_USER=neo4j NEO4J_PASSWORD=... \
node tools/kit/kit-graph.mjs load
```

## 3. Identity and secrets

```sh
gcloud iam service-accounts create capabilities-graph
SA=capabilities-graph@<project>.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding <project> --member=serviceAccount:$SA --role=roles/aiplatform.user
printf '%s' '<password>' | gcloud secrets create neo4j-password --data-file=-
gcloud secrets add-iam-policy-binding neo4j-password --member=serviceAccount:$SA \
  --role=roles/secretmanager.secretAccessor
```

## 4. Service

```sh
gcloud run deploy capabilities-graph --region <region> \
  --image <region>-docker.pkg.dev/<project>/graph-rag-kit/graph:<tag> \
  --service-account $SA --port 8080 --allow-unauthenticated \
  --set-secrets NEO4J_PASSWORD=neo4j-password:latest \
  --set-env-vars "^|^NEO4J_URI=neo4j+s://<id>.databases.neo4j.io|NEO4J_USER=neo4j|EMBEDDING_PROVIDER=vertex|EMBEDDING_MODEL=text-embedding-005|VERTEX_PROJECT=<project>|VERTEX_LOCATION=<region>|LLM_PROVIDER=vertex|LLM_MODEL=google/<model>|CHAT_AUDIENCE=internal|OIDC_ISSUER_URL=<issuer>|OIDC_AUDIENCE=<audience>|OIDC_ROLE_CLAIM=<claim>|OIDC_ALLOWED_ROLES=support,engineering"
```

`--allow-unauthenticated` lets requests reach the container, which checks
every bearer token itself (OIDC). To keep the service off the public
internet as well, put it behind an internal load balancer or IAP.

Sign-in: Google Identity Platform (issuer
`https://securetoken.google.com/<project>`, audience `<project>`, roles as a
custom claim) or any other OIDC provider.

For client mode, deploy a second service with its own database loaded by
`kit-graph load --projection client`, `CHAT_AUDIENCE=client`,
`OIDC_TENANT_CLAIM`, and `client-projection.yaml` mounted from Secret Manager
as a file (`--set-secrets /config/client-projection.yaml=client-projection:latest`
and `CLIENT_PROJECTION_PATH=/config/client-projection.yaml`).
