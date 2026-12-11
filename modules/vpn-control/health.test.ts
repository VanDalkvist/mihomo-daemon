import test from 'node:test'
import assert from 'node:assert/strict'
import { MihomoAdapter, VpnService } from './index.ts'
import { MihomoError } from 'mihomo-daemon/contracts'

const names=['🇫🇮 A / test','B']
const signal=AbortSignal.timeout(10000)
function fixture({changed=false,nodeStatus=200,directStatus=200,noSelection=false,configured=false,duplicate=false,malformed=false}={}){
  const requests: string[]=[]
  let reads=0
  const p='provider / 日本語'
  const node=(name:string)=>({name,type:'Vless',history:[{time:'2026-07-30T12:00:00Z',delay:415}]})
  const client={connection:{group:'PROXY',baseUrl:'http://127.0.0.1:9090',secret:''},async request(path:string,_signal:AbortSignal,method='GET'){
    assert.equal(method,'GET');requests.push(path)
    if(path==='/configs')return {mode:'rule',tun:{enable:true}}
    if(path==='/proxies'){reads++;return {proxies:{PROXY:{type:'Selector',all:names,now:noSelection?null:changed&&reads>1?'B':names[0]},...(configured?{[names[0]]:node(names[0])}:{})}}}
    if(path==='/providers/proxies')return {providers:configured?{}:{[p]:{name:'demo',vehicleType:'HTTP',proxies:names.map(node)},...(duplicate?{other:{vehicleType:'HTTP',proxies:[node(names[0])]}}:{})}}
    const answer=(status:number,delay:number)=>{if(status!==200)throw new MihomoError('api','fixture HTTP failure',{status});return malformed&&delay===415?{}:{delay}}
    if(path.startsWith('/proxies/DIRECT/delay?'))return answer(directStatus,12)
    if(path.startsWith('/providers/proxies/'+encodeURIComponent(p)+'/'+encodeURIComponent(names[0])+'/healthcheck?'))return answer(nodeStatus,415)
    if(path.startsWith('/proxies/'+encodeURIComponent(names[0])+'/delay?'))return answer(configured?nodeStatus:404,415)
    throw Error('unexpected path')
  }}
  return {service:new VpnService(new MihomoAdapter(client)),requests,p}
}
test('upstream split namespace: provider node is absent from ordinary proxies, provider healthcheck succeeds',async()=>{
  const f=fixture();const result=await f.service.health(signal)
  assert.deepEqual(result.health,{selected:names[0],delay:415,node:'ok',direct:'ok'})
  assert.equal(result.state.providers[0].nodes[0].measuredAt,Date.parse('2026-07-30T12:00:00Z'))
  assert.ok(f.requests.includes('/providers/proxies/'+encodeURIComponent(f.p)+'/'+encodeURIComponent(names[0])+'/healthcheck?timeout=3000&url='+encodeURIComponent('https://www.gstatic.com/generate_204')+'&expected=204'))
  assert.ok(!f.requests.some(p=>p.startsWith('/proxies/'+encodeURIComponent(names[0])+'/delay?')))
  assert.equal(f.requests.filter(p=>p==='/proxies').length,2)
  const configured=fixture({configured:true});assert.equal((await configured.service.health(signal)).health.delay,415)
  assert.ok(configured.requests.some(p=>p.startsWith('/proxies/'+encodeURIComponent(names[0])+'/delay?')))
})
test('actual native test statuses 503/504 vs endpoint 404, direct independent, selection readback',async()=>{
  assert.deepEqual((await fixture({nodeStatus:503}).service.health(signal)).health,{selected:names[0],delay:null,node:'failed',direct:'ok',nodeReason:'test'})
  assert.deepEqual((await fixture({nodeStatus:404}).service.health(signal)).health,{selected:names[0],delay:null,node:'unknown',direct:'ok',nodeReason:'endpoint'})
  assert.deepEqual((await fixture({directStatus:504}).service.health(signal)).health,{selected:names[0],delay:415,node:'ok',direct:'failed',directReason:'test'})
  assert.deepEqual((await fixture({changed:true}).service.health(signal)).health,{selected:'B',delay:null,node:'unknown',direct:'ok'})
  const f=fixture({noSelection:true});assert.deepEqual((await f.service.health(signal)).health,{selected:null,delay:null,node:'unknown',direct:'ok'})
  const ambiguous=fixture({duplicate:true});assert.equal((await ambiguous.service.health(signal)).health.nodeReason,'ambiguous')
  assert.ok(!ambiguous.requests.some(p=>p.includes('/healthcheck?')))
})

test('malformed successful response cannot be interpreted as a confirmed failed network test',async()=>{
  assert.deepEqual((await fixture({malformed:true}).service.health(signal)).health,{selected:names[0],delay:null,node:'unknown',direct:'ok',nodeReason:'invalid'})
})
