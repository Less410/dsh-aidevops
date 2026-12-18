/**
 * Integration smoke test for DSH 0.3: loads the plugin into a real cordis
 * Context with ToolsService and a native tool registry, checks the model-facing
 * schemas, calls the live AI DevOps health endpoint, and verifies tools are
 * unregistered when the plugin is disposed.
 *
 * Needs a running AI DevOps control plane and an agent token:
 *
 *   AI_DEVOPS_URL=http://127.0.0.1:8787 \
 *   AI_DEVOPS_AGENT_TOKEN=aid_xxx \
 *   node scripts/integration-smoke.mjs
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { ToolsService, projectToolSchema } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import * as plugin from '../index.js'

// ToolsService only needs systemPrompt for declared guidance and per-step tool
// declarations. This smoke test exercises native direct calls, so a minimal
// service avoids dragging the whole prompt/session stack into the harness.
class PromptStub extends Service {
  constructor(ctx) {
    super(ctx, 'systemPrompt')
  }

  tools() {
    return () => {}
  }

  section() {
    return () => {}
  }

  getSectionOrder() {
    return undefined
  }
}

const baseUrl = (process.env.AI_DEVOPS_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '')
const token = (process.env.AI_DEVOPS_AGENT_TOKEN || '').trim()
if (!token) {
  console.error('AI_DEVOPS_AGENT_TOKEN is not set - skipping integration smoke test.')
  process.exit(1)
}

const ctx = new Context()
await ctx.plugin(PromptStub)
await ctx.plugin(ToolsService)
ctx.tools.setRoot(new NativeToolRegistry('dsh-aidevops-smoke'))

const fiber = await ctx.plugin(plugin, { baseUrl, token })

const defs = ctx.tools.getAll()
const names = defs.map((d) => d.name).sort()
console.log('registered:', names.join(','))
if (names.join(',') !== 'ai_devops_deliver,ai_devops_health,ai_devops_resources,ai_devops_status') {
  throw new Error('unexpected tool set: ' + names.join(','))
}

const deliver = projectToolSchema(defs.find((d) => d.name === 'ai_devops_deliver'), false)
const environment = deliver?.parameters?.properties?.environment
if (deliver?.parameters?.type !== 'object' || environment?.enum?.length !== 3) {
  throw new Error('deliver parameters are not a model-ready JSON Schema')
}

const health = defs.find((d) => d.name === 'ai_devops_health')
if (!health) throw new Error('ai_devops_health was not registered')
const batch = await ctx.tools.execute({
  calls: [{ type: 'tool-call', id: 'smoke-health', name: health.name, arguments: '{}' }],
  signal: new AbortController().signal,
})
const outcome = batch.results[0]?.result
if (!outcome || outcome.isError) throw new Error('health check failed: ' + JSON.stringify(outcome?.content ?? outcome))
const result = outcome.value
console.log('health:', JSON.stringify({ ok: result?.ok, baseUrl: result?.baseUrl, platform: result?.platform }).slice(0, 300))
if (!result?.ok) throw new Error('health check failed')

await fiber.dispose()
if (ctx.tools.getAll().length !== 0) throw new Error('dispose did not unregister tools')
console.log('INTEGRATION SMOKE OK')
