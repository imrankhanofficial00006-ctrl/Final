// cr: Abdul MD
// Haimiya ka rch-2 (Xrina API) → yahan .haimirch3
// Key: global.apiKeys.xrina / global.rchKeys.xrina (settings.js)
'use strict'
const axios = require('axios')

module.exports = {
  name: 'rch-haimiya3',
  command: ['haimirch3'],
  category: 'channel',
  emoji: '📢',
  desc: 'Channel post par react bhejein (Xrina API)',
  usage: '<channel_post_url> [emoji]',
  run: async ({ reply, react, text, prefix, command }) => {
    const p = prefix || '.'
    const args = String(text || '').trim().split(/\s+/).filter(Boolean)
    if (!args.length) return reply(`📌 *Istemal:*\n${p}${command} https://whatsapp.com/channel/0029Vb7JOvhEwEjnQgO8Ui3d/489 👍`)
    const url = args[0]
    const reaction = args[1] || '👍'
    if (!/whatsapp\.com\/channel\//i.test(url)) return reply('❌ URL WhatsApp Channel post ka hona chahiye.')
    const apikey = (global.apiKeys && global.apiKeys.xrina) || (global.rchKeys && global.rchKeys.xrina) || ''
    react?.('⏳')
    try {
      const { data: json } = await axios.get('https://apiii-xrina.vercel.app/tools/rch', {
        params: { url, reaction, apikey }, timeout: 30000
      })
      if (!json || !json.status) throw new Error(json?.message || 'Reaction nahi bheji ja saki.')
      const d = json.data || {}
      react?.('✅')
      return reply(`✅ *Reaction bhej di gayi!*\n\n💬 Reaction : ${d.reaction?.join(' ') || reaction}\n📢 Channel : WhatsApp Channel\n📝 Status : ${d.message || 'Channel post par react ho gaya'}`)
    } catch (e) {
      react?.('❌')
      const why = e?.response?.data?.message || e?.message || e
      return reply(`❌ *Reaction nakaam:*\n${why}${apikey ? '' : '\n\nℹ️ Xrina key khali hai — settings.js mein global.xrinakey bharein.'}`)
    }
  }
}
