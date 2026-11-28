import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { loadHostConfig } from './config'
import { createGlanceWireApp } from './bridge/g2-bridge'

const log = (message: string, meta?: Record<string, unknown>): void => {
  console.log(JSON.stringify({ t: new Date().toISOString(), app: 'glancewire-g2', message, ...(meta ?? {}) }))
}

const boot = async (): Promise<void> => {
  const bridge = await waitForEvenAppBridge()
  let config = null
  try {
    config = await loadHostConfig()
  } catch (error) {
    log('pairing failed', { err: String(error).slice(0, 160) })
  }
  const app = createGlanceWireApp(bridge, config)
  await app.start()
}

void boot().catch((error) => {
  log('boot failed', { err: String(error).slice(0, 200) })
})
