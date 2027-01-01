// A real native DSH named old session in the default disk persistence + projection
// cache, across two independent Host contexts. No live services or external API use.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies,mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LlmAdapter,createUserMessage } from '@deepseek-ai/dsh-llm'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import SessionQuery from '@deepseek-ai/dsh-session-query'
import SessionTitle from '@deepseek-ai/dsh-session-title'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import AttachmentLocal from '@deepseek-ai/dsh-attachment-local'
import * as SqlitePersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import SessionProjectionCache from '@deepseek-ai/dsh-session-projection-cache'
import { nativeRemote } from '../lib/native-remote.js'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

class Query extends SessionQuery {
  async searchSessions(){ throw Error('not used') }
  async searchEvents(){ throw Error('not used') }
}
class Synthetic extends LlmAdapter {
  async *stream(){
    const text='Synthetic persisted assistant reply'
    yield {type:'block-start',index:0,blockType:'text'}
    yield {type:'text-delta',index:0,text}
    yield {type:'block-end',index:0,block:{type:'text',text}}
    yield {type:'finish',reason:{kind:'stop'}}
  }
}
const home=await mkdtemp(join(tmpdir(),'dshgallery-cold-runtime-'))
const sessionId='session-old-native-synthetic'
const provisionalIds=['session-provisional-config01','session-provisional-config02']
const device='1'.repeat(64)
const title='Real named old DSH session'
const originalPrompt='Synthetic preserved previous user message'
const selection={provider:'fixture',model:'fixture'}
const contexts=[]
let engine=null
async function boot(){
  const ctx=new Context();contexts.push(ctx)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson,{root:join(home,'storages')})
  await ctx.plugin(StorageDomain,{backend:'json'})
  await ctx.plugin(SqlitePersistence,{root:join(home,'sessions'),recovery:'report'})
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AttachmentLocal,{dshHome:home})
  await ctx.plugin(Connection)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Gateway)
  await ctx.plugin(Query)
  await ctx.plugin(SessionTitle,{fallbackMaxWords:20,fallbackMaxBytes:100,maxTitleBytes:150})
  await ctx.plugin(SessionProjectionCache,{writeEveryEvents:200,writeIntervalMs:5000})
  ctx.provide('agentDefaultModel',{currentSelection:()=>selection,saveSelection:async()=>{}})
  ctx.provide('workspaceRegistry',{list:()=>[],get:()=>undefined,archivedSessionIds:[],environments:{mainDirectory:()=>{throw Error('no workspace')}}})
  ctx.provide('fileUploads',{registerAgentResolver:()=>()=>{},resolve:()=>undefined,bindPrompt:()=>({commit:()=>{},[Symbol.dispose]:()=>{}}),retirePrompt:()=>{}})
  ctx.llm.registerAdapter(['fixture'],new Synthetic())
  const harness=await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(SessionController,{})
  return {ctx,harness}
}
try{
  const first=await boot()
  const agent=await first.harness.create(sessionId,selection,{cwd:home})
  agent.followup(createUserMessage({content:[{type:'text',text:originalPrompt}],source:{kind:'user'}}))
  await agent.whenIdle()
  first.ctx.sessionTitle.rename(agent.session,title)
  // Two real persisted DSH provisional sessions, exactly like a native empty
  // tab after initializing permission/sandbox/approval settings. Three config
  // events are not a conversation turn. Use non-privileged synthetic settings.
  for(const id of provisionalIds){
    const a=await first.harness.create(id,selection,{cwd:home})
    a.session.append('permission/preset',{preset:'read-only'})
    a.session.append('sandbox/mode',{mode:'read-only'})
    a.session.append('approval/policy',{policy:'ask'})
    assert.equal(first.ctx.sessionQuery.getListMetadata(a.session).blank,true)
    await first.ctx.sessionProjectionCache.write(a.session)
  }
  // Production cache writer persists the title projection; not a fabricated cache.
  await first.ctx.sessionProjectionCache.write(agent.session)
  await first.ctx.fiber.dispose()
  contexts.pop()
  const {ctx}=await boot()
  assert(!ctx.agents.get(sessionId),'no Agent attached after Host restart')
  assert(!ctx.sessions.get(sessionId),'no live Session after Host restart')
  engine=nativeRemote(ctx,{trusted:id=>id===device,resolveDelivered:async()=>[]})
  assert(engine.supported)
  async function req(input){
    const response=await engine.remote(input,device)
    const value=JSON.parse(response.body)
    assert.equal(response.status,200,input.op+': '+JSON.stringify(value))
    return value
  }
  const dir=await req({op:'ping'})
  // Native API enumerates persisted blank headers; desktop tree filters them.
  // Phone directory mirrors that visibility without deleting any native records.
  const nativeRows=(await ctx.sessionController.list({},new AbortController().signal)).items
  for(const id of provisionalIds){
    assert.equal(nativeRows.find(x=>x.sessionId===id)?.blank,true)
    assert(!dir.sessionList.some(x=>x.id===id))
    const hidden=await engine.remote({op:'select_session',target:id,directoryGrant:dir.directoryGrant},device)
    assert.equal(hidden.status,409)
    assert((await ctx.sessionQuery.listSessions()).some(x=>x.header.id===id),'provisional record untouched')
  }
  const row=dir.sessionList.find(x=>x.id===sessionId)
  assert(row,JSON.stringify(dir.sessionList))
  assert.equal(row.state,'history')
  assert.equal(row.label,title)
  const active=await req({op:'select_session',target:sessionId,directoryGrant:dir.directoryGrant})
  assert.equal(active.title,title)
  assert(active.messages.some(x=>x.role==='user'&&x.text===originalPrompt),JSON.stringify(active.messages))
  assert(active.messages.some(x=>x.role==='assistant'&&x.text==='Synthetic persisted assistant reply'))
  // Selecting a cold session may leave it cold; genuine prompt resumes native Agent.
  const task=randomBytes(16).toString('hex')
  await req({op:'submit',session:sessionId,grant:active.grant,task,text:'Synthetic phone continuation'})
  const resumed=ctx.agents.get(sessionId)
  assert(resumed,'native prompt resumed existing old Agent')
  await resumed.whenIdle()
  const result=await req({op:'snapshot',session:sessionId,grant:active.grant,receipt:task})
  assert.equal(result.receipt,task)
  assert(result.messages.some(x=>x.role==='user'&&x.text===originalPrompt))
  assert(result.messages.some(x=>x.role==='user'&&x.text==='Synthetic phone continuation'))
  console.log('PASS official DSH SQLite persistence + projection cache: configuration-only provisional rows hidden, native records untouched, named cold history continued after Host restart')
}finally{
  engine?.dispose()
  for(const ctx of contexts.reverse())await ctx.fiber.dispose()
  await rm(home,{recursive:true,force:true})
}
