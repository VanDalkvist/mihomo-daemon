import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { MihomoClient } from 'mihomo-daemon/client'
import { MihomoAdapter, VpnService } from 'mihomo-daemon/vpn-control'

const A='Demo / Unicode 🇫🇮', B='Demo B', STATIC='Local leaf'
const signal=()=>new AbortController().signal
async function fixture(group='PROXY') {
  const state={mode:'rule', selected:A as string|null, general:'PROXY', ai:'AI-NODES', aiNode:A, staticAi:false, missing:false, missingManual:false,malformedManual:false,disjoint:false,missingGeneral:false, missingAi:false, missingNodes:false, malformedAi:false, fail:'', lost:'', calls:[] as {method:string,path:string,body:unknown}[]}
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
      else if(path==='/proxies/PROXY'||path==='/proxies/CUSTOM')state.selected=body.name
      else if(path==='/proxies/GENERAL-GATE')state.general=body.name
      else if(path==='/proxies/AI-GATE')state.ai=body.name
      else if(path==='/proxies/AI-NODES')state.aiNode=body.name
      else {res.writeHead(400).end();return}
      if(state.lost===path){res.destroy();return}
      res.writeHead(204).end();return
    }
    const selector=(now:string|null,all:string[])=>({type:'Selector',now,all})
    const proxies:Record<string,unknown>={PROXY:selector(state.selected,state.disjoint?[A]:[A,B,STATIC,'DIRECT','REJECT']),CUSTOM:selector(state.selected,[A,B,STATIC]),[STATIC]:{type:'Http',history:[]}}
    if(!state.missing)Object.assign(proxies,{'GENERAL-GATE':selector(state.general,['PROXY','DIRECT']),'AI-GATE':selector(state.ai,['AI-NODES','REJECT']),'AI-NODES':selector(state.aiNode,state.staticAi?[A,B,STATIC]:[A,B])})
    if(state.missingManual)delete proxies.PROXY
    if(state.malformedManual)proxies.PROXY={type:'URLTest',all:[A],now:A}
    if(state.missingGeneral)delete proxies['GENERAL-GATE']
    if(state.missingAi)delete proxies['AI-GATE']
    if(state.missingNodes)delete proxies['AI-NODES']
    if(state.malformedAi)proxies['AI-GATE']=true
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
  const client=new MihomoClient({baseUrl:'http://127.0.0.1:'+address.port,secret:'',group},fetch)
  const adapter=new MihomoAdapter(client)
  const service=new VpnService(adapter)
  return {state,service,adapter,close:()=>{server.closeAllConnections();server.close()}}
}
const writes=(f:Awaited<ReturnType<typeof fixture>>)=>f.state.calls.filter(c=>c.method!=='GET').map(c=>c.path)
test('native read projects only domain fields; adapter returns observed facts; no version request',async t=>{
  const f=await fixture();t.after(f.close);f.state.mode='direct'
  const facts=await f.adapter.read(signal())
  assert.equal(Object.hasOwn(facts,'controls'),false)
  const result=await f.service.read(signal())
  assert.equal(result.mode,'direct');assert.equal(result.controls.general.selected,null);assert.equal(result.activeDelay,42)
  assert.deepEqual(result.providers.map(p=>p.nodes.map(n=>n.name)),[[A],[B],[STATIC]])
  assert.equal(result.providers[1]!.nodes[0]!.delay,null)
  for(const key of ['generalGate','aiGate','aiNodes','enabled','aiEnabled','version','issue','aiProxy'])assert.equal(Object.hasOwn(result,key),false)
  assert.ok(!JSON.stringify(result).includes('synthetic-private-url'));assert.ok(!JSON.stringify(result).includes('synthetic-secret'))
  assert.ok(f.state.calls.every(c=>c.method==='GET'&&c.path!=='/version'))
})
test('server selection writes one selector even with full topology, preserves mode and both routes',async t=>{
  const f=await fixture();t.after(f.close);Object.assign(f.state,{mode:'direct',selected:null,general:'DIRECT',ai:'REJECT'})
  const result=await f.service.select(B,signal())
  assert.equal(result.activeProxy,B);assert.equal(result.aiSelection.selected,A);assert.equal(result.mode,'direct')
  assert.equal(f.state.general,'DIRECT');assert.equal(f.state.ai,'REJECT')
  assert.deepEqual(writes(f),['/proxies/PROXY'])
})
test('ordinary and AI gate actions are independent, and AI node selection is explicit',async t=>{
  const f=await fixture();t.after(f.close)
  assert.equal((await f.service.power(false,signal())).controls.general.selected,false)
  assert.equal(f.state.ai,'AI-NODES')
  assert.equal((await f.service.aiPower(false,signal())).controls.ai.selected,false)
  assert.equal(f.state.general,'DIRECT')
  await f.service.select(STATIC,signal());assert.equal(f.state.aiNode,A);assert.equal(f.state.general,'DIRECT')
  const after=await f.service.selectAi(B,signal());assert.equal(after.aiSelection.selected,B);assert.equal(after.activeProxy,STATIC)
  assert.equal(f.state.ai,'REJECT')
  await f.service.aiPower(true,signal())
  assert.deepEqual(writes(f),['/proxies/GENERAL-GATE','/proxies/AI-GATE','/proxies/PROXY','/proxies/AI-NODES','/proxies/AI-GATE'])
})
test('invalid or static AI choice and unsupported gate operations perform no writes',async t=>{
  const f=await fixture();t.after(f.close);f.state.staticAi=true
  await assert.rejects(f.service.select('DIRECT',signal()))
  await assert.rejects(f.service.selectAi(STATIC,signal()))
  assert.deepEqual(writes(f),[])
  f.state.missing=true
  const after=await f.service.select(B,signal())
  assert.equal(after.activeProxy,B);assert.equal(after.mode,'rule');assert.equal(after.controls.select,true)
  assert.equal(after.controls.general.canEnable,false);assert.equal(after.controls.ai.canDisable,false)
  await assert.rejects(f.service.power(false,signal()));await assert.rejects(f.service.aiPower(false,signal()))
  assert.deepEqual(writes(f),['/proxies/PROXY'])
})
test('failed write is uncertain; no replay',async t=>{
  const f=await fixture();t.after(f.close);f.state.fail='/proxies/PROXY'
  await assert.rejects(f.service.select(B,signal()),/не подтверждено/)
  assert.equal(f.state.selected,A);assert.equal(f.state.aiNode,A)
  assert.deepEqual(writes(f),['/proxies/PROXY'])
})
test('lost acknowledgement reconciles observed state; no extra writes',async t=>{
  const f=await fixture();t.after(f.close);f.state.lost='/proxies/GENERAL-GATE'
  assert.equal((await f.service.power(false,signal())).controls.general.selected,false)
  assert.deepEqual(writes(f),['/proxies/GENERAL-GATE'])
})
test('latency probe does not mutate mode or gates; unknown stays null',async t=>{
  const f=await fixture();t.after(f.close)
  const result=await f.service.probe(signal());assert.equal(result.kind,'measured');if(result.kind!=='measured')throw Error('measurement failed');assert.equal(result.delays[A],37);assert.equal(result.delays[B],null);assert.equal(result.state.activeProxy,A)
  assert.deepEqual(writes(f),[])
})
test('malformed optional gate leaves independent manual and general control usable',async t=>{
  const f=await fixture();t.after(f.close);f.state.malformedAi=true
  const before=await f.service.read(signal())
  assert.equal(before.controls.general.canDisable,true);assert.equal(before.controls.ai.canDisable,false)
  await f.service.power(false,signal());await f.service.select(B,signal())
  assert.equal(f.state.general,'DIRECT')
  assert.deepEqual(writes(f),['/proxies/GENERAL-GATE','/proxies/PROXY'])
})
test('AI off works without AI-NODES or general gate; on requires an eligible node',async t=>{
  const f=await fixture();t.after(f.close);f.state.missingGeneral=true;f.state.missingNodes=true
  const before=await f.service.read(signal())
  assert.equal(before.controls.ai.selected,true);assert.equal(before.controls.ai.canDisable,true);assert.equal(before.controls.ai.canEnable,false)
  await assert.rejects(f.service.aiPower(true,signal()))
  assert.equal((await f.service.aiPower(false,signal())).controls.ai.selected,false)
  assert.deepEqual(writes(f),['/proxies/AI-GATE'])
})
test('full topology outside Rule cannot restore mode or activate a static AI node',async t=>{
  const f=await fixture();t.after(f.close);f.state.staticAi=true;f.state.aiNode=STATIC
  for(const mode of ['direct','global']){
    f.state.mode=mode
    const before=await f.service.read(signal())
    assert.equal(before.controls.general.canEnable,false);assert.equal(before.controls.ai.canDisable,false)
    await assert.rejects(f.service.power(false,signal()));await assert.rejects(f.service.aiPower(true,signal()))
  }
  assert.deepEqual(writes(f),[])
})
test('reserved manual group cannot alias an AI write; custom independent group is supported',async t=>{
  const f=await fixture('AI-NODES');t.after(f.close)
  assert.equal((await f.service.read(signal())).controls.select,false)
  await assert.rejects(f.service.select(B,signal()));await assert.rejects(f.service.selectAi(B,signal()))
  assert.deepEqual(writes(f),[])
  const custom=await fixture('CUSTOM');t.after(custom.close)
  assert.equal((await custom.service.select(B,signal())).activeProxy,B)
  assert.equal((await custom.service.read(signal())).controls.general.canEnable,false)
  assert.deepEqual(writes(custom),['/proxies/CUSTOM'])
})
test('same explicit state is a read-only no-op',async t=>{
  const f=await fixture();t.after(f.close)
  await f.service.select(A,signal());await f.service.selectAi(A,signal());await f.service.power(true,signal());await f.service.aiPower(true,signal())
  assert.deepEqual(writes(f),[])
})

