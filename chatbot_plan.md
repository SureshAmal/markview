# Travel Tech AI Chatbot — System Architecture & Implementation Plan

> A production-grade, cloud-native Gen-AI chatbot for a travel portal — flights, hotels, cabs, buses, forex, and itinerary planning — built on **Python / Django**.

---

## 1. High-Level Architecture

```mermaid
graph TB
    subgraph Clients
        WEB["Web App / Widget"]
        MOB["Mobile SDK"]
        API_EXT["3rd-Party Integrations"]
    end

    subgraph Edge["Edge / Ingress"]
        CDN["CloudFront / Cloudflare CDN"]
        LB["AWS ALB / GCP Cloud LB"]
        WAF["WAF + DDoS Shield"]
        APIGW["API Gateway (Kong / AWS API GW)"]
    end

    subgraph Core["Core Services (K8s)"]
        DJANGO["Django API<br/>(Gunicorn + Uvicorn)"]
        CELERY["Celery Workers<br/>(Async Tasks)"]
        WS["Django Channels<br/>(WebSocket / SSE)"]
        ORCHESTRATOR["LLM Orchestrator<br/>(LangChain + LlamaIndex)"]
    end

    subgraph AI["AI / LLM Layer"]
        ROUTER["Model Router<br/>(Provider Failover)"]
        OPENAI["OpenAI GPT-4o"]
        ANTHROPIC["Anthropic Claude"]
        GEMINI["Google Gemini"]
        MISTRAL["Mistral / Open Source"]
        LANGFUSE["LangFuse<br/>(Observability)"]
    end

    subgraph Data["Data Layer"]
        PG["PostgreSQL 16<br/>(Primary DB)"]
        PGVEC["pgvector Extension<br/>(Vector Store)"]
        REDIS["Redis Cluster<br/>(Cache + Rate Limit + Pub/Sub)"]
        S3["S3 / GCS<br/>(Object Storage)"]
        MQ["RabbitMQ / Redis Streams<br/>(Message Broker)"]
    end

    subgraph Travel["Travel Service Adapters"]
        FLIGHT["Flight Adapter"]
        HOTEL["Hotel Adapter"]
        CAB["Cab Adapter"]
        BUS["Bus Adapter"]
        FOREX["Forex Adapter"]
        ITIN["Itinerary Engine"]
    end

    subgraph Ops["Observability & Ops"]
        PROM["Prometheus"]
        GRAF["Grafana"]
        ELK["ELK / Loki"]
        SENTRY["Sentry"]
        VAULT["HashiCorp Vault"]
    end

    WEB & MOB & API_EXT --> CDN --> LB --> WAF --> APIGW
    APIGW --> DJANGO & WS
    DJANGO --> ORCHESTRATOR
    DJANGO --> CELERY
    CELERY --> MQ
    ORCHESTRATOR --> ROUTER --> OPENAI & ANTHROPIC & GEMINI & MISTRAL
    ORCHESTRATOR --> LANGFUSE
    ORCHESTRATOR -.-> PGVEC
    DJANGO --> PG & REDIS & S3
    ORCHESTRATOR --> FLIGHT & HOTEL & CAB & BUS & FOREX & ITIN
    DJANGO --> PROM
    PROM --> GRAF
    DJANGO --> SENTRY
    DJANGO --> ELK
    DJANGO --> VAULT
```

### Component Summary

| Layer | Technology | Purpose |
|---|---|---|
| **API Framework** | Django 5 + DRF | REST & async endpoints |
| **Async Workers** | Celery + RabbitMQ | Background jobs (booking confirm, itinerary PDF) |
| **Real-time** | Django Channels (WebSocket / SSE) | Streaming LLM responses |
| **LLM Orchestration** | LangChain + LlamaIndex | Agent chains, RAG, tool calling |
| **Model Router** | Custom multi-provider router | Failover, cost optimization, A/B |
| **LLM Providers** | OpenAI, Anthropic, Gemini, Mistral | Redundancy & best-model routing |
| **Observability (AI)** | LangFuse | Prompt tracing, cost tracking, evals |
| **Primary DB** | PostgreSQL 16 | Transactional data |
| **Vector Store** | pgvector (PostgreSQL ext.) | Semantic search & RAG embeddings |
| **Cache** | Redis Cluster | Symmetric caching, rate limiting, sessions |
| **Object Storage** | S3 / GCS | PDFs, images, itinerary exports |
| **Message Broker** | RabbitMQ (or Redis Streams) | Celery broker, event bus |
| **API Gateway** | Kong / AWS API Gateway | Auth, throttling, routing |
| **WAF** | AWS WAF / Cloudflare | DDoS, bot protection |
| **Secrets** | HashiCorp Vault | API keys, DB creds rotation |
| **Monitoring** | Prometheus + Grafana | Metrics & alerting |
| **Logging** | ELK Stack / Loki | Centralized logs |
| **Error Tracking** | Sentry | Exception tracking |

---

## 2. AI / LLM Orchestration Layer

### 2.1 Multi-Provider, Multi-Key Model Router with Load Balancing

```mermaid
flowchart TD
    REQ["Incoming LLM Request"] --> CLASSIFIER["Complexity Classifier"]
    CLASSIFIER -->|Simple| TIER_CHEAP["Tier: Cost-Optimized<br/>(Mistral / Gemini Flash)"]
    CLASSIFIER -->|Complex| TIER_PREMIUM["Tier: Premium<br/>(GPT-4o / Claude)"]

    TIER_CHEAP --> PROV_SELECT["Provider Selector<br/>(priority + health)"]
    TIER_PREMIUM --> PROV_SELECT

    PROV_SELECT --> KEY_POOL["API Key Pool<br/>(per provider)"]

    subgraph KEY_POOL["API Key Pool Manager"]
        K1["key-1  ██░░ 40% used"]
        K2["key-2  █░░░ 20% used"]
        K3["key-3  ███░ 60% used"]
        K4["key-4  ░░░░ idle"]
    end

    KEY_POOL --> LB["Key Load Balancer<br/>(Weighted Round-Robin)"]
    LB --> CB["Circuit Breaker<br/>(per key)"]
    CB -->|Closed| LLM_CALL["LLM API Call"]
    CB -->|Open| NEXT_KEY["Next Healthy Key"]
    NEXT_KEY --> LLM_CALL
    LLM_CALL --> TRACK["Redis: Update Usage<br/>tokens, RPM, cost"]
    LLM_CALL --> LANGFUSE["LangFuse Trace<br/>(provider, key_alias, cost)"]

    LLM_CALL -->|5xx / Timeout| FAILOVER["Provider Failover<br/>(next in priority)"]
    FAILOVER --> PROV_SELECT
```

#### Provider & Key Configuration (Database-driven)

Each provider can have **N API keys**, each with its own rate limits, billing org, and health state. This is stored in PostgreSQL and cached in Redis for fast lookup:

