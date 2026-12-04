// cr: Abdul MD
// Haimiya kernel ka channel/reactch (sirf Cloud API) → yahan .haimirch4
'use strict'
const axios = require('axios')

module.exports = {
  name: 'rch-haimiya4',
  command: ['haimirch4'],
  category: 'channel',
  emoji: '☁️',
  desc: 'Channel post par 1 react bhejein (Cloud API, key ki zaroorat nahi)',
  usage: '<channel_post_url> [emoji]',
  run: async ({ reply, react, text, prefix, command }) => {
    const p = prefix || '.'
    const args = String(text || '').trim().split(/\s+/).filter(Boolean)
    if (!args.length) return reply(`❌ *Format ghalat!*\n\nMisaal:\n> ${p}${command} https://whatsapp.com/channel/0029Vb7JOvhEwEjnQgO8Ui3d/489 👍`)
    const url = args[0]
    const reaction = args[1] || '👍'
    if (!url.includes('whatsapp.com/channel/')) return reply('❌ URL WhatsApp Channel post ka valid link hona chahiye.')
    react?.('⏳')
    try {
      const { data: json } = await axios.get('https://api-cloud.my.id/tools/rchv2', {
        params: { link: url, emoji: reaction }, timeout: 20000
      })
      if (!json || (!json.status && json.status !== 200 && !json.success)) {
        throw new Error(json?.message || json?.msg || 'Reaction nahi bheji ja saki.')
      }
      react?.('✅')
      return reply(`✅ *Reaction bhej di gayi!*\n\n💬 Reaction : ${reaction}\n📢 Channel : WhatsApp Channel\n📝 Status : Channel post par react ho gaya`)
    } catch (e) {
      react?.('❌')
      return reply('❌ *NAKAAM*\n\n> ' + (e?.response?.data?.message || e?.message || e))
    }
  }
}
