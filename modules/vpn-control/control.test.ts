import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { MihomoClient } from 'mihomo-daemon/client'
import { MihomoAdapter, VpnService } from 'mihomo-daemon/vpn-control'

const A='Demo / Unicode 🇫🇮', B='Demo B', STATIC='Local leaf'
const signal=()=>new AbortController().signal
async function fixture() {
  const state={mode:'rule', selected:A as string|null, general:'PROXY', ai:'AI-NODES', aiNode:A, staticAi:false, missing:false, missingGeneral:false, missingAi:false, missingNodes:false, fail:'', lost:'', calls:[] as {method:string,path:string,body:unknown}[]}
  const server=createServer(async (req,res)=>{
    const path=decodeURIComponent(req.url!.split('?')[0]!)
    const method=req.method!
    let input=''
    for await(const chunk of req)input+=chunk
    const body=input?JSON.parse(input):null
    state.calls.push({method,path,body})
    if(method!=='GET'){
      if(state.fail===path){res.writeHead(503).end();return}
      if(path==='/configs')state.mode=body.mode
      else if(path==='/proxies/PROXY')state.selected=body.name
      else if(path==='/proxies/GENERAL-GATE')state.general=body.name
      else if(path==='/proxies/AI-GATE')state.ai=body.name
      else if(path==='/proxies/AI-NODES')state.aiNode=body.name
      else {res.writeHead(400).end();return}
      if(state.lost===path){res.destroy();return}
      res.writeHead(204).end();return
    }
    const selector=(now:string|null,all:string[])=>({type:'Selector',now,all})
    const proxies:Record<string,unknown>={PROXY:selector(state.selected,[A,B,STATIC,'DIRECT','REJECT']),[STATIC]:{type:'Http',history:[]}}
    if(!state.missing)Object.assign(proxies,{'GENERAL-GATE':selector(state.general,['PROXY','DIRECT']),'AI-GATE':selector(state.ai,['AI-NODES','REJECT']),'AI-NODES':selector(state.aiNode,state.staticAi?[A,B,STATIC]:[A,B])})
    if(state.missingGeneral)delete proxies['GENERAL-GATE']
    if(state.missingAi)delete proxies['AI-GATE']
    if(state.missingNodes)delete proxies['AI-NODES']
    const values:Record<string,unknown>={
      '/version':{version:'1.0'},
      '/configs':{mode:state.mode,tun:{enable:true},secret:'synthetic-secret'},
      '/proxies':{proxies},
      '/providers/proxies':{providers:{one:{name:'One',vehicleType:'HTTP',url:'synthetic-private-url',proxies:[{name:A,type:'Trojan',history:[{delay:42}]},{name:'DIRECT',type:'Direct'}]},two:{name:'Two',vehicleType:'HTTP',proxies:[{name:B,type:'Vless',history:[{delay:0}]}]},fake:{vehicleType:'Compatible',proxies:[]}}},
      '/group/PROXY/delay':{[A]:37,[B]:0}
    }
    if(!Object.hasOwn(values,path)){res.writeHead(404).end();return}
    res.setHeader('content-type','application/json');res.end(JSON.stringify(values[path]))
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const address=server.address() as {port:number}
  const client=new MihomoClient({baseUrl:'http://127.0.0.1:'+address.port,secret:'',group:'PROXY'},fetch)
  const service=new VpnService(new MihomoAdapter(client))
  return {state,service,close:()=>{server.closeAllConnections();server.close()}}
}
test('real HTTP: subscriptions, ungrouped leaf, history, direct-mode read and privacy',async t=>{
  const f=await fixture();t.after(f.close);f.state.mode='direct'
  const result=await f.service.read(signal())
  assert.equal(result.mode,'direct');assert.equal(result.enabled,false);assert.equal(result.activeDelay,42)
  assert.deepEqual(result.providers.map(p=>p.nodes.map(n=>n.name)),[[A],[B],[STATIC]])
  assert.equal(result.providers[1]!.nodes[0]!.delay,null)
  assert.ok(!JSON.stringify(result).includes('synthetic-private-url'));assert.ok(!JSON.stringify(result).includes('synthetic-secret'))
  assert.ok(f.state.calls.every(c=>c.method==='GET'))
})
test('real HTTP: first choice in Direct prepares selectors before Rule; mirror and preserve AI gate',async t=>{
  const f=await fixture();t.after(f.close);Object.assign(f.state,{mode:'direct',selected:null,general:'DIRECT',ai:'REJECT'})
  const result=await f.service.select(B,signal())
  assert.equal(result.activeProxy,B);assert.equal(result.aiProxy,B);assert.equal(result.mode,'rule');assert.equal(result.aiGate?.selected,'REJECT')
  assert.deepEqual(f.state.calls.filter(c=>c.method!=='GET').map(c=>c.path),['/proxies/PROXY','/proxies/AI-NODES','/proxies/GENERAL-GATE','/configs'])
})
test('general and AI toggles independent; static selection leaves AI node unchanged',async t=>{
  const f=await fixture();t.after(f.close)
  await f.service.power(false,signal());assert.equal(f.state.general,'DIRECT');assert.equal(f.state.ai,'AI-NODES')
  await f.service.aiPower(false,signal());assert.equal(f.state.ai,'REJECT');assert.equal(f.state.general,'DIRECT')
  await f.service.select(STATIC,signal());assert.equal(f.state.aiNode,A);assert.equal(f.state.ai,'REJECT');assert.equal(f.state.general,'PROXY')
  assert.ok(f.state.calls.every(c=>c.path!=='/configs'||c.method==='GET'))
})
test('invalid name: no writes; partial layout permits only manual selection',async t=>{
  const f=await fixture();t.after(f.close)
  await assert.rejects(f.service.select('DIRECT',signal()))
  assert.ok(f.state.calls.every(c=>c.method==='GET'))
  f.state.missing=true;f.state.calls.length=0
  const after=await f.service.select(B,signal())
  assert.equal(after.activeProxy,B);assert.equal(after.mode,'rule')
  assert.equal(after.controls.select,true)
  assert.equal(after.controls.general.canEnable,false);assert.equal(after.controls.ai.canDisable,false)
  await assert.rejects(f.service.power(false,signal()))
  await assert.rejects(f.service.aiPower(false,signal()))
  assert.deepEqual(f.state.calls.filter(c=>c.method!=='GET').map(c=>c.path),['/proxies/PROXY'])
})
test('partial write is uncertain, stops later effects and does not retry',async t=>{
  const f=await fixture();t.after(f.close);f.state.mode='direct';f.state.fail='/proxies/AI-NODES'
  await assert.rejects(f.service.select(B,signal()),/не подтверждено/)
  assert.equal(f.state.selected,B);assert.equal(f.state.aiNode,A);assert.equal(f.state.mode,'direct')
  assert.equal(f.state.calls.filter(c=>c.method==='PUT'&&c.path==='/proxies/AI-NODES').length,1)
})
test('lost acknowledgement reconciles observed state; no extra writes',async t=>{
  const f=await fixture();t.after(f.close);f.state.lost='/proxies/GENERAL-GATE'
  const after=await f.service.power(false,signal());assert.equal(after.generalGate?.selected,'DIRECT')
  assert.equal(f.state.calls.filter(c=>c.method==='PUT').length,1)
})
test('latency probe does not mutate mode or gates; unknown stays null',async t=>{
  const f=await fixture();t.after(f.close)
  const delays=await f.service.probe(signal());assert.equal(delays[A],37);assert.equal(delays[B],null)
  assert.ok(f.state.calls.every(c=>c.method==='GET'))
})

test('static proxy cannot be mirrored or enable AI even when misconfigured into AI-NODES',async t=>{
  const f=await fixture();t.after(f.close);f.state.staticAi=true
  await f.service.select(STATIC,signal());assert.equal(f.state.aiNode,A)
  f.state.aiNode=STATIC;f.state.ai='REJECT';f.state.calls.length=0
  await assert.rejects(f.service.aiPower(true,signal()))
  assert.ok(f.state.calls.every(c=>c.method==='GET'))
})

test('general control independent of missing AI gate; selection preserves route in partial layout',async t=>{
  const f=await fixture();t.after(f.close);f.state.missingAi=true
  const before=await f.service.read(signal())
  assert.equal(before.controls.general.canDisable,true);assert.equal(before.controls.ai.canDisable,false)
  await f.service.power(false,signal());f.state.calls.length=0
  const after=await f.service.select(B,signal())
  assert.equal(after.activeProxy,B);assert.equal(after.controls.general.selected,false)
  assert.deepEqual(f.state.calls.filter(c=>c.method!=='GET').map(c=>c.path),['/proxies/PROXY'])
  assert.equal((await f.service.power(true,signal())).enabled,true)
})
test('AI off works without AI-NODES and independent of missing general gate; on requires node',async t=>{
  const f=await fixture();t.after(f.close);f.state.missingGeneral=true;f.state.missingNodes=true
  const before=await f.service.read(signal())
  assert.equal(before.controls.ai.selected,true);assert.equal(before.controls.ai.canDisable,true);assert.equal(before.controls.ai.canEnable,false)
  await assert.rejects(f.service.aiPower(true,signal()))
  const after=await f.service.aiPower(false,signal())
  assert.equal(after.controls.ai.selected,false)
  assert.deepEqual(f.state.calls.filter(c=>c.method!=='GET').map(c=>c.path),['/proxies/AI-GATE'])
})
test('partial topology outside Rule never changes mode or gates',async t=>{
  const f=await fixture();t.after(f.close);f.state.missingAi=true;f.state.mode='direct'
  const after=await f.service.select(B,signal())
  assert.equal(after.activeProxy,B);assert.equal(after.mode,'direct');assert.equal(after.controls.general.canEnable,false)
  await assert.rejects(f.service.power(true,signal()))
  assert.deepEqual(f.state.calls.filter(c=>c.method!=='GET').map(c=>c.path),['/proxies/PROXY'])
})