```python
# ai/models.py — Database models for provider & key management

class LLMProvider(models.Model):
    """Registered LLM provider (OpenAI, Anthropic, etc.)"""
    name = models.CharField(max_length=50, unique=True)       # "openai"
    display_name = models.CharField(max_length=100)            # "OpenAI"
    tier = models.CharField(max_length=20)                     # "premium" | "standard" | "budget"
    priority = models.IntegerField(default=0)                  # Lower = higher priority within tier
    is_enabled = models.BooleanField(default=True)
    base_url = models.URLField(blank=True)                     # Custom endpoint (Azure, proxy)
    default_model = models.CharField(max_length=100)           # "gpt-4o"
    supported_models = models.JSONField(default=list)          # ["gpt-4o", "gpt-4o-mini", ...]
    max_retries = models.IntegerField(default=3)
    timeout_seconds = models.IntegerField(default=30)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["tier", "priority"]


class APIKey(models.Model):
    """Individual API key within a provider's key pool"""
    provider = models.ForeignKey(LLMProvider, on_delete=models.CASCADE, related_name="api_keys")
    alias = models.CharField(max_length=50)                    # "openai-key-prod-1"
    encrypted_key = models.TextField()                         # AES-256 encrypted via Vault
    organization_id = models.CharField(max_length=100, blank=True)

    # Per-key rate limits (from provider's dashboard)
    rpm_limit = models.IntegerField(default=500)               # Requests per minute
    tpm_limit = models.IntegerField(default=150_000)           # Tokens per minute
    rpd_limit = models.IntegerField(default=10_000)            # Requests per day
    daily_budget_usd = models.DecimalField(max_digits=10, decimal_places=2, default=50.00)

    # Load balancing
    weight = models.IntegerField(default=1)                    # Higher = more traffic share
    is_enabled = models.BooleanField(default=True)

    # Health tracking
    is_healthy = models.BooleanField(default=True)
    consecutive_failures = models.IntegerField(default=0)
    last_failure_at = models.DateTimeField(null=True, blank=True)
    cooldown_until = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    rotated_at = models.DateTimeField(null=True, blank=True)   # Last key rotation

    class Meta:
        unique_together = ["provider", "alias"]
```

#### Unified LLM SDK — Single Interface for All Providers

> **Goal**: Write provider logic **once**. When a new provider (e.g., Cohere, AWS Bedrock, local Ollama) is enrolled, just add a thin adapter + DB config row — **zero changes** to business logic, router, agents, or tools.

```mermaid
flowchart TD
    APP["Business Logic / Agent"] --> CLIENT["UnifiedLLMClient"]
    CLIENT --> REGISTRY["Adapter Registry<br/>(auto-discovered)"]

    REGISTRY --> A1["OpenAIAdapter"]
    REGISTRY --> A2["AnthropicAdapter"]
    REGISTRY --> A3["GeminiAdapter"]
    REGISTRY --> A4["MistralAdapter"]
    REGISTRY --> A5["🔌 NewProviderAdapter<br/>(just add class + config)"]

    subgraph SDK["Unified SDK Core"]
        BASE["BaseLLMAdapter (ABC)"]
        REQ["UnifiedRequest"]
        RES["UnifiedResponse"]
        STREAM["UnifiedStreamChunk"]
    end

    A1 & A2 & A3 & A4 & A5 -.->|"inherits"| BASE
    CLIENT -->|"sends"| REQ
    CLIENT -->|"receives"| RES
```

**Unified Request / Response contracts** — all providers speak the same language:

```python
# ai/sdk/schemas.py

from dataclasses import dataclass, field
from enum import Enum
from typing import Any, AsyncIterator


class MessageRole(str, Enum):
    SYSTEM = "system"
    USER = "user"
    ASSISTANT = "assistant"
    TOOL = "tool"


@dataclass
class UnifiedMessage:
    role: MessageRole
    content: str
    name: str | None = None          # Tool name (when role=TOOL)
    tool_calls: list[dict] | None = None
    tool_call_id: str | None = None


@dataclass
class UnifiedRequest:
    """Provider-agnostic LLM request — the ONLY object business logic touches."""
    messages: list[UnifiedMessage]
    model: str | None = None          # Override per-request; else provider default
    temperature: float = 0.7
    max_tokens: int = 4096
    top_p: float = 1.0
    stop: list[str] | None = None
    tools: list[dict] | None = None   # OpenAI-format tool definitions
    tool_choice: str | dict = "auto"
    stream: bool = False
    response_format: dict | None = None
    metadata: dict = field(default_factory=dict)  # Pass-through (user_id, trace_id, etc.)


@dataclass
class UnifiedResponse:
    """Provider-agnostic LLM response — normalized from any provider."""
    content: str
    role: MessageRole = MessageRole.ASSISTANT
    tool_calls: list[dict] | None = None
    model: str = ""
    provider: str = ""
    key_alias: str = ""

    # Usage
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    cost_usd: float = 0.0

    # Meta
    latency_ms: int = 0
    finish_reason: str = ""
    raw_response: Any = None          # Original SDK response for debugging


@dataclass
class UnifiedStreamChunk:
    """A single streamed chunk — same shape regardless of provider."""
    content: str = ""
    tool_calls: list[dict] | None = None
    finish_reason: str | None = None
    model: str = ""
    provider: str = ""
```

**Base adapter** — every provider implements this small interface:

```python
# ai/sdk/base_adapter.py

from abc import ABC, abstractmethod
from typing import AsyncIterator


class BaseLLMAdapter(ABC):
    """
    Abstract adapter that every LLM provider must implement.
    Only 3 methods required — generate, stream, count_tokens.
    Everything else (routing, caching, failover, key management)
    is handled by the SDK core.
    """

    # ── Class-level registry ──────────────────────────────
    _registry: dict[str, type["BaseLLMAdapter"]] = {}

    def __init_subclass__(cls, provider_name: str = "", **kwargs):
        """Auto-register subclasses when they are defined."""
        super().__init_subclass__(**kwargs)
        if provider_name:
            cls._provider_name = provider_name
            BaseLLMAdapter._registry[provider_name] = cls

    @classmethod
    def get_adapter(cls, provider_name: str) -> type["BaseLLMAdapter"]:
        """Lookup an adapter by provider name. Raises if unknown."""
        if provider_name not in cls._registry:
            available = ", ".join(cls._registry.keys())
            raise ValueError(
                f"Unknown provider '{provider_name}'. "
                f"Available: [{available}]. "
                f"Add a new adapter class with: "
                f"class MyAdapter(BaseLLMAdapter, provider_name='{provider_name}')"
            )
        return cls._registry[provider_name]

    @classmethod
    def list_providers(cls) -> list[str]:
        return list(cls._registry.keys())

    # ── Methods each adapter must implement ───────────────

    @abstractmethod
    async def generate(
        self, request: "UnifiedRequest", api_key: str, **kwargs
    ) -> "UnifiedResponse":
        """Send a chat completion request. Return unified response."""
        ...

    @abstractmethod
    async def stream(
        self, request: "UnifiedRequest", api_key: str, **kwargs
    ) -> AsyncIterator["UnifiedStreamChunk"]:
        """Stream a chat completion. Yield unified chunks."""
        ...

    @abstractmethod
    def count_tokens(self, messages: list["UnifiedMessage"], model: str) -> int:
        """Estimate token count for the given messages + model."""
        ...

    # ── Optional hooks (override if needed) ───────────────

    def transform_tools(self, tools: list[dict]) -> list[dict]:
        """Transform OpenAI-format tool defs into provider-specific format.
        Default: pass-through (works for OpenAI-compatible APIs)."""
        return tools

    def get_cost_per_token(self, model: str) -> tuple[float, float]:
        """Return (input_cost_per_1k, output_cost_per_1k). Override per provider."""
        return (0.0, 0.0)
```

**Example adapter** — adding a new provider is ~40 lines:

