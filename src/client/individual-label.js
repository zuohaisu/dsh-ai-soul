// DSH Web loads client entries as factories and supplies its own React instance.
window.__ModuleLoader__.load({
  id: 'dsh-ai-soul',
  factory(require) {
    const { createElement, useEffect, useRef, useState } = require('react')
    const slot = 'conversation.session.header.utilities'
    const COLORS = { bound: '#2ea043', pending: '#d29922', failed: '#f85149', unbound: '#8b949e' }
    const TITLES = { bound: '已绑定', pending: '确认中', failed: '捕获失败', unbound: '未绑定' }
    const FETCH = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' }
    const FACE = { all: 'unset', cursor: 'pointer', fontSize: '0.8em', opacity: 0.72,
      maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

    function Label({ sessionId }) {
      const [status, setStatus] = useState(null)
      const [hovered, setHovered] = useState(false)
      const [open, setOpen] = useState(false)
      const [profile, setProfile] = useState(null)
      const session = useRef(null)
      const name = typeof status?.name === 'string' ? status.name : null
      useEffect(() => {
        const lifetime = new AbortController()
        const current = { binding: null, profileRead: null }
        session.current = current
        let timer
        async function refresh() {
          let next = null
          let available = true
          const nameVersion = current.binding?.nameVersion
          try {
            const response = await fetch(`api/ai-soul.status?${new URLSearchParams({ sessionId })}`, {
              ...FETCH,
              signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(4000)]),
            })
            available = response.status !== 404
            if (response.ok) {
              const result = await response.json()
              if (Object.hasOwn(TITLES, result?.status)) next = result
            }
          } catch { /* Unconfirmed status clears the header. */ }
          if (lifetime.signal.aborted) return
          const key = typeof next?.individualId === 'string' && typeof next.name === 'string'
            ? JSON.stringify([next.individualId, next.generation]) : null
          if (key !== (current.binding?.key ?? null)) {
            current.binding?.lifetime.abort()
            current.profileRead?.abort()
            current.profileRead = null
            current.binding = key ? { key, lifetime: new AbortController(), nameVersion: 0 } : null
            setOpen(false)
            setProfile(null)
            setHovered(false)
          } else if (!next || next.status === 'unbound') setHovered(false)
          const renamedWhileReading = key && nameVersion !== undefined && current.binding.nameVersion !== nameVersion
          if (renamedWhileReading) setStatus(previous => ({ ...next, name: previous?.name ?? next.name }))
          else setStatus(next)
          if (available) timer = setTimeout(refresh, next?.status === 'bound' ? 4000 : 1200)
        }
        void refresh()
        return () => {
          lifetime.abort()
          current.binding?.lifetime.abort()
          current.profileRead?.abort()
          session.current = null
          clearTimeout(timer)
        }
      }, [sessionId])

      // The Runtime owns the name; this control only forwards the owner's input.
      async function rename() {
        const binding = session.current?.binding
        if (!binding || typeof window.prompt !== 'function') return
        const answer = window.prompt('个体名称', typeof name === 'string' ? name : '')
        if (answer === null) return
        const next = answer.trim()
        if (next === '' || next === name) return
        try {
          const response = await fetch('api/ai-soul.rename', {
            ...FETCH, method: 'POST', signal: AbortSignal.any([binding.lifetime.signal, AbortSignal.timeout(4000)]),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, name: next }),
          })
          const result = await response.json().catch(() => null)
          if (binding.lifetime.signal.aborted) return
          if (response.ok && result?.status === 'renamed' && typeof result.name === 'string') {
            binding.nameVersion++
            setStatus(previous => previous && { ...previous, name: result.name })
            return
          }
          if (typeof window.alert === 'function') window.alert(result?.message ?? '改名失败')
        } catch {
          if (!binding.lifetime.signal.aborted && typeof window.alert === 'function') window.alert('改名失败')
        }
      }

      // Read-only view of the block the model actually received at admission.
      async function toggleProfile() {
        const current = session.current
        const binding = current?.binding
        if (!binding) return
        current.profileRead?.abort()
        if (open) {
          setOpen(false)
          setProfile(null)
          return
        }
        const request = new AbortController()
        current.profileRead = request
        setOpen(true)
        setProfile(null)
        try {
          const query = new URLSearchParams({ sessionId })
          const response = await fetch(`api/ai-soul.profile?${query}`, {
            ...FETCH, signal: AbortSignal.any([binding.lifetime.signal, request.signal, AbortSignal.timeout(4000)]),
          })
          const result = response.ok ? await response.json() : null
          if (!request.signal.aborted && !binding.lifetime.signal.aborted) {
            setProfile(result?.individualId === status.individualId ? result : { available: false })
          }
        } catch {
          if (!request.signal.aborted && !binding.lifetime.signal.aborted) setProfile({ available: false })
        }
      }

      if (!status) return null
      const title = TITLES[status.status]
      const rows = [
        ['个体', status.individualId ?? '—'],
        ['Revision', status.revision ?? '—'],
        ['已捕获至', status.capturedThrough == null ? '—' : `#${status.capturedThrough}`],
        ['绑定代数', status.generation ?? '—'],
        ...(status.failure ? [['最近失败', status.failure]] : []),
      ]
      return createElement('span', {
        'data-ai-soul-status': status.status,
        style: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '0.25em' },
      },
      createElement('span', {
        tabIndex: 0, role: 'img', 'aria-label': title, title,
        onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false),
        onFocus: () => setHovered(true), onBlur: () => setHovered(false),
        style: { width: '0.55em', height: '0.55em', borderRadius: '50%', background: COLORS[status.status], flex: 'none' },
      }),
      hovered && !open ? createElement('span', {
        'data-ai-soul-popover': '', role: 'status',
        style: { position: 'absolute', top: '100%', right: 0, zIndex: 10, marginTop: '4px', pointerEvents: 'none',
          padding: '0.5em 0.75em', borderRadius: '6px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
          background: 'var(--dsw-alias-bg-elevated, #1f2328)', border: '1px solid var(--dsw-alias-separator, #30363d)' },
      }, rows.map(([key, value]) => createElement('span', { key, style: { display: 'block' } }, `${key}: ${value}`))) : null,
      name ? createElement('button', {
        type: 'button', title: `改名：${name}`, 'data-ai-soul-individual': '', onClick: rename, style: FACE,
      }, name) : null,
      name ? createElement('button', {
        type: 'button', title: '查看 Soul Profile', 'data-ai-soul-profile': '', onClick: toggleProfile,
        style: { all: 'unset', cursor: 'pointer', fontSize: '0.8em', opacity: 0.72, padding: '0 0.2em' },
      }, '⋯') : null,
      name && open ? createElement('span', {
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
