// DSH Web loads client entries as factories and supplies its own React instance.
window.__ModuleLoader__.load({
  id: 'dsh-ai-soul',
  factory(require) {
    const { createElement, useEffect, useState } = require('react')
    const slot = 'conversation.session.header.utilities'
    const FACE = { all: 'unset', cursor: 'pointer', fontSize: '0.8em', opacity: 0.72,
      maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

    function Label({ sessionId }) {
      const [name, setName] = useState(null)
      const [open, setOpen] = useState(false)
      const [profile, setProfile] = useState(null)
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

      // Read-only view of the block the model actually received at admission.
      async function toggleProfile() {
        if (open) {
          setOpen(false)
          return
        }
        setOpen(true)
        setProfile(null)
        try {
          const query = new URLSearchParams({ sessionId })
          const response = await fetch(`api/ai-soul.profile?${query}`, {
            credentials: 'same-origin', cache: 'no-store', redirect: 'error',
            signal: AbortSignal.timeout(4000),
          })
          const result = response.ok ? await response.json() : null
          setProfile(result && typeof result === 'object' ? result : { available: false })
        } catch {
          setProfile({ available: false })
        }
      }

      if (!name) return null
      return createElement('span', {
        style: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '0.25em' },
      },
      createElement('button', {
        type: 'button', title: `改名：${name}`, 'data-ai-soul-individual': '', onClick: rename, style: FACE,
      }, name),
      createElement('button', {
        type: 'button', title: '查看 Soul Profile', 'data-ai-soul-profile': '', onClick: toggleProfile,
        style: { all: 'unset', cursor: 'pointer', fontSize: '0.8em', opacity: 0.72, padding: '0 0.2em' },
      }, '⋯'),
      open ? createElement('span', {
        'data-ai-soul-profile-panel': '', role: 'status',
        style: { position: 'absolute', top: '100%', right: 0, zIndex: 10, marginTop: '4px', padding: '0.6em 0.8em',
          maxWidth: 'min(72vw, 640px)', maxHeight: '60vh', overflow: 'auto', textAlign: 'left',
          background: 'var(--dsw-alias-bg-elevated, #1f2328)', border: '1px solid var(--dsw-alias-separator, #30363d)',
          borderRadius: '6px', boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)', fontSize: '12px', lineHeight: 1.5 },
      },
      createElement('span', { style: { display: 'block', marginBottom: '0.4em', opacity: 0.8 } },
        profile?.available === true
          ? `${profile.individualId} · Revision ${profile.revision ?? '—'} · ${profile.capturedAt ?? ''}`
          : '暂无 profile 快照：发送一条消息后再打开'),
      profile?.available === true
        ? createElement('pre', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', font: 'inherit' } }, profile.text)
        : null) : null)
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