```python
# ai/sdk/adapters/openai_adapter.py

from openai import AsyncOpenAI
from ai.sdk.base_adapter import BaseLLMAdapter
from ai.sdk.schemas import UnifiedRequest, UnifiedResponse, UnifiedStreamChunk, MessageRole

# ← This single line auto-registers "openai" in the adapter registry
class OpenAIAdapter(BaseLLMAdapter, provider_name="openai"):

    MODEL_COSTS = {  # per 1K tokens (input, output)
        "gpt-4o":       (0.0025, 0.010),
        "gpt-4o-mini":  (0.00015, 0.0006),
        "gpt-4-turbo":  (0.01, 0.03),
    }

    async def generate(self, request: UnifiedRequest, api_key: str, **kwargs) -> UnifiedResponse:
        client = AsyncOpenAI(api_key=api_key, **kwargs)
        resp = await client.chat.completions.create(
            model=request.model,
            messages=[{"role": m.role.value, "content": m.content} for m in request.messages],
            temperature=request.temperature,
            max_tokens=request.max_tokens,
            tools=self.transform_tools(request.tools) if request.tools else None,
        )
        choice = resp.choices[0]
        return UnifiedResponse(
            content=choice.message.content or "",
            tool_calls=self._parse_tool_calls(choice.message.tool_calls),
            model=resp.model,
            provider="openai",
            prompt_tokens=resp.usage.prompt_tokens,
            completion_tokens=resp.usage.completion_tokens,
            total_tokens=resp.usage.total_tokens,
            finish_reason=choice.finish_reason,
            raw_response=resp,
        )

    async def stream(self, request: UnifiedRequest, api_key: str, **kwargs):
        client = AsyncOpenAI(api_key=api_key, **kwargs)
        stream = await client.chat.completions.create(
            model=request.model,
            messages=[{"role": m.role.value, "content": m.content} for m in request.messages],
            temperature=request.temperature,
            max_tokens=request.max_tokens,
            stream=True,
        )
        async for chunk in stream:
            delta = chunk.choices[0].delta if chunk.choices else None
            if delta:
                yield UnifiedStreamChunk(
                    content=delta.content or "",
                    finish_reason=chunk.choices[0].finish_reason,
                    model=chunk.model,
                    provider="openai",
                )

    def count_tokens(self, messages, model):
        import tiktoken
        enc = tiktoken.encoding_for_model(model)
        return sum(len(enc.encode(m.content)) + 4 for m in messages)

    def get_cost_per_token(self, model):
        return self.MODEL_COSTS.get(model, (0.0, 0.0))
```

**Adding a brand-new provider** (e.g., Cohere) requires only:

```python
# ai/sdk/adapters/cohere_adapter.py  ← NEW FILE, that's it!

class CohereAdapter(BaseLLMAdapter, provider_name="cohere"):
    async def generate(self, request, api_key, **kwargs):
        # ~20 lines of Cohere SDK calls → return UnifiedResponse
        ...
    async def stream(self, request, api_key, **kwargs):
        # ~15 lines
        ...
    def count_tokens(self, messages, model):
        return sum(len(m.content.split()) * 1.3 for m in messages)
```

Then add one row to `LLMProvider` table (or config dict) — **zero** changes to any existing code.

**Unified Client** — this is what business logic and agents call:

```python
# ai/sdk/client.py

class UnifiedLLMClient:
    """
    The ONLY class that business logic ever imports.
    Handles: adapter lookup → key selection → circuit breaking →
             LLM call → usage tracking → LangFuse trace.
    """

    def __init__(self, key_pool_manager, model_router, langfuse_handler):
        self.key_pool = key_pool_manager
        self.router = model_router
        self.langfuse = langfuse_handler

    async def chat(self, request: UnifiedRequest) -> UnifiedResponse:
        # 1. Route to best provider + model
        provider = await self.router.select_provider(request)

        # 2. Get adapter (auto-discovered from registry)
        adapter_cls = BaseLLMAdapter.get_adapter(provider.name)
        adapter = adapter_cls()

        # 3. Pick best API key from the pool
        api_key_obj = await self.key_pool.select_key(
            provider.name, estimated_tokens=adapter.count_tokens(request.messages, request.model)
        )

        # 4. Make the call (with circuit breaker)
        response = await adapter.generate(request, api_key=api_key_obj.decrypted_key)
        response.key_alias = api_key_obj.alias
        response.cost_usd = self._calc_cost(adapter, response)

        # 5. Track usage in Redis + LangFuse
        await self.key_pool.record_usage(api_key_obj, response)
        self.langfuse.trace(request, response)

        return response
```

#### Redis Real-Time Usage Tracking (per key)

```python
# Redis key patterns for per-key usage tracking
#
# key_usage:{provider}:{alias}:rpm      → Counter (TTL: 60s sliding window)
# key_usage:{provider}:{alias}:tpm      → Counter (TTL: 60s sliding window)
# key_usage:{provider}:{alias}:rpd      → Counter (TTL: resets at midnight UTC)
# key_usage:{provider}:{alias}:cost_day → Float   (TTL: resets at midnight UTC)
# key_health:{provider}:{alias}         → Hash {failures, cooldown_until}
```

| Redis Key | Type | TTL | Purpose |
|---|---|---|---|
| `key_usage:<provider>:<alias>:rpm` | Sorted Set | 60s window | Track requests/min per key |
| `key_usage:<provider>:<alias>:tpm` | Sorted Set | 60s window | Track tokens/min per key |
| `key_usage:<provider>:<alias>:rpd` | String (counter) | Reset midnight | Track requests/day per key |
| `key_usage:<provider>:<alias>:cost_day` | String (float) | Reset midnight | Daily spend per key |
| `key_health:<provider>:<alias>` | Hash | Persistent | Circuit breaker state |
| `key_pool:<provider>:healthy_keys` | Sorted Set | 30s refresh | Cached sorted healthy keys |

#### Key Selection Algorithm (Weighted Round-Robin + Health-Aware)

```python
# ai/router/key_pool_manager.py

class KeyPoolManager:
    """
    Selects the best API key from a provider's pool using:
    1. Filter: only healthy + enabled keys within rate limits
    2. Score:  weight × (1 - usage_ratio)  →  prefer less-loaded keys
    3. Select: weighted random from top candidates
    """

    async def select_key(self, provider_name: str, estimated_tokens: int = 500) -> APIKey:
        # 1. Get healthy keys (cached in Redis, refreshed every 30s)
        healthy_keys = await self._get_healthy_keys(provider_name)

        # 2. Filter keys that have remaining capacity
        eligible = []
        for key in healthy_keys:
            usage = await self._get_key_usage(key)
            if (
                usage.rpm < key.rpm_limit * 0.9          # 90% RPM headroom
                and usage.tpm + estimated_tokens < key.tpm_limit * 0.9
                and usage.rpd < key.rpd_limit * 0.95
                and usage.cost_today < float(key.daily_budget_usd) * 0.95
            ):
                eligible.append((key, usage))

        if not eligible:
            raise AllKeysExhaustedError(provider_name)

        # 3. Score: weight × remaining_capacity_ratio
        scores = []
        for key, usage in eligible:
            rpm_ratio = 1 - (usage.rpm / key.rpm_limit)
            tpm_ratio = 1 - (usage.tpm / key.tpm_limit)
            capacity = min(rpm_ratio, tpm_ratio)        # Bottleneck metric
            score = key.weight * capacity
            scores.append((key, score))

        # 4. Weighted random selection (avoids thundering herd)
        total = sum(s for _, s in scores)
        pick = random.uniform(0, total)
        cumulative = 0
        for key, score in scores:
            cumulative += score
            if cumulative >= pick:
                return key

        return scores[-1][0]  # Fallback
```

#### Provider Selection with Multi-Key Failover