test('AI disable survives missing or malformed ordinary selector and ordinary select stays blocked',async t=>{
  const f=await fixture();t.after(f.close)
  for(const key of ['missingManual','malformedManual'] as const){
    f.state.missingManual=false;f.state.malformedManual=false;f.state[key]=true;f.state.ai='AI-NODES';f.state.calls.length=0
    const before=await f.service.read(signal())
    assert.equal(before.controls.select,false);assert.equal(before.controls.general.canEnable,false);assert.equal(before.controls.ai.canDisable,true)
    await assert.rejects(f.service.select(A,signal()))
    assert.equal((await f.service.aiPower(false,signal())).controls.ai.selected,false)
    assert.deepEqual(writes(f),['/proxies/AI-GATE'])
  }
})
test('subscription member outside ordinary group is independently selectable for AI',async t=>{
  const f=await fixture();t.after(f.close);f.state.disjoint=true
  const before=await f.service.read(signal())
  assert.ok(!before.providers.some(p=>p.nodes.some(n=>n.name===B)))
  assert.ok(before.aiSelection.candidates.includes(B))
  await assert.rejects(f.service.select(B,signal()))
  const after=await f.service.selectAi(B,signal())
  assert.equal(after.aiSelection.selected,B);assert.equal(after.activeProxy,A)
  assert.deepEqual(writes(f),['/proxies/AI-NODES'])
})

test('general direct remains available if compatible manual selector disappears; enable stays blocked',async t=>{
  const f=await fixture();t.after(f.close)
  for(const key of ['missingManual','malformedManual'] as const){
    Object.assign(f.state,{missingManual:false,malformedManual:false,general:'PROXY'})
    f.state[key]=true;f.state.calls.length=0
    const before=await f.service.read(signal())
    assert.equal(before.controls.select,false)
    assert.equal(before.controls.general.canEnable,false)
    assert.equal(before.controls.general.canDisable,true,'valid general gate can still select DIRECT')
    await assert.rejects(f.service.power(true,signal()))
    assert.equal((await f.service.power(false,signal())).controls.general.selected,false)
    assert.deepEqual(writes(f),['/proxies/GENERAL-GATE'])
  }
  const custom=await fixture('CUSTOM');t.after(custom.close)
  assert.equal((await custom.service.read(signal())).controls.general.canDisable,false)
  await assert.rejects(custom.service.power(false,signal()))
  assert.deepEqual(writes(custom),[])
})
