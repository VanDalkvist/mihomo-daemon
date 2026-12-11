import test from 'node:test'
import assert from 'node:assert/strict'
import { VpnService } from './service.ts'
import type { ObservedVpnState, VpnPort } from './contracts.ts'

test('in-memory semantic port has independent AI operations without any native layout vocabulary',async()=>{
  let facts: ObservedVpnState = {
    group:'ordinary',mode:'rule',manualAvailable:false,activeProxy:null,activeDelay:null,providers:[],
    general:{label:'ordinary route',selected:null,unavailable:'group'},
    ai:{label:'ai route',selected:true,unavailable:null},
    aiNodes:{selected:'alpha',members:['alpha','beta','local']},subscriptionNodes:['alpha','beta'],tunEnabled:null,
  }
  const calls:string[]=[]
  let probeFails=false,readFails=false,failReadback=false,probeCalls=0
  const port: VpnPort = {
    async read(){if(readFails)throw Error('read failure');return structuredClone(facts)},
    async select(){throw Error('ordinary selection forbidden')},
    async selectAiNode(name){calls.push('ai:'+name);facts={...facts,aiNodes:{...facts.aiNodes!,selected:name}}},
    async setGeneralRoute(){throw Error('ordinary route forbidden')},
    async setAiRoute(enabled){calls.push('route:'+enabled);facts={...facts,ai:{...facts.ai,selected:enabled}}},
    async refreshProvider(){throw Error('unexpected refresh')},
    async measureNode(){throw Error('unexpected health')},
    async probe(){probeCalls++;if(failReadback)readFails=true;if(probeFails)throw Error('measurement failure');return {alpha:23}},
  }
  const service=new VpnService(port),signal=new AbortController().signal
  const before=await service.read(signal)
  assert.equal(before.controls.select,false);assert.equal(before.controls.ai.canDisable,true)
  assert.deepEqual(before.aiSelection.candidates,['alpha','beta'])
  await assert.rejects(service.select('alpha',signal))
  await assert.rejects(service.selectAi('local',signal))
  assert.equal((await service.selectAi('beta',signal)).aiSelection.selected,'beta')
  assert.equal((await service.aiPower(false,signal)).controls.ai.selected,false)
  assert.deepEqual(calls,['ai:beta','route:false'])
  await assert.rejects(service.probe(signal),/Массовый пинг требует независимой ручной группы/)
  assert.equal(probeCalls,0)
  facts={...facts,manualAvailable:true,activeProxy:'alpha',providers:[{id:'p',name:'p',kind:'subscription',nodes:[{name:'alpha',type:'Vless',delay:23}]}]}
  probeFails=true
  const failed=await service.probe(signal)
  assert.equal(failed.kind,'measurement_failed');assert.equal(failed.state.controls.ai.selected,false)
  readFails=true
  await assert.rejects(service.probe(signal),/read failure/)
  readFails=false
  probeFails=false;failReadback=true
  await assert.rejects(service.probe(signal),/read failure/)
  readFails=false;failReadback=false
  const result=await service.probe(signal)
  assert.equal(result.kind,'measured')
  if(result.kind==='measured'){assert.equal(result.delays.alpha,23);assert.equal(result.state.controls.ai.selected,false)}
  assert.deepEqual(calls,['ai:beta','route:false'])
})