```mermaid
flowchart LR
    subgraph Provider_1["OpenAI (Priority 1)"]
        OK1["key-prod-1<br/>500 RPM"]
        OK2["key-prod-2<br/>500 RPM"]
        OK3["key-team-1<br/>200 RPM"]
    end

    subgraph Provider_2["Anthropic (Priority 2)"]
        AK1["key-prod-1<br/>400 RPM"]
        AK2["key-prod-2<br/>400 RPM"]
    end

    subgraph Provider_3["Gemini (Priority 3)"]
        GK1["key-prod-1<br/>1000 RPM"]
    end

    REQ["Request"] --> SELECTOR["Provider Selector"]
    SELECTOR -->|"1st try"| Provider_1
    Provider_1 -->|"All keys exhausted /<br/>circuit open"| Provider_2
    Provider_2 -->|"All keys exhausted"| Provider_3
```

**Key design decisions:**

- **Provider abstraction**: A `BaseLLMProvider` interface wraps each provider. Switching providers requires zero changes to business logic.
- **Multi-key pool per provider**: Each provider has N API keys from different billing orgs/projects. Load is distributed across keys to maximize aggregate throughput.
- **Weighted round-robin**: Keys with higher `weight` or lower utilization get more traffic. Avoids hot-spotting.
- **Per-key circuit breaker**: Uses `pybreaker` — if a specific key returns 3 consecutive 5xx/429 errors, that key is cooled down (60s), traffic shifts to other keys in the same provider pool.
- **Provider-level failover**: If ALL keys in a provider are exhausted or unhealthy, the router fails over to the next-priority provider.
- **Cost-based routing**: Low-complexity queries (FAQ, greetings) → `budget` tier (Mistral/Gemini Flash). Complex queries (itinerary, multi-step) → `premium` tier (GPT-4o/Claude).
- **A/B testing**: Traffic splitting via LangFuse experiment groups for prompt/model evaluation.
- **Key rotation**: Vault stores encrypted keys; `rotated_at` tracks freshness. Stale keys (>90 days) trigger alerts.
- **Admin dashboard**: Real-time per-key usage, health status, and cost visible in Django admin + Grafana.

#### Environment Configuration (supports N keys per provider)

```python
# config/settings/base.py — LLM provider configuration

LLM_PROVIDERS = {
    "openai": {
        "tier": "premium",
        "priority": 1,
        "default_model": "gpt-4o",
        "supported_models": ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo"],
        "timeout": 30,
        "keys": [
            {
                "alias": "openai-prod-1",
                "env_var": "OPENAI_API_KEY_1",
                "org_id": "org-abc123",
                "rpm_limit": 500,
                "tpm_limit": 150000,
                "daily_budget_usd": 100,
                "weight": 2,
            },
            {
                "alias": "openai-prod-2",
                "env_var": "OPENAI_API_KEY_2",
                "org_id": "org-def456",
                "rpm_limit": 500,
                "tpm_limit": 150000,
                "daily_budget_usd": 100,
                "weight": 2,
            },
            {
                "alias": "openai-team-1",
                "env_var": "OPENAI_API_KEY_3",
                "org_id": "org-ghi789",
                "rpm_limit": 200,
                "tpm_limit": 60000,
                "daily_budget_usd": 30,
                "weight": 1,
            },
        ],
    },
    "anthropic": {
        "tier": "premium",
        "priority": 2,
        "default_model": "claude-sonnet-4-20250514",
        "supported_models": ["claude-sonnet-4-20250514", "claude-3-5-haiku-20241022"],
        "timeout": 45,
        "keys": [
            {
                "alias": "anthropic-prod-1",
                "env_var": "ANTHROPIC_API_KEY_1",
                "rpm_limit": 400,
                "tpm_limit": 100000,
                "daily_budget_usd": 80,
                "weight": 1,
            },
            {
                "alias": "anthropic-prod-2",
                "env_var": "ANTHROPIC_API_KEY_2",
                "rpm_limit": 400,
                "tpm_limit": 100000,
                "daily_budget_usd": 80,
                "weight": 1,
            },
        ],
    },
    "gemini": {
        "tier": "standard",
        "priority": 3,
        "default_model": "gemini-2.0-flash",
        "timeout": 30,
        "keys": [
            {
                "alias": "gemini-prod-1",
                "env_var": "GOOGLE_API_KEY_1",
                "rpm_limit": 1000,
                "tpm_limit": 250000,
                "daily_budget_usd": 50,
                "weight": 1,
            },
        ],
    },
    "mistral": {
        "tier": "budget",
        "priority": 4,
        "default_model": "mistral-large-latest",
        "timeout": 30,
        "keys": [
            {
                "alias": "mistral-prod-1",
                "env_var": "MISTRAL_API_KEY_1",
                "rpm_limit": 300,
                "tpm_limit": 100000,
                "daily_budget_usd": 25,
                "weight": 1,
            },
        ],
    },
}
```

### 2.2 LangChain Agent Architecture

```mermaid
flowchart TD
    USER_MSG["User Message"] --> MEMORY["Conversation Memory<br/>(Redis-backed)"]
    MEMORY --> AGENT["LangChain Agent<br/>(ReAct / Tool-Calling)"]

    AGENT -->|"search_flights()"| FLIGHT_TOOL["Flight Search Tool"]
    AGENT -->|"book_hotel()"| HOTEL_TOOL["Hotel Booking Tool"]
    AGENT -->|"search_cabs()"| CAB_TOOL["Cab Search Tool"]
    AGENT -->|"search_buses()"| BUS_TOOL["Bus Search Tool"]
    AGENT -->|"get_forex_rate()"| FOREX_TOOL["Forex Tool"]
    AGENT -->|"plan_itinerary()"| ITIN_TOOL["Itinerary Planner"]
    AGENT -->|"rag_query()"| RAG["RAG Pipeline<br/>(LlamaIndex)"]

    RAG --> PGVEC["pgvector"]
    FLIGHT_TOOL & HOTEL_TOOL & CAB_TOOL & BUS_TOOL & FOREX_TOOL --> PORTAL["Your Travel Portal APIs"]
    ITIN_TOOL --> LLM["LLM Call"]
```

**Tools exposed to the LangChain agent:**

| Tool Name | Description | Backing Service |
|---|---|---|
| `search_flights` | Search flights by origin, destination, dates, passengers | Your flight API |
| `book_flight` | Create a flight booking (requires user confirmation) | Your flight API |
| `search_hotels` | Search hotels by city, dates, guests, star rating | Your hotel API |
| `book_hotel` | Reserve a hotel room | Your hotel API |
| `search_cabs` | Find cab options between pickup/drop locations | Your cab API |
| `book_cab` | Book a cab ride | Your cab API |
| `search_buses` | Search bus routes and availability | Your bus API |
| `book_bus` | Book a bus ticket | Your bus API |
| `get_forex_rate` | Get live forex exchange rates | Your forex API |
| `exchange_forex` | Initiate a forex exchange transaction | Your forex API |
| `plan_itinerary` | Generate a multi-day travel itinerary | LLM + your data |
| `rag_query` | Answer from knowledge base (policies, FAQs) | LlamaIndex + pgvector |
| `get_booking_status` | Check status of an existing booking | Your portal DB |
| `cancel_booking` | Cancel a booking (with confirmation) | Your portal API |

### 2.3 RAG Pipeline (LlamaIndex + pgvector)

