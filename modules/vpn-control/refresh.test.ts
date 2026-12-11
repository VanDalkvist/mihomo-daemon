import test from 'node:test'
import assert from 'node:assert/strict'
import { MihomoAdapter, VpnService } from './index.ts'

test('refresh validates HTTP provider ids, encodes paths, rereads changed membership and records partial outcome', async()=>{
  const calls: {path:string; method:string; timeout?:number}[]=[]
  let updated=false
  const p='HTTP / 日本語'
  const node=(name:string)=>({name,type:'Vless'})
  const client={connection:{group:'PROXY',baseUrl:'http://127.0.0.1:9090',secret:''},async request(path:string,_signal:AbortSignal,method='GET',_body?:unknown,timeout?:number){
    calls.push({path,method,timeout})
    if(method==='PUT'){
      if(path==='/providers/proxies/'+encodeURIComponent(p)){updated=true;return null}
      if(path==='/providers/proxies/empty')throw Error('synthetic timeout')
      throw Error('unexpected write')
    }
    if(path==='/configs')return {mode:'rule',tun:{enable:true}}
    if(path==='/proxies')return {proxies:{PROXY:{type:'Selector',now:'A',all:updated?['A','B']:['A']}}}
    if(path==='/providers/proxies')return {providers:{[p]:{vehicleType:'HTTP',proxies:(updated?['A','B']:['A']).map(node)},empty:{vehicleType:'HTTP',proxies:[]},file:{vehicleType:'File',proxies:[]}}}
    throw Error('unexpected path')
  }}
  const service=new VpnService(new MihomoAdapter(client)), signal=AbortSignal.timeout(10000)
  await assert.rejects(service.refreshSubscriptions('file',signal))
  assert.equal(calls.filter(c=>c.method==='PUT').length,0)
  const result=await service.refreshSubscriptions(null,signal)
  assert.deepEqual(result.outcomes,[{id:p,status:'updated'},{id:'empty',status:'unconfirmed'}])
  assert.deepEqual(result.state?.providers[0].nodes.map(n=>n.name),['A','B'])
  assert.deepEqual(calls.filter(c=>c.method==='PUT'),[{path:'/providers/proxies/'+encodeURIComponent(p),method:'PUT',timeout:20000},{path:'/providers/proxies/empty',method:'PUT',timeout:20000}])
  calls.length=0
  assert.deepEqual((await service.refreshSubscriptions(p,signal)).outcomes,[{id:p,status:'updated'}])
  assert.equal(calls.filter(c=>c.method==='PUT').length,1)
})

test('refresh never replays requests, preserves attempt receipt if readback fails',async()=>{
  let reads=0, writes=0
  const client={connection:{group:'PROXY',baseUrl:'http://127.0.0.1:9090',secret:''},async request(path:string,_signal:AbortSignal,method='GET'){
    if(method==='PUT'){writes++;return null}
    if(path==='/configs'){if(++reads>1)throw Error('readback unavailable');return {mode:'rule',tun:{enable:true}}}
    if(path==='/proxies')return {proxies:{PROXY:{type:'Selector',now:'A',all:['A']}}}
    if(path==='/providers/proxies')return {providers:{demo:{vehicleType:'HTTP',proxies:[{name:'A',type:'Vless'}]}}}
    throw Error('unexpected path')
  }}
  const service=new VpnService(new MihomoAdapter(client))
  assert.deepEqual(await service.refreshSubscriptions(null,AbortSignal.timeout(10000)),{state:null,outcomes:[{id:'demo',status:'updated'}]})
  assert.equal(writes,1)
})
