// Production DSH 0.4.0-rc.2 services, all model responses and resources synthetic.
// No owner peer substitutes, no API calls with credentials, no real user data.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import { ModelController } from '@deepseek-ai/dsh-api-settings-controller'
import SessionQuery from '@deepseek-ai/dsh-session-query'
import SessionTitle from '@deepseek-ai/dsh-session-title'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import AttachmentLocal from '@deepseek-ai/dsh-attachment-local'
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { nativeRemote } from '../lib/native-remote.js'
import { deviceTrust } from '../lib/device-trust.js'
import { deviceChatRoute,desktopDecisionAllowed } from '../lib/device-access.js'
import { encryptedServer,phone,newKey } from '../lib/remote.js'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'node:http'
import * as gallery from '../lib/index.js'
import { mkdtemp,rm,mkdir } from 'node:fs/promises'
import { tmpdir,homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes,createHash } from 'node:crypto'

class Query extends SessionQuery {
  async searchSessions(){ throw Error('not used') }
  async searchEvents(){ throw Error('not used') }
}
const ctx=new Context()
const originalHome=process.env.HOME
const home=await mkdtemp(join(tmpdir(),'dshgallery-real-'))
const trusted=new Set()
const A='1'.repeat(64),B='2'.repeat(64)
const task=()=>randomBytes(16).toString('hex')
let deny=false, calls=0,toolRuns=0, engine, beforeReply,releaseReply
const peerMap=new Map()
class Synthetic extends LlmAdapter {
  providerInfo(provider){return {id:provider,name:'Fixture DeepSeek'}}
  async listModels(provider){return [{provider,id:'fake-flash',name:'Fixture Flash'},{provider,id:'fake-pro',name:'Fixture Pro'}]}
  async resolveModel(provider,model){return {id:model,provider,name:model}}
  async *stream(options){
    const n=++calls;
    if(beforeReply) { const wait=beforeReply; beforeReply=null; await wait }
    if(n===2){
      assert(options.tools.some(x=>x.name==='fixture'))
      assert(!options.tools.some(x=>x.name.startsWith('dshgallery_')))
      const block={type:'tool-call',name:'fixture',id:'test-call',arguments:'{}'}
      yield {type:'block-start',index:0,blockType:'tool-call'}
      yield {type:'tool-call-delta',index:0,id:block.id,name:block.name,argumentsDelta:block.arguments}
      yield {type:'block-end',index:0,block}
      yield {type:'finish',reason:{kind:'tool-calls'}}
      return
    }
    const text='Synthetic response '+n
    yield {type:'block-start',index:0,blockType:'text'}
    yield {type:'text-delta',index:0,text}
    yield {type:'block-end',index:0,block:{type:'text',text}}
    yield {type:'finish',reason:{kind:'stop'}}
  }
}
try{
  await ctx.plugin(TypertRegistry)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AttachmentLocal,{dshHome:home})
  await ctx.plugin(Connection)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Gateway)
  await ctx.plugin(Query)
  await ctx.plugin(SessionTitle,{fallbackMaxWords:20,fallbackMaxBytes:100,maxTitleBytes:150})
  // No workspace/preset/attachment-edit capability is fabricated. The fixture deployment
  // has an empty workspace inventory and no file-upload endpoint; native controller
  // receives only the empty registry/default-model setup needed by this test.
  let selection={provider:'fixture',model:'fake-flash'}
  ctx.provide('agentDefaultModel',{currentSelection:()=>selection,saveSelection:async x=>{selection=x}})
  ctx.provide('workspaceRegistry',{list:()=>[],get:()=>undefined,archivedSessionIds:['archive'],environments:{mainDirectory:()=>{throw Error('no workspace')}}})
  ctx.provide('fileUploads',{registerAgentResolver:()=>()=>{},resolve:()=>undefined,bindPrompt:()=>({commit:()=>{},[Symbol.dispose]:()=>{}}),retirePrompt:()=>{}})
  ctx.llm.registerAdapter(['fixture'],new Synthetic())
  ctx.on('tools/pre-execute',async (_exec,next)=>deny?{kind:'deny',reason:'fixture native permission denied'}:await next())
  ctx.tools.register(defineTool({name:'fixture',description:'synthetic no-op tool',parameters:{},output:{schema:{type:'string'},render:(_,value)=>[{type:'text',text:value}]},async execute(){toolRuns++;return 'fixture'}}))
  const harness=await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(SessionController,{})
  await ctx.plugin(ModelController,{})
  const existing=await harness.create('existing-native',{provider:'fixture',model:'fake-flash'},{cwd:home})
  const archived=await harness.create('archive',{provider:'fixture',model:'fake-flash'},{cwd:home})
  await harness.create('no-project',{provider:'fixture',model:'fake-flash'})
  existing.followup(createUserMessage({content:[{type:'text',text:'Existing transcript'}],source:{kind:'user'}}))
  await existing.whenIdle()
  ctx.sessionTitle.rename(existing.session,'Useful native title')
  ctx.sessionTitle.rename(archived.session,'ARCHIVE_PRIVATE')
  // Observe real Connection-created peers without replacing their construction.
  const createPeer=ctx.connection.createPeer.bind(ctx.connection);
  ctx.connection.createPeer=options=>{
    const peer=createPeer(options)
    if(options.principal?.kind==='dshgallery-device')peerMap.set(options.principal.id,peer)
    return peer
  }
  engine=nativeRemote(ctx,{trusted:id=>trusted.has(id),resolveDelivered:async()=>[]})
  assert.equal(engine.supported,true)
  const req=async(id,input,status=200)=>{
    const r=await engine.remote(input,id), data=JSON.parse(r.body)
    assert.equal(r.status,status,input.op+': '+JSON.stringify(data))
    return data
  }
  let noTrust=await engine.remote({op:'ping'},A)
  assert.equal(JSON.parse(noTrust.body).trusted,false);assert(!JSON.parse(noTrust.body).sessionList)
  trusted.add(A)
  const dir=await req(A,{op:'ping'})
  assert(dir.sessionList.some(x=>x.id===existing.id&&x.label==='Useful native title'),JSON.stringify(dir.sessionList))
  assert(!dir.sessionList.some(x=>x.id===archived.id||x.id==='no-project'))
  const selected=await req(A,{op:'select_session',target:existing.id,directoryGrant:dir.directoryGrant})
  assert.equal(selected.session,existing.id)
  assert(selected.messages.some(x=>x.text==='Existing transcript'),JSON.stringify(selected))
  const peer=peerMap.get(A)
  assert(peer&&peer.interactions==='none')
  const direct=(method,args)=>ctx.typertGateway.invoke({namespace:'session',method,args,peer})
  await assert.rejects(direct('events',{request:{address:{kind:'session',sessionId:archived.id}}}),e=>e.code==='remote-access/denied')
  await assert.rejects(direct('rename',{request:{sessionId:existing.id,title:'Forbidden rename'}}),e=>e.code==='remote-access/denied')
  // Cross-device stale grants do not resolve the other device's native session.
  trusted.add(B);await req(B,{op:'ping'})
  assert.notEqual((await engine.remote({op:'snapshot',session:selected.session,grant:selected.grant},B)).status,200)
  const created=await req(A,{op:'new_session',directoryGrant:dir.directoryGrant,task:task()})
  assert.notEqual(created.session,existing.id)
  const agent=ctx.agents.get(created.session)
  assert(agent,'created a real native Agent')
  deny=true
  const submission=task(), scoped={session:created.session,grant:created.grant}
  const submit={op:'submit',...scoped,task:submission,text:'A synthetic phone message'}
  await req(A,submit)
  await agent.whenIdle()
  const reply=await req(A,{op:'snapshot',...scoped,receipt:submission})
  assert(reply.messages.some(x=>x.text==='A synthetic phone message'),JSON.stringify(reply))
  assert(reply.messages.some(x=>x.role==='assistant'&&x.text.startsWith('Synthetic response')),JSON.stringify(reply))
  assert.equal(toolRuns,0,'native tool approval denial remains authoritative')
  const nativeMessage=agent.session.snapshotEvents(0,agent.session.seq).find(e=>e.type==='user/message')
  assert.deepEqual(nativeMessage?.data?.source?.principal,{kind:'dshgallery-device',id:A})
  const count=calls;await req(A,submit);assert.equal(calls,count)
  const catalog=await req(A,{op:'models',...scoped}); assert.equal(catalog.models.length,2)
  assert(catalog.models.every(x=>x.provider==='Fixture DeepSeek'))
  const pro=catalog.models.find(x=>x.label==='Fixture Pro')
  await req(A,{op:'model_select',...scoped,model:pro.id,task:task()})
  assert.equal(agent.model.current().model,'fake-pro')
  assert.equal(existing.model.current().model,'fake-flash')
  const forked=await req(A,{op:'fork_session',...scoped,task:task()})
  assert.notEqual(forked.session,created.session)
  assert(forked.messages.some(x=>x.text==='A synthetic phone message'))
  // Selection is UI routing, not cancellation. A separate active native desktop turn survives.
  beforeReply=new Promise(resolve=>{releaseReply=resolve})
  existing.followup(createUserMessage({content:[{type:'text',text:'Desktop turn in progress'}],source:{kind:'user'}}))
  const activeDir=await req(A,{op:'directory'})
  assert(activeDir.sessionList.some(x=>x.id===existing.id&&x.state==='running'))
  const active=await req(A,{op:'select_session',target:existing.id,directoryGrant:activeDir.directoryGrant})
  assert.equal(active.status,'running')
  const back=await req(A,{op:'select_session',target:forked.session,directoryGrant:activeDir.directoryGrant})
  assert.equal(back.session,forked.session)
  assert.equal(existing.status,'running')
  assert(!back.messages.some(x=>x.text==='Desktop turn in progress'))
  releaseReply();await existing.whenIdle()
  await assert.rejects(direct('events',{request:{address:{kind:'session',sessionId:existing.id}}}),e=>e.code==='remote-access/denied')
  trusted.delete(A);engine.revoke(A)
  for(let i=0;i<30&&!peer.signal.aborted;i++)await delay(10)
  assert(peer.signal.aborted);await assert.rejects(direct('list',{_request:{}}))
  assert.equal(JSON.parse((await engine.remote({op:'ping'},A)).body).trusted,false)
  trusted.add(A)
  const reconnected=await req(A,{op:'ping'})
  assert.equal(reconnected.available,false)
  assert.notEqual(reconnected.directoryGrant,dir.directoryGrant)
  assert.notEqual((await engine.remote({op:'snapshot',...scoped},A)).status,200)
  engine.dispose()
  // Exercise the encrypted phone transport and desktop decision from the same real
  // SDK Host, then restart trust/adapter and revoke. No proof ever in JavaScript UI state.
  const key=newKey(),proof=randomBytes(32).toString('hex'),secondProof=randomBytes(32).toString('hex')
  let paired=key, trust
  const trustFile=join(home,'synthetic-trust.json')
  trust=deviceTrust({file:trustFile,pairing:()=>paired,onRevoke:id=>engine?.revoke(id)})
  engine=nativeRemote(ctx,{trusted:id=>trust.allowed(id),resolveDelivered:async()=>[]})
  const server=encryptedServer(key,()=>assert.fail('not gallery'),undefined,input=>deviceChatRoute(input,{valid:()=>paired===key,trust,native:()=>engine,legacy:()=>undefined}))
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const send=phone(key,'http://127.0.0.1:'+server.address().port)
    const wire=async(input,identity=proof,status=200)=>{
      const reply=await send('POST','/chat',undefined,undefined,false,{...input,deviceProof:identity})
      const data=JSON.parse(reply.body);assert.equal(reply.status,status,input.op+':'+JSON.stringify(data));return data
    }
    const pending=await wire({op:'ping'})
    assert.equal(pending.trusted,false);assert(!pending.sessionList)
    const row=trust.status().pending[0]
    assert.equal(pending.deviceFingerprint,row.fingerprint)
    const localRequest={socket:{remoteAddress:'127.0.0.1'},headers:{'sec-fetch-site':'same-origin'}}
    assert(!desktopDecisionAllowed(localRequest,peer))
    assert(desktopDecisionAllowed(localRequest,ctx.connection.browserPeer))
    trust.approve(row.id)
    const initial=await wire({op:'ping'})
    assert(initial.sessionList.some(x=>x.id===existing.id&&x.label==='Useful native title'))
    const chosen=await wire({op:'select_session',target:existing.id,directoryGrant:initial.directoryGrant})
    const other=await wire({op:'ping'},secondProof)
    assert.equal(other.trusted,false);assert(!other.sessionList)
    const taskId=task(), scoped={session:chosen.session,grant:chosen.grant}
    // Android Wire stages chat requests into the existing 8KiB encrypted frames.
    const payload=Buffer.from(JSON.stringify({op:'submit',...scoped,task:taskId,text:'Encrypted wire message'}))
    await wire({op:'begin',...scoped,task:taskId,size:payload.length,digest:createHash('sha256').update(payload).digest('hex')})
    await wire({op:'piece',...scoped,task:taskId,index:0,data:payload.toString('base64url')})
    await wire({op:'finish',...scoped,task:taskId})
    await existing.whenIdle()
    const ack=await wire({op:'snapshot',...scoped,receipt:taskId})
    assert.equal(ack.receipt,taskId)
    assert(ack.messages.some(x=>x.role==='user'&&x.text==='Encrypted wire message'))
    const oldCount=calls
    await wire({op:'submit',...scoped,task:taskId,text:'Encrypted wire message'})
    assert.equal(calls,oldCount)
    engine.dispose()
    trust=deviceTrust({file:trustFile,pairing:()=>paired,onRevoke:id=>engine?.revoke(id)})
    let releaseDelivery, reachedDelivery, deliveryEntered
    let gateDelivery=false
    engine=nativeRemote(ctx,{trusted:id=>trust.allowed(id),resolveDelivered:async()=>{
      if(gateDelivery){
        reachedDelivery()
        await new Promise(r=>{releaseDelivery=r})
      }
      return []
    }})
    const reopened=await wire({op:'ping'})
    assert.equal(reopened.trusted,true)
    assert.equal(reopened.available,false)
    assert.notEqual(reopened.directoryGrant,initial.directoryGrant)
    const active=await wire({op:'select_session',target:existing.id,directoryGrant:reopened.directoryGrant})
    gateDelivery=true
    deliveryEntered=new Promise(r=>{reachedDelivery=r})
    const late=wire({op:'snapshot',session:active.session,grant:active.grant},proof,409)
    await Promise.race([deliveryEntered,delay(3000).then(()=>{throw Error('snapshot did not reach expected resolver')})])
    trust.revoke(row.id)
    releaseDelivery()
    const deniedLate=await late
    assert(!deniedLate.messages && !deniedLate.sessionList,'revoked in-flight reply must not leak data')
    assert.equal((await wire({op:'ping'})).trusted,false)
    paired=newKey()
    await wire({op:'ping'},proof,409)
  } finally {await new Promise(resolve=>server.close(resolve))}
  // Mount the actual Cordis entry after the standalone engine shuts down, so the
  // native policy namespace has only one owner. The gallery has no persisted pairing,
  // and only the legacy local loopback server is opened; no public tunnel is started.
  engine.dispose()
  const isolatedHome=join(home,'plugin-home'), galleryDir=join(isolatedHome,'gallery')
  await mkdir(join(isolatedHome,'.dsh'),{recursive:true});await mkdir(galleryDir,{recursive:true})
  process.env.HOME=isolatedHome
  assert.equal(homedir(),isolatedHome)
  const reserved=createServer()
  await new Promise(resolve=>reserved.listen(0,'127.0.0.1',resolve))
  const localPort=reserved.address().port
  await new Promise(resolve=>reserved.close(resolve))
  const routes=new Map()
  ctx.provide('webServer',{register(route){routes.set(route.path,route);return()=>routes.delete(route.path)}})
  await ctx.plugin(gallery,{role:'source',galleryDir,generatedDir:'',port:localPort,bind:'127.0.0.1'})
  const requestPlugin=async(peer=ctx.connection.browserPeer)=>{
    const route=routes.get('/api/lan-gallery')
    assert(route,'production plugin route registered')
    let result,status
    await route.handler({method:'GET',url:'/api/lan-gallery/chat-access',socket:{remoteAddress:'127.0.0.1'},headers:{'x-gallery-action':'chat-list','sec-fetch-site':'same-origin'}},{
      writeHead(code){status=code},end(body){result=JSON.parse(body)}
    },peer)
    assert.equal(status,200)
    return result
  }
  const pluginStatus=await requestPlugin()
  assert(pluginStatus.supported)
  assert.equal(pluginStatus.granted,false)
  assert.equal(pluginStatus.deviceRemote.supported,true,JSON.stringify(pluginStatus))
  assert.deepEqual(pluginStatus.deviceRemote.pending,[])
  assert.deepEqual(pluginStatus.deviceRemote.trusted,[])
  console.log('PASS production Cordis plugin entry, typed service injection and authenticated local /chat-access handler')
  console.log('PASS encrypted phone transport → pending fingerprint → local owner approval → production native session → exact submission receipt → persistent trust restart and revoke')
  console.log('PASS production DSH gateway/sessionController authenticated device directory, actual native create, prompt, permission denial, model selection, fork, dedup and revoke/reconnect')
}finally{
  releaseReply?.()
  engine?.dispose()
  await ctx.fiber.dispose()
  if(originalHome===undefined)delete process.env.HOME;else process.env.HOME=originalHome
  await rm(home,{recursive:true,force:true})
}
