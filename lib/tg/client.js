// cr: Abdul MD
// lib/tg/client.js — Chhota Telegram Bot API client (koi extra package nahi, Node fetch)
'use strict'

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))

function createClient(token, base = process.env.TELEGRAM_API_URL || 'https://api.telegram.org') {
  const scrub = (s) => String(s || '').split(token).join('<token>')

  async function call(method, params = {}, { timeout = 30000, file } = {}) {
    let init
    if (file) {
      const form = new FormData()
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
      }
      form.append(file.field, new Blob([file.buffer], { type: file.type || 'application/octet-stream' }), file.name)
      init = { method: 'POST', body: form }
    } else {
      init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) }
    }
    let data
    try {
      const res = await fetch(`${base.replace(/\/+$/, '')}/bot${token}/${method}`, { ...init, signal: AbortSignal.timeout(timeout) })
      data = await res.json()
    } catch (e) {
      throw Object.assign(new Error(scrub(`${method}: ${e.message}`)), { code: 0 })
    }
    if (!data.ok) throw Object.assign(new Error(scrub(`${method}: ${data.description}`)), { code: data.error_code, retryAfter: data.parameters?.retry_after })
    return data.result
  }

  const send = (chatId, html, extra = {}) =>
    call('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra })

  async function download(fileId, maxBytes) {
    const info = await call('getFile', { file_id: fileId })
    try {
      const res = await fetch(`${base.replace(/\/+$/, '')}/file/bot${token}/${info.file_path}`, { signal: AbortSignal.timeout(120000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > maxBytes) throw new Error('file bohot badi hai')
      return buf
    } catch (e) {
      throw new Error(scrub(`File download nakaam: ${e.message}`))
    }
  }

  return { call, send, download }
}

module.exports = { createClient, esc }