```mermaid
flowchart LR
    DOCS["Travel Docs<br/>FAQs, Policies,<br/>Destination Guides"] -->|Ingest| CHUNKER["Text Splitter<br/>(512 tokens, 50 overlap)"]
    CHUNKER --> EMBED["Embedding Model<br/>(text-embedding-3-small)"]
    EMBED --> PGVEC["pgvector<br/>(HNSW index)"]
    
    QUERY["User Query"] --> Q_EMBED["Query Embedding"]
    Q_EMBED --> SEARCH["Similarity Search<br/>(cosine, top-k=5)"]
    SEARCH --> PGVEC
    SEARCH --> RERANK["Cross-Encoder Reranker"]
    RERANK --> CONTEXT["Augmented Prompt"]
    CONTEXT --> LLM["LLM Response"]
```

- **LlamaIndex** handles document ingestion, chunking, indexing, and query pipelines.
- **pgvector** as the vector store — zero additional infrastructure; runs inside PostgreSQL.
- **HNSW index** for fast approximate nearest-neighbor search at scale.
- **Hybrid search**: Combine pgvector semantic similarity with PostgreSQL full-text search (`tsvector`) for robust retrieval.

### 2.4 LangFuse Observability

- **Trace every LLM call**: Input prompt, output, tokens used, latency, cost.
- **Session tracking**: Group all LLM calls in a conversation under one session.
- **Prompt management**: Version and A/B test prompts via LangFuse prompt registry.
- **Evaluation**: Score outputs on relevance, helpfulness, hallucination via LangFuse evals.
- **Cost dashboard**: Real-time spend per provider, per user, per feature.

---

## 3. Symmetric Caching Strategy

```mermaid
flowchart TD
    REQ["API Request"] --> CACHE_KEY["Generate Cache Key<br/>(normalize + hash)"]
    CACHE_KEY --> CHECK["Redis Lookup"]
    CHECK -->|HIT| RETURN["Return Cached Response"]
    CHECK -->|MISS| PROCESS["Process Request"]
    PROCESS --> WRITE["Write to Redis<br/>(with TTL)"]
    WRITE --> RETURN2["Return Response"]

    subgraph Symmetric["Symmetric Cache Design"]
        NORM["Normalize Request<br/>sort params, lowercase,<br/>strip whitespace"]
        HASH["SHA-256 Hash"]
        NORM --> HASH
    end

    CACHE_KEY --> NORM
```

### Cache Tiers

| Tier | What | TTL | Store |
|---|---|---|---|
| **L1 — LLM Response Cache** | Identical prompts → same response | 1 hr | Redis |
| **L2 — Search Result Cache** | Flight/hotel search results | 5–15 min | Redis |
| **L3 — Embedding Cache** | Query embeddings | 24 hr | Redis |
| **L4 — RAG Document Cache** | Retrieved context chunks | 6 hr | Redis |
| **L5 — Forex Rate Cache** | Exchange rates | 1 min | Redis |

### Symmetric Cache Key Design

**Problem**: `search_flights(DEL→BOM, 2026-03-15)` and `search_flights( del → bom , 2026-03-15 )` should hit the same cache entry.

**Solution — Normalization pipeline:**

1. Lowercase all string params
2. Strip whitespace
3. Sort params alphabetically by key
4. Remove default/null values
5. SHA-256 hash the canonical form
6. Prefix with namespace: `cache:flights:<hash>`

```python
# Example
def symmetric_cache_key(namespace: str, **params) -> str:
    normalized = {
        k: str(v).strip().lower()
        for k, v in sorted(params.items())
        if v is not None
    }
    raw = json.dumps(normalized, sort_keys=True)
    return f"cache:{namespace}:{hashlib.sha256(raw.encode()).hexdigest()}"
```

### Cache Invalidation

- **TTL-based**: Each tier has an appropriate TTL (see table above).
- **Event-driven**: When a booking is made, invalidate related availability caches via Redis pub/sub.
- **Manual purge**: Admin endpoint to flush specific cache namespaces.

---

## 4. Security Architecture

```mermaid
flowchart TD
    CLIENT["Client"] --> WAF["WAF<br/>(OWASP Top 10)"]
    WAF --> APIGW["API Gateway"]
    APIGW --> AUTH["Authentication<br/>(JWT + OAuth2)"]
    AUTH --> RATE["Rate Limiter<br/>(Token Bucket)"]
    RATE --> DJANGO["Django App"]

    subgraph Security["Security Controls"]
        RBAC["RBAC Permissions"]
        INPUT_VAL["Input Validation<br/>(Pydantic)"]
        PROMPT_GUARD["Prompt Injection Guard"]
        PII_MASK["PII Masker"]
        AUDIT["Audit Log"]
        ENCRYPT["AES-256 at rest<br/>TLS 1.3 in transit"]
    end

    DJANGO --> RBAC & INPUT_VAL & PROMPT_GUARD & PII_MASK & AUDIT & ENCRYPT
```

### 4.1 Authentication & Authorization

| Concern | Solution |
|---|---|
| User auth | JWT (RS256) via `djangorestframework-simplejwt` |
| OAuth2 / Social | `django-allauth` for Google, Apple, etc. |
| API key auth | For B2B partners — hashed keys in DB |
| RBAC | Django permission groups: `customer`, `agent`, `admin` |
| Session | Redis-backed Django sessions with HTTP-only, Secure, SameSite cookies |

### 4.2 Rate Limiting

```python
# Token-bucket rate limiter in Redis
RATE_LIMITS = {
    "chat_message":       {"rate": "30/min",   "burst": 5},
    "search_flights":     {"rate": "20/min",   "burst": 3},
    "booking":            {"rate": "5/min",    "burst": 1},
    "forex":              {"rate": "60/min",   "burst": 10},
    "admin_api":          {"rate": "100/min",  "burst": 20},
}
```

- **Implementation**: `django-ratelimit` backed by Redis, applied via decorators + middleware.
- **Per-user and per-IP** limits.
- **Sliding window** algorithm for fair distribution.
- **429 Too Many Requests** with `Retry-After` header.

### 4.3 AI-Specific Security

| Threat | Mitigation |
|---|---|
| **Prompt injection** | Input sanitization layer + system prompt hardening + guardrail LLM classifier |
| **Data exfiltration** | PII masking before sending to LLM (regex + NER-based detection) |
| **Hallucination** | Grounding with RAG, confidence scoring, human-in-the-loop for bookings |
| **Cost attack** | Per-user daily LLM token budget, alert on anomalies |
| **Model abuse** | Content moderation filter on both input and output |

### 4.4 Data Security

- **Encryption at rest**: AES-256 (PostgreSQL TDE or volume-level encryption)
- **Encryption in transit**: TLS 1.3 everywhere
- **Secrets management**: HashiCorp Vault for API keys, DB passwords — auto-rotation
- **PCI compliance**: Tokenized payment data; no raw card numbers stored
- **GDPR**: Data retention policies, right to erasure, consent management
- **Audit logging**: Every mutation logged to an append-only audit table

---

## 5. Database Design

### 5.1 PostgreSQL Schema (Core Tables)

