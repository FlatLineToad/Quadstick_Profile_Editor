// An app context (store + demo platform) with `n` info lines in the log.
import { createDemo } from '@/api/demo'
import { createAppContext } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'

export function contextWithLog(n: number): ReturnType<typeof createAppContext> & { source: ReturnType<typeof createTelemetrySource> } {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const ctx = createAppContext(platform, source)
  ctx.store.setState({
    log: Array.from({ length: n }, (_, i) => ({ id: i + 1, time: '10:00:00', level: 'info', text: `line ${i + 1}` })),
  })
  return { ...ctx, source }
}
