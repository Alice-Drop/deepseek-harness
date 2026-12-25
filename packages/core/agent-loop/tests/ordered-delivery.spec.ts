import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { type SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MockAdapter, textResponse } from './mock-adapter.ts'

async function harness(adapter: MockAdapter, orderedDelivery: boolean): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { orderedDelivery })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

function userMessage(text: string) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

function admittedUserTexts(agent: Agent): string[] {
  return agent.session.snapshotEvents()
    .filter(event => event.type === 'user/message' && event.data.source.kind === 'user')
    .map(event => event.data.content.map(block => (block.type === 'text' ? block.text : '')).join(''))
}

describe('orderedDelivery', () => {
  it('keeps the default separate-turn order for queued and steering input', async () => {
    const adapter = new MockAdapter([textResponse('first'), textResponse('second'), textResponse('third')])
    const ctx = await harness(adapter, false)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('ordered-off'), { provider: 'mock', model: 'mock' })
    ctx.on('agent/request', async ({ agent: subject, step }, next) => {
      if (subject === agent && step === 1) {
        subject.followup(userMessage('queued'))
        subject.steer(userMessage('steering'))
      }
      return next()
    })

    agent.followup(userMessage('start'))
    await agent.whenIdle()

    expect(admittedUserTexts(agent)).toEqual(['start', 'steering', 'queued'])
  })

  it('delivers queued and steering input in arrival order at the next step', async () => {
    const adapter = new MockAdapter([textResponse('first'), textResponse('second')])
    const ctx = await harness(adapter, true)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('ordered-on'), { provider: 'mock', model: 'mock' })
    ctx.on('agent/request', async ({ agent: subject, step }, next) => {
      if (subject === agent && step === 1) {
        subject.followup(userMessage('queued'))
        subject.steer(userMessage('steering'))
      }
      return next()
    })

    agent.followup(userMessage('start'))
    await agent.whenIdle()

    expect(admittedUserTexts(agent)).toEqual(['start', 'queued', 'steering'])
    expect(adapter.requests).toHaveLength(2)
  })
})