```mermaid
erDiagram
    USER ||--o{ CONVERSATION : has
    CONVERSATION ||--o{ MESSAGE : contains
    MESSAGE ||--o{ TOOL_CALL : triggers
    USER ||--o{ BOOKING : makes
    BOOKING ||--o{ BOOKING_EVENT : tracks

    USER {
        uuid id PK
        string email
        string phone
        jsonb preferences
        timestamp created_at
    }

    CONVERSATION {
        uuid id PK
        uuid user_id FK
        string title
        jsonb metadata
        timestamp created_at
        timestamp updated_at
    }

    MESSAGE {
        uuid id PK
        uuid conversation_id FK
        enum role "user|assistant|system|tool"
        text content
        jsonb metadata
        int token_count
        decimal cost_usd
        timestamp created_at
    }

    TOOL_CALL {
        uuid id PK
        uuid message_id FK
        string tool_name
        jsonb input_params
        jsonb output_result
        enum status "pending|success|error"
        int latency_ms
        timestamp created_at
    }

    BOOKING {
        uuid id PK
        uuid user_id FK
        uuid conversation_id FK
        enum service_type "flight|hotel|cab|bus|forex"
        jsonb booking_data
        enum status "pending|confirmed|cancelled|refunded"
        decimal amount
        string currency
        timestamp created_at
    }

    BOOKING_EVENT {
        uuid id PK
        uuid booking_id FK
        enum event_type "created|confirmed|modified|cancelled"
        jsonb event_data
        timestamp created_at
    }
```

### 5.2 pgvector Tables

```sql
-- Vector embeddings for RAG
CREATE TABLE document_embeddings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_type VARCHAR(50),       -- 'faq', 'policy', 'destination_guide'
    source_id VARCHAR(255),
    chunk_index INTEGER,
    content TEXT,
    embedding VECTOR(1536),        -- OpenAI text-embedding-3-small dimension
    metadata JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW index for fast ANN search
CREATE INDEX idx_doc_embeddings_hnsw
    ON document_embeddings
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 200);
```

### 5.3 Redis Data Structures

| Key Pattern | Type | Purpose |
|---|---|---|
| `session:<user_id>` | Hash | User session data |
| `conv_memory:<conv_id>` | List | Conversation message buffer |
| `cache:flights:<hash>` | String (JSON) | Cached flight search results |
| `cache:hotels:<hash>` | String (JSON) | Cached hotel search results |
| `cache:llm:<hash>` | String (JSON) | Cached LLM responses |
| `cache:embed:<hash>` | String (binary) | Cached query embeddings |
| `ratelimit:<user_id>:<endpoint>` | Sorted Set | Sliding window rate limit |
| `circuit:<provider>` | Hash | Circuit breaker state |

---

## 6. Cloud-Native Deployment Architecture

```mermaid
flowchart TD
    subgraph K8S["Kubernetes Cluster"]
        subgraph NS_APP["Namespace: travel-chatbot"]
            DEP_API["Deployment: django-api<br/>(HPA: 3-20 pods)"]
            DEP_WS["Deployment: django-ws<br/>(HPA: 2-10 pods)"]
            DEP_CELERY["Deployment: celery-worker<br/>(HPA: 2-15 pods)"]
            DEP_BEAT["Deployment: celery-beat<br/>(1 pod)"]
        end
        
        subgraph NS_AI["Namespace: ai-services"]
            DEP_LANGFUSE["Deployment: langfuse"]
        end

        subgraph NS_DATA["Namespace: data"]
            SS_PG["StatefulSet: postgresql<br/>(Primary + Read Replica)"]
            SS_REDIS["StatefulSet: redis-cluster<br/>(6-node cluster)"]
            SS_RMQ["StatefulSet: rabbitmq<br/>(3-node cluster)"]
        end

        INGRESS["Ingress Controller<br/>(nginx)"]
    end

    subgraph CI_CD["CI/CD Pipeline"]
        GH["GitHub Actions"]
        ARGOCD["ArgoCD<br/>(GitOps)"]
        HELM["Helm Charts"]
    end

    subgraph DR["Disaster Recovery"]
        BACKUP["Velero Backups"]
        REPLICA["Cross-Region<br/>DB Replica"]
        S3_BACKUP["S3 Backup Bucket"]
    end

    GH -->|Build & Push| ECR["Container Registry<br/>(ECR/GCR)"]
    ECR --> ARGOCD -->|Deploy| K8S
    ARGOCD --> HELM
    K8S --> BACKUP --> S3_BACKUP
    SS_PG --> REPLICA
```

### 6.1 Kubernetes Resource Configuration

| Workload | Type | Min Replicas | Max Replicas | CPU Req/Limit | Memory Req/Limit |
|---|---|---|---|---|---|
| `django-api` | Deployment + HPA | 3 | 20 | 500m / 2000m | 512Mi / 2Gi |
| `django-ws` | Deployment + HPA | 2 | 10 | 250m / 1000m | 256Mi / 1Gi |
| `celery-worker` | Deployment + HPA | 2 | 15 | 500m / 2000m | 512Mi / 2Gi |
| `celery-beat` | Deployment | 1 | 1 | 100m / 500m | 128Mi / 512Mi |
| `postgresql` | StatefulSet | 2 (primary + replica) | — | 1000m / 4000m | 2Gi / 8Gi |
| `redis` | StatefulSet | 6 (3 master + 3 replica) | — | 500m / 2000m | 1Gi / 4Gi |
| `rabbitmq` | StatefulSet | 3 | — | 500m / 1000m | 512Mi / 2Gi |
| `langfuse` | Deployment | 1 | 3 | 250m / 1000m | 256Mi / 1Gi |

### 6.2 CI/CD Pipeline

```mermaid
flowchart LR
    COMMIT["Git Push"] --> LINT["Lint + Type Check<br/>(ruff, mypy)"]
    LINT --> TEST["Unit + Integration Tests<br/>(pytest)"]
    TEST --> SEC["Security Scan<br/>(bandit, trivy)"]
    SEC --> BUILD["Docker Build<br/>(multi-stage)"]
    BUILD --> PUSH["Push to ECR/GCR"]
    PUSH --> ARGOCD["ArgoCD Sync"]
    ARGOCD --> CANARY["Canary Deploy<br/>(10% → 50% → 100%)"]
    CANARY --> MONITOR["Health Check<br/>(5 min soak)"]
    MONITOR -->|Healthy| PROMOTE["Promote to 100%"]
    MONITOR -->|Unhealthy| ROLLBACK["Auto Rollback"]
```

### 6.3 Disaster Recovery

| Concern | Strategy | RPO | RTO |
|---|---|---|---|
| **Database** | Continuous WAL archiving + daily full backup to S3 | 5 min | 30 min |
| **Redis** | AOF persistence + RDB snapshots every 15 min | 15 min | 10 min |
| **Application state** | Stateless pods — K8s reschedules automatically | 0 | < 2 min |
| **Cross-region** | Standby PostgreSQL replica in secondary region | 1 min (streaming) | 15 min (DNS failover) |
| **K8s cluster** | Velero cluster backup daily | 24 hr | 2 hr |
| **Secrets** | Vault auto-backup + cross-region replication | 0 | 5 min |

### 6.4 Rollback Procedures

1. **Application rollback**: ArgoCD one-click rollback to previous Helm revision (< 1 min).
2. **Database rollback**: Point-in-time recovery via WAL replay.
3. **Configuration rollback**: GitOps — revert Git commit → ArgoCD auto-syncs.
4. **Feature flags**: Use `django-waffle` to disable problematic features without redeployment.

---

## 7. Django Project Structure (Codebase Layout)

