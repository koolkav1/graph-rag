# AWS: ECS Fargate

The service runs as a Fargate task behind an Application Load Balancer.
Secrets come from Secrets Manager; Bedrock is called with the task role
(SigV4), so no model key exists. Read [the overview](README.md) first.

Placeholders: `<region>`, `<account>`, `<tag>`.

## 1. Image

```sh
aws ecr create-repository --repository-name graph-rag-kit/graph --region <region>
aws ecr get-login-password --region <region> \
  | docker login --username AWS --password-stdin <account>.dkr.ecr.<region>.amazonaws.com
docker build -f packages/graph/Dockerfile -t <account>.dkr.ecr.<region>.amazonaws.com/graph-rag-kit/graph:<tag> .
docker push <account>.dkr.ecr.<region>.amazonaws.com/graph-rag-kit/graph:<tag>
```

## 2. Graph store

Neo4j AuraDB in `<region>` (or Neo4j on EC2 in the same VPC). Load it from
the capabilities repo with the same embedding settings the service will use:

```sh
EMBEDDING_PROVIDER=bedrock EMBEDDING_MODEL=amazon.titan-embed-text-v2:0 AWS_REGION=<region> \
NEO4J_URI=neo4j+s://<id>.databases.neo4j.io NEO4J_USER=neo4j NEO4J_PASSWORD=... \
node tools/kit/kit-graph.mjs load
```

## 3. Secrets

```sh
aws secretsmanager create-secret --name capabilities/neo4j-password --secret-string '<password>'
```

## 4. Roles

- **Task execution role**: `AmazonECSTaskExecutionRolePolicy`, plus
  `secretsmanager:GetSecretValue` on the secret above.
- **Task role** (what the code runs as): `bedrock:InvokeModel` on the
  embedding model and the triage model, for example
  `arn:aws:bedrock:<region>::foundation-model/amazon.titan-embed-text-v2:0`.
  Cohere embedding models work too (`cohere.embed-*`).

## 5. Task definition (excerpt)

```json
{
  "family": "capabilities-graph",
  "requiresCompatibilities": ["FARGATE"],
  "networkMode": "awsvpc",
  "cpu": "512",
  "memory": "1024",
  "executionRoleArn": "arn:aws:iam::<account>:role/capabilities-graph-execution",
  "taskRoleArn": "arn:aws:iam::<account>:role/capabilities-graph-task",
  "containerDefinitions": [
    {
      "name": "graph",
      "image": "<account>.dkr.ecr.<region>.amazonaws.com/graph-rag-kit/graph:<tag>",
      "portMappings": [{ "containerPort": 8080 }],
      "environment": [
        { "name": "AWS_REGION", "value": "<region>" },
        { "name": "NEO4J_URI", "value": "neo4j+s://<id>.databases.neo4j.io" },
        { "name": "NEO4J_USER", "value": "neo4j" },
        { "name": "EMBEDDING_PROVIDER", "value": "bedrock" },
        { "name": "EMBEDDING_MODEL", "value": "amazon.titan-embed-text-v2:0" },
        { "name": "LLM_PROVIDER", "value": "bedrock" },
        { "name": "LLM_MODEL", "value": "<model or inference profile id>" },
        { "name": "CHAT_AUDIENCE", "value": "internal" },
        {
          "name": "OIDC_ISSUER_URL",
          "value": "https://cognito-idp.<region>.amazonaws.com/<user pool id>"
        },
        { "name": "OIDC_AUDIENCE", "value": "<app client id>" },
        { "name": "OIDC_ROLE_CLAIM", "value": "cognito:groups" },
        { "name": "OIDC_ALLOWED_ROLES", "value": "support,engineering" }
      ],
      "secrets": [
        {
          "name": "NEO4J_PASSWORD",
          "valueFrom": "arn:aws:secretsmanager:<region>:<account>:secret:capabilities/neo4j-password"
        }
      ],
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": {
          "awslogs-group": "/ecs/capabilities-graph",
          "awslogs-region": "<region>",
          "awslogs-stream-prefix": "graph"
        }
      }
    }
  ]
}
```

Cognito puts `cognito:groups` in access tokens; check that your app client's
tokens carry `aud` (ID tokens do; access tokens carry `client_id`), or use
another OIDC provider.

## 6. Service

Create an ECS service from the task definition in private subnets, behind an
ALB with an HTTPS listener (ACM certificate) forwarding to port 8080. Point
the target group's health check at `/healthz`. Clients send the bearer token
to `https://<host>/mcp` and `https://<host>/triage`.

For client mode, run a second service with its own AuraDB loaded by
`kit-graph load --projection client`, `CHAT_AUDIENCE=client`,
`OIDC_TENANT_CLAIM` and the projection file (see the overview).
