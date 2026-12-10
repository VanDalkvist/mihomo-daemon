import { AI_GATE, AI_NODES, GENERAL_GATE, delay, gateState, gatesReady, mode, node, providers, record, selector, subscriptionNode, text } from './contracts.ts'
import type { Snapshot, VpnPort } from './contracts.ts'
import type { MihomoClient } from 'mihomo-daemon/client'

export class MihomoAdapter implements VpnPort {
  private readonly client: Pick<MihomoClient, 'connection' | 'request'>
  constructor(client: Pick<MihomoClient, 'connection' | 'request'>) { this.client = client }

  async read(signal: AbortSignal): Promise<Snapshot> {
    const group = this.client.connection.group
    const abort = new AbortController()
    const joined = AbortSignal.any([signal, abort.signal])
    try {
      const [version, config, proxies, sources] = await Promise.all([
        this.client.request('/version', joined),
        this.client.request('/configs', joined),
        this.client.request('/proxies', joined),
        this.client.request('/providers/proxies', joined),
      ])
      const selected = selector(proxies, group)
      const list = providers(sources, selected.names)
      const ungrouped = selected.names.filter(name =>
        !list.some(p => p.nodes.some(n => n.name === name)) && !['DIRECT', 'REJECT', 'REJECT-DROP'].includes(name),
      ).flatMap(name => {
        const raw = record(record(proxies).proxies)[name]
        if (!raw || record(raw).all !== undefined) return []
        const candidate = node({ ...record(raw), name })
        return ['dns', 'compatible', 'direct', 'reject', 'reject-drop', 'selector', 'urltest', 'fallback', 'loadbalance', 'relay'].includes(candidate.type.toLowerCase()) ? [] : [candidate]
      })
      if (ungrouped.length) {
        let id = '__configured__'
        while (list.some(provider => provider.id === id)) id += '_'
        list.push({ id, name: 'Другие серверы', kind: 'configured', nodes: ungrouped })
      }
      const currentConfig = record(config)
      const currentMode = mode(currentConfig.mode)
      const tun = currentConfig.tun && typeof currentConfig.tun === 'object' && !Array.isArray(currentConfig.tun) ? record(currentConfig.tun).enable : null
      const currentNode = list.flatMap(p => p.nodes).find(n => n.name === selected.selected)
      const generalGate = gateState(proxies, GENERAL_GATE)
      const aiGate = gateState(proxies, AI_GATE)
      const aiNodes = gateState(proxies, AI_NODES)
      const controlsReady = gatesReady({group, generalGate, aiGate, aiNodes})
      const aiProxy = aiNodes?.selected ?? null
      return {
        issue: null, group, version: text(record(version).version), mode: currentMode,
        enabled: controlsReady && currentMode === 'rule' && generalGate?.selected === 'PROXY' && currentNode !== undefined,
        aiEnabled: controlsReady && currentMode === 'rule' && aiGate?.selected === 'AI-NODES' &&
          aiProxy !== null && Boolean(aiNodes?.options.includes(aiProxy)) && subscriptionNode({providers:list}, aiProxy),
        controlsReady,
        activeProxy: selected.selected, activeDelay: currentNode?.delay ?? null, providers: list,
        generalGate, aiGate, aiNodes, aiProxy,
        tunEnabled: typeof tun === 'boolean' ? tun : null,
      }
    } finally { abort.abort() }
  }

  async select(name: string, signal: AbortSignal): Promise<void> {
    await this.client.request(`/proxies/${encodeURIComponent(this.client.connection.group)}`, signal, 'PUT', { name })
  }

  async setMode(value: 'rule', signal: AbortSignal): Promise<void> {
    await this.client.request('/configs', signal, 'PATCH', { mode: value })
  }

  async setGate(group: typeof GENERAL_GATE | typeof AI_GATE, selected: 'PROXY' | 'DIRECT' | 'REJECT' | 'AI-NODES', signal: AbortSignal): Promise<void> {
    await this.client.request(`/proxies/${encodeURIComponent(group)}`, signal, 'PUT', { name: selected })
  }

  async selectAiNode(name: string, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/AI-NODES', signal, 'PUT', { name })
  }

  async probe(signal: AbortSignal): Promise<Record<string, number | null>> {
    const group = encodeURIComponent(this.client.connection.group)
    const url = encodeURIComponent('https://www.gstatic.com/generate_204')
    const raw = record(await this.client.request(`/group/${group}/delay?timeout=3000&url=${url}`, signal))
    return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, delay(value)]))
  }
}