```
chatbot/
├── config/                          # Project-level configuration
│   ├── __init__.py
│   ├── settings/
│   │   ├── __init__.py
│   │   ├── base.py                  # Shared settings
│   │   ├── development.py           # Dev overrides
│   │   ├── staging.py               # Staging overrides
│   │   └── production.py            # Prod overrides (reads from Vault)
│   ├── urls.py                      # Root URL conf
│   ├── asgi.py                      # ASGI entrypoint (Channels)
│   ├── wsgi.py                      # WSGI entrypoint (Gunicorn)
│   └── celery.py                    # Celery app configuration
│
├── apps/
│   ├── accounts/                    # User auth, profiles, JWT
│   │   ├── models.py
│   │   ├── serializers.py
│   │   ├── views.py
│   │   ├── urls.py
│   │   └── tests/
│   │
│   ├── chat/                        # Chat conversation management
│   │   ├── models.py                # Conversation, Message, ToolCall
│   │   ├── serializers.py
│   │   ├── views.py                 # REST endpoints
│   │   ├── consumers.py             # WebSocket consumer
│   │   ├── routing.py               # WebSocket URL routing
│   │   ├── urls.py
│   │   └── tests/
│   │
│   ├── bookings/                    # Booking management
│   │   ├── models.py                # Booking, BookingEvent
│   │   ├── serializers.py
│   │   ├── views.py
│   │   ├── urls.py
│   │   └── tests/
│   │
│   └── knowledge/                   # RAG document management
│       ├── models.py                # DocumentEmbedding
│       ├── management/
│       │   └── commands/
│       │       └── ingest_documents.py  # Management command
│       ├── serializers.py
│       ├── views.py
│       ├── urls.py
│       └── tests/
│
├── core/                            # Shared utilities & middleware
│   ├── __init__.py
│   ├── middleware/
│   │   ├── __init__.py
│   │   ├── rate_limiter.py          # Redis-backed rate limiting
│   │   ├── request_logger.py        # Structured request logging
│   │   ├── prompt_guard.py          # Prompt injection detection
│   │   └── pii_masker.py            # PII detection & masking
│   ├── cache/
│   │   ├── __init__.py
│   │   ├── symmetric_cache.py       # Symmetric cache key generator
│   │   └── cache_manager.py         # Multi-tier cache management
│   ├── exceptions.py                # Custom exception classes
│   ├── permissions.py               # Custom DRF permissions
│   ├── pagination.py                # Cursor-based pagination
│   └── utils.py                     # Common utilities
│
├── ai/                              # AI/LLM orchestration layer
│   ├── __init__.py
│   ├── providers/
│   │   ├── __init__.py
│   │   ├── base.py                  # BaseLLMProvider ABC
│   │   ├── openai_provider.py
│   │   ├── anthropic_provider.py
│   │   ├── gemini_provider.py
│   │   └── mistral_provider.py
│   ├── router/
│   │   ├── __init__.py
│   │   ├── model_router.py          # Provider selection logic
│   │   └── circuit_breaker.py       # Circuit breaker wrapper
│   ├── agents/
│   │   ├── __init__.py
│   │   ├── travel_agent.py          # Main LangChain agent
│   │   └── itinerary_agent.py       # Specialized itinerary planner
│   ├── tools/
│   │   ├── __init__.py
│   │   ├── flight_tools.py          # search_flights, book_flight
│   │   ├── hotel_tools.py           # search_hotels, book_hotel
│   │   ├── cab_tools.py             # search_cabs, book_cab
│   │   ├── bus_tools.py             # search_buses, book_bus
│   │   ├── forex_tools.py           # get_forex_rate, exchange_forex
│   │   ├── booking_tools.py         # get_booking_status, cancel_booking
│   │   └── rag_tools.py             # rag_query
│   ├── rag/
│   │   ├── __init__.py
│   │   ├── ingestion.py             # Document ingestion pipeline
│   │   ├── retriever.py             # Hybrid retriever (semantic + FTS)
│   │   └── reranker.py              # Cross-encoder reranker
│   ├── memory/
│   │   ├── __init__.py
│   │   └── redis_memory.py          # Redis-backed conversation memory
│   ├── prompts/
│   │   ├── system_prompt.py         # System prompt templates
│   │   └── guardrails.py            # Input/output guardrail prompts
│   └── observability/
│       ├── __init__.py
│       └── langfuse_handler.py      # LangFuse callback handler
│
├── services/                        # Travel service adapters
│   ├── __init__.py
│   ├── base_adapter.py              # BaseServiceAdapter ABC
│   ├── flight_adapter.py            # Your portal's flight API client
│   ├── hotel_adapter.py             # Your portal's hotel API client
│   ├── cab_adapter.py               # Your portal's cab API client
│   ├── bus_adapter.py               # Your portal's bus API client
│   └── forex_adapter.py             # Your portal's forex API client
│
├── tasks/                           # Celery async tasks
│   ├── __init__.py
│   ├── booking_tasks.py             # Booking confirmation, notifications
│   ├── ingestion_tasks.py           # Document ingestion jobs
│   └── analytics_tasks.py           # Usage analytics aggregation
│
├── manage.py
├── requirements/
│   ├── base.txt                     # Common dependencies
│   ├── development.txt              # Dev-only (debug toolbar, etc.)
│   ├── production.txt               # Prod-only (gunicorn, etc.)
│   └── testing.txt                  # Test-only (pytest, factory-boy)
│
├── docker/
│   ├── Dockerfile                   # Multi-stage production build
│   ├── Dockerfile.dev               # Development build
│   └── entrypoint.sh                # Container entrypoint script
│
├── docker-compose.yml               # Local dev stack
├── docker-compose.prod.yml          # Production-like local stack
│
├── helm/                            # Kubernetes Helm charts
│   └── travel-chatbot/
│       ├── Chart.yaml
│       ├── values.yaml
│       ├── values-staging.yaml
│       ├── values-production.yaml
│       └── templates/
│           ├── deployment-api.yaml
│           ├── deployment-ws.yaml
│           ├── deployment-celery.yaml
│           ├── deployment-beat.yaml
│           ├── service.yaml
│           ├── ingress.yaml
│           ├── hpa.yaml
│           ├── configmap.yaml
│           ├── secrets.yaml
│           └── pdb.yaml             # Pod Disruption Budget
│
├── .github/
│   └── workflows/
│       ├── ci.yml                   # Lint, test, security scan
│       └── cd.yml                   # Build, push, deploy
│
├── scripts/
│   ├── seed_data.py                 # Seed development data
│   └── run_migrations.sh            # Safe migration runner
│
├── pyproject.toml                   # Project metadata, tool config
├── .env.example                     # Environment variable template
├── .pre-commit-config.yaml          # Pre-commit hooks
└── README.md
```

---

## 8. Key Python Dependencies

```toml
# pyproject.toml [project.dependencies]

# Django & API
django = ">=5.1"
djangorestframework = ">=3.15"
djangorestframework-simplejwt = ">=5.3"
django-cors-headers = ">=4.3"
django-filter = ">=24.1"
django-ratelimit = ">=4.1"
django-waffle = ">=4.1"              # Feature flags

# Async & Real-time
channels = ">=4.1"
channels-redis = ">=4.2"
daphne = ">=4.1"

# Celery
celery = ">=5.4"
django-celery-beat = ">=2.6"
django-celery-results = ">=2.5"

# AI / LLM
langchain = ">=0.3"
langchain-openai = ">=0.2"
langchain-anthropic = ">=0.2"
langchain-google-genai = ">=2.0"
langchain-mistralai = ">=0.2"
langchain-community = ">=0.3"
llama-index = ">=0.12"
llama-index-vector-stores-postgres = ">=0.3"

# Observability
langfuse = ">=2.50"
sentry-sdk = {extras = ["django"], version = ">=2.0"}
prometheus-client = ">=0.21"
django-prometheus = ">=2.3"
structlog = ">=24.1"

# Database
psycopg = {extras = ["binary"], version = ">=3.2"}
pgvector = ">=0.3"
django-pgvector = ">=0.1"
redis = ">=5.0"

# Security
pydantic = ">=2.9"
pybreaker = ">=1.2"
python-jose = {extras = ["cryptography"], version = ">=3.3"}
cryptography = ">=43.0"

# Utils
httpx = ">=0.27"                     # Async HTTP client for service adapters
orjson = ">=3.10"                    # Fast JSON serialization
python-decouple = ">=3.8"           # Environment config

# Dev / Test (in testing.txt)
pytest = ">=8.0"
pytest-django = ">=4.9"
pytest-asyncio = ">=0.24"
factory-boy = ">=3.3"
faker = ">=30.0"
coverage = ">=7.6"
```

