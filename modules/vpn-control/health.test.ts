import test from 'node:test'
import assert from 'node:assert/strict'
import { MihomoAdapter, VpnService } from './index.ts'

const names=['🇫🇮 A / test','B']
const signal=AbortSignal.timeout(10000)
function fixture({changed=false,failNode=false,failDirect=false,noSelection=false}={}){
  const requests: string[]=[]
  let reads=0
  const client={connection:{group:'PROXY',baseUrl:'http://127.0.0.1:9090',secret:''},async request(path:string,_signal:AbortSignal,method='GET'){
    assert.equal(method,'GET');requests.push(path)
    if(path==='/configs')return {mode:'rule',tun:{enable:true}}
    if(path==='/proxies'){reads++;return {proxies:{PROXY:{type:'Selector',all:names,now:noSelection?null:changed&&reads>1?'B':names[0]}}}}
    if(path==='/providers/proxies')return {providers:{p:{name:'demo',vehicleType:'HTTP',proxies:names.map(name=>({name,type:'Vless'}))}}}
    if(path.startsWith('/proxies/DIRECT/delay?')){if(failDirect)throw Error('direct failure');return {delay:12}}
    if(path.startsWith('/proxies/'+encodeURIComponent(names[0])+'/delay?')){if(failNode)throw Error('node failure');return {delay:123}}
    throw Error('unexpected path')
  }}
  return {service:new VpnService(new MihomoAdapter(client)),requests}
}
test('health probes only selected node and DIRECT, using exact encoded path and readback',async()=>{
  const f=fixture();const result=await f.service.health(signal)
  assert.deepEqual(result.health,{selected:names[0],delay:123,node:'ok',direct:'ok'})
  assert.equal(f.requests.filter(p=>p.includes('/delay?')).length,2)
  assert.ok(f.requests.includes('/proxies/'+encodeURIComponent(names[0])+'/delay?timeout=3000&url='+encodeURIComponent('https://www.gstatic.com/generate_204')+'&expected=204'))
  assert.equal(f.requests.filter(p=>p==='/proxies').length,2)
})
test('selected node and direct failures are independent; changed selection invalidates old measurement',async()=>{
  assert.deepEqual((await fixture({failNode:true}).service.health(signal)).health,{selected:names[0],delay:null,node:'failed',direct:'ok'})
  assert.deepEqual((await fixture({failDirect:true}).service.health(signal)).health,{selected:names[0],delay:123,node:'ok',direct:'failed'})
  assert.deepEqual((await fixture({changed:true}).service.health(signal)).health,{selected:'B',delay:null,node:'unknown',direct:'ok'})
  const f=fixture({noSelection:true});assert.deepEqual((await f.service.health(signal)).health,{selected:null,delay:null,node:'unknown',direct:'ok'})
  assert.equal(f.requests.filter(p=>p.includes('/delay?')).length,1)
})
