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

      // The Runtime owns the name; this control only forwards the owner's input.
      async function rename() {
        if (typeof window.prompt !== 'function') return
        const answer = window.prompt('个体名称', typeof name === 'string' ? name : '')
        if (answer === null) return
        const next = answer.trim()
        if (next === '' || next === name) return
        try {
          const response = await fetch('api/ai-soul.rename', {
            method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, name: next }),
          })
          const result = await response.json().catch(() => null)
          if (response.ok && result?.status === 'renamed' && typeof result.name === 'string') {
            setName(result.name)
            return
          }
          if (typeof window.alert === 'function') window.alert(result?.message ?? '改名失败')
        } catch {
          if (typeof window.alert === 'function') window.alert('改名失败')
        }
      }

      return name ? createElement('button', {
        type: 'button', title: `改名：${name}`, 'data-ai-soul-individual': '', onClick: rename,
        style: { all: 'unset', cursor: 'pointer', fontSize: '0.8em', opacity: 0.72,
          maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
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