---

## 9. Traffic Handling & Scalability

### 9.1 Request Flow Under High Traffic

```mermaid
sequenceDiagram
    participant U as User
    participant LB as Load Balancer
    participant GW as API Gateway
    participant RC as Redis Cache
    participant DJ as Django API
    participant AI as LLM Orchestrator
    participant LLM as LLM Provider
    participant DB as PostgreSQL

    U->>LB: Chat message
    LB->>GW: Route request
    GW->>GW: JWT validation + rate limit check
    GW->>DJ: Forward (if within limits)
    DJ->>RC: Check symmetric cache
    alt Cache HIT
        RC-->>DJ: Cached response
        DJ-->>U: Instant reply (~50ms)
    else Cache MISS
        DJ->>AI: Process with LangChain agent
        AI->>RC: Check embedding cache
        AI->>LLM: Generate response
        LLM-->>AI: Response stream
        AI->>RC: Cache response + embedding
        AI-->>DJ: Final response
        DJ->>DB: Persist message
        DJ-->>U: Stream reply
    end
```

### 9.2 Scaling Targets

| Metric | Target |
|---|---|
| Concurrent WebSocket connections | 10,000+ |
| Chat messages / second | 500+ |
| Search queries / second | 200+ |
| P99 latency (cached) | < 100ms |
| P99 latency (LLM call) | < 5s |
| Availability | 99.9% |

### 9.3 Auto-Scaling Rules

| Workload | Scale-up trigger | Scale-down trigger | Cooldown |
|---|---|---|---|
| `django-api` | CPU > 70% or RPS > 100/pod | CPU < 30% | 5 min |
| `django-ws` | Connections > 500/pod | Connections < 100/pod | 5 min |
| `celery-worker` | Queue depth > 100 | Queue depth < 10 | 3 min |

---

## 10. Open-Source Platform Summary

| Category | Tool | Purpose |
|---|---|---|
| **LLM Framework** | [LangChain](https://langchain.com) | Agent orchestration, tool calling, chains |
| **RAG Framework** | [LlamaIndex](https://llamaindex.ai) | Document ingestion, retrieval, RAG |
| **LLM Observability** | [LangFuse](https://langfuse.com) | Tracing, prompt management, evals |
| **Vector DB** | [pgvector](https://github.com/pgvector/pgvector) | Embeddings in PostgreSQL |
| **API Gateway** | [Kong](https://konghq.com) | Auth, rate limiting, routing |
| **Container Orchestration** | [Kubernetes](https://kubernetes.io) | Deployment, scaling, self-healing |
| **GitOps** | [ArgoCD](https://argoproj.github.io/cd/) | Declarative CD from Git |
| **Helm** | [Helm](https://helm.sh) | K8s package management |
| **CI/CD** | [GitHub Actions](https://github.com/features/actions) | Build, test, security scan |
| **Monitoring** | [Prometheus](https://prometheus.io) + [Grafana](https://grafana.com) | Metrics & dashboards |
| **Logging** | [Loki](https://grafana.com/oss/loki/) | Log aggregation |
| **Error Tracking** | [Sentry](https://sentry.io) | Exception tracking |
| **Secrets** | [HashiCorp Vault](https://www.vaultproject.io) | Secrets management |
| **Backup** | [Velero](https://velero.io) | K8s cluster backup |
| **Feature Flags** | [django-waffle](https://waffle.readthedocs.io) | Feature toggles |
| **Task Queue** | [Celery](https://docs.celeryq.dev) + [RabbitMQ](https://www.rabbitmq.com) | Async processing |
| **Redis** | [Redis](https://redis.io) | Caching, pub/sub, rate limiting |

---

## 11. Non-Functional Requirements Checklist

| Requirement | Approach |
|---|---|
| **High Availability** | Multi-AZ K8s, Redis cluster, PG streaming replica |
| **Horizontal Scaling** | HPA on CPU/RPS/queue-depth |
| **Zero-Downtime Deploys** | Canary via ArgoCD, PDB, rolling updates |
| **Disaster Recovery** | Cross-region DB replica, Velero, S3 WAL archiving |
| **Rollback** | GitOps revert (< 1 min), DB PITR |
| **Observability** | Prometheus + Grafana + Loki + Sentry + LangFuse |
| **Security** | WAF, JWT, RBAC, PII masking, prompt guards, encryption |
| **Rate Limiting** | Redis sliding-window, per-user, per-endpoint |
| **Cost Control** | LLM token budgets, cost routing, caching |
| **Compliance** | GDPR, PCI-DSS tokenization, audit logs |

---

## Proposed Changes

### Django Project Scaffold

#### [NEW] `config/` — Project configuration with split settings

#### [NEW] `apps/accounts/` — User authentication & profile management

#### [NEW] `apps/chat/` — Chat conversation models, views, WebSocket consumers

#### [NEW] `apps/bookings/` — Booking lifecycle management

#### [NEW] `apps/knowledge/` — RAG document management

#### [NEW] [ai/](file:///home/vivekkudecha/chatbot/manage.py#7-19) — LLM orchestration (providers, router, agents, tools, RAG, memory)

#### [NEW] `core/` — Shared middleware, caching, permissions, utilities

#### [NEW] `services/` — Travel portal API adapters

#### [NEW] `tasks/` — Celery async task definitions

#### [NEW] `docker/` — Dockerfiles and entrypoint scripts

#### [NEW] `helm/` — Kubernetes Helm charts

#### [NEW] `.github/workflows/` — CI/CD pipeline definitions

#### [NEW] `docker-compose.yml` — Local development stack

#### [NEW] [pyproject.toml](file:///home/vivekkudecha/chatbot/pyproject.toml) — Project metadata and tool configs

#### [NEW] `requirements/` — Split dependency files

---

## Verification Plan

### Automated Tests

1. **Project scaffold verification**:

   ```bash
   # Verify directory structure was created correctly
   find chatbot/ -type f | head -50
   
   # Verify Django project starts
   cd chatbot && python manage.py check
   ```

2. **Unit tests** (after implementation):

   ```bash
   pytest apps/ ai/ core/ services/ --cov --cov-report=term-missing
   ```

3. **Linting and type checking**:

   ```bash
   ruff check .
   mypy .
   ```

4. **Docker build**:

   ```bash
   docker-compose build
   docker-compose up -d
   docker-compose exec api python manage.py check
   ```

### Manual Verification

- Review the architecture diagram and confirm it aligns with your existing travel portal's API structure.
- Verify the tool definitions match your portal's actual endpoints.
- Confirm the LLM provider choices and priority order.
- Validate the caching TTLs make sense for your business (e.g., flight cache at 5-15 min).
- Review K8s resource allocations against your expected traffic.
