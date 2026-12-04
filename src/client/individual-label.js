// DSH Web loads client entries as factories and supplies its own React instance.
window.__ModuleLoader__.load({
  id: 'dsh-ai-soul',
  factory(require) {
    const { createElement, useEffect, useState } = require('react')
    const slot = 'conversation.session.header.utilities'

    function Label({ sessionId }) {
      const [name, setName] = useState(null)
      useEffect(() => {
        const lifetime = new AbortController()
        let timer
        async function refresh() {
          let nextName = null
          let available = true
          try {
            const query = new URLSearchParams({ sessionId })
            const response = await fetch(`api/ai-soul.individual-label?${query}`, {
              credentials: 'same-origin', cache: 'no-store', redirect: 'error',
              signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(4000)]),
            })
            available = response.status !== 404
            if (response.ok) {
              const result = await response.json()
              if (typeof result?.name === 'string') nextName = result.name
            }
          } catch { /* A failed or timed-out read clears the current label. */ }
          if (lifetime.signal.aborted) return
          setName(nextName)
          if (available) timer = setTimeout(refresh, nextName ? 4000 : 1200)
        }
        void refresh()
        return () => {
          lifetime.abort()
          clearTimeout(timer)
        }
      }, [sessionId])
      return name ? createElement('span', {
        title: name, 'data-ai-soul-individual': '',
        style: { fontSize: '0.8em', opacity: 0.72, maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, name) : null
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: 'ai-soul-individual' },
          ({ sessionId }) => sessionId ? createElement(Label, { key: sessionId, sessionId }) : null))
      },
    }
  },
})
