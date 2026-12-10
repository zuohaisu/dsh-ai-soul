// DSH Web loads client entries as factories and supplies its own React instance.
window.__ModuleLoader__.load({
  id: 'dsh-ai-soul',
  factory(require) {
    const { createElement, useEffect, useState } = require('react')
    const slot = 'conversation.session.header.utilities'
    const COLORS = { bound: '#2ea043', pending: '#d29922', failed: '#f85149', stale: '#8b949e', unbound: '#8b949e' }
    const TITLES = { bound: '已绑定', pending: '确认中', failed: '捕获失败', stale: '绑定未确认', unbound: '未绑定' }
    const shown = value => value === null || value === undefined ? '—' : value

    function Status({ sessionId }) {
      const [status, setStatus] = useState(null)
      const [open, setOpen] = useState(false)
      useEffect(() => {
        const lifetime = new AbortController()
        let timer
        async function refresh() {
          let next = null
          let available = true
          try {
            const query = new URLSearchParams({ sessionId })
            const response = await fetch(`api/ai-soul.status?${query}`, {
              credentials: 'same-origin', cache: 'no-store', redirect: 'error',
              signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(4000)]),
            })
            available = response.status !== 404
            if (response.ok) {
              const result = await response.json()
              if (typeof result?.status === 'string') next = result
            }
          } catch { /* A failed or timed-out read clears the current status. */ }
          if (lifetime.signal.aborted) return
          setStatus(next)
          if (available) timer = setTimeout(refresh, next?.status === 'bound' ? 4000 : 1200)
        }
        void refresh()
        return () => {
          lifetime.abort()
          clearTimeout(timer)
        }
      }, [sessionId])
      if (!status || status.status === 'unavailable') return null
      const name = typeof status.name === 'string' ? status.name : null
      const text = TITLES[status.status] ?? status.status
      const rows = [
        ['个体', shown(status.individualId)],
        ['Revision', shown(status.revision)],
        ['已捕获至', status.capturedThrough === null || status.capturedThrough === undefined ? '—' : `#${status.capturedThrough}`],
        ['绑定代数', shown(status.generation)],
        ...(status.failure ? [['最近失败', status.failure]] : []),
      ]
      return createElement('span', {
        'data-ai-soul-status': status.status,
        onMouseEnter: () => setOpen(true),
        onMouseLeave: () => setOpen(false),
        style: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '0.35em',
          fontSize: '0.8em', opacity: 0.72, maxWidth: '16em' },
      },
      createElement('span', {
        'aria-hidden': 'true', title: text,
        style: { display: 'inline-block', width: '0.55em', height: '0.55em', borderRadius: '50%',
          background: COLORS[status.status] ?? COLORS.stale, flex: 'none' },
      }),
      createElement('span', {
        title: text, 'data-ai-soul-individual': name ?? status.individualId ?? '',
        style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, name ?? status.individualId ?? text),
      open ? createElement('span', {
        'data-ai-soul-popover': '', role: 'status',
        style: { position: 'absolute', top: '100%', right: 0, zIndex: 10, marginTop: '4px',
          padding: '0.5em 0.75em', borderRadius: '6px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
          background: 'var(--dsw-alias-bg-elevated, #1f2328)', border: '1px solid var(--dsw-alias-separator, #30363d)',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)' },
      }, rows.map(([key, value]) => createElement('span', { key, style: { display: 'block' } }, `${key}: ${value}`))) : null)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: 'ai-soul-individual' },
          ({ sessionId }) => sessionId ? createElement(Status, { key: sessionId, sessionId }) : null))
      },
    }
  },
})
