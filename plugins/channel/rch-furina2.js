// cr: Abdul MD
// Furina ka lib/reactchannel.js (react.whyux-xec.my.id, x-api-key) → yahan .furirch2
// Keys: global.rchKeys.furinaWhyux (settings.js) — ek key fail ho to agli try hoti hai
'use strict'
const axios = require('axios')

const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\u200D\p{Extended_Pictographic})*/gu

module.exports = {
  name: 'rch-furina2',
  command: ['furirch2'],
  category: 'channel',
  emoji: '🎭',
  desc: 'Channel post par react bhejein (Furina API key wala version)',
  usage: '<channel_url> <emoji1> <emoji2> ...',
  run: async ({ reply, react, args, prefix, command, sender }) => {
    const p = prefix || '.'
    if (!args || args.length < 2) {
      return reply(`❌ *Format ghalat!*\n\n📌 *Format:*\n${p}${command} <link> <emoji1> <emoji2> ...\n\n📖 *Misaal:*\n${p}${command} https://whatsapp.com/channel/xxx/123 👍 ❤️ 🔥`)
    }
    const link = args[0]
    if (!/whatsapp\.com\/channel\//i.test(link)) return reply('❌ Link WhatsApp Channel post ka hona chahiye.')
    const rest = args.slice(1).join(' ')
    const found = rest.match(EMOJI_RE)
    const emojiList = found && found.length ? found : rest.replace(/,/g, ' ').split(/\s+/).filter(Boolean)
    if (!emojiList.length) return reply('❌ Emoji nahi mila.')
    const emoji = emojiList.join(',')

    const pool = [...(global.rchKeys?.furinaWhyux || [])].sort(() => Math.random() - 0.5)
    if (!pool.length) pool.push('')

    react?.('⏳')
    let lastErr = 'Unknown error'
    for (const key of pool) {
      try {
        const res = await axios.get('https://react.whyux-xec.my.id/api/rch', {
          params: { link, emoji }, headers: { 'x-api-key': key }, timeout: 30000, validateStatus: () => true
        })
        const json = res.data || {}
        if (json.success) {
          react?.('✅')
          return reply(`✅ *React kamyabi se bhej diya!*\n\n🔗 *Target Channel:*\n${json.link || link}\n\n😄 *Emoji:*\n${String(json.emojis || emoji).replace(/,/g, ' ')}\n\n👤 *Request by:* ${String(sender || '').split('@')[0]}`)
        }
        lastErr = json.details?.message || json.error || json.message || `HTTP ${res.status}`
      } catch (e) {
        lastErr = e.message
      }
    }
    react?.('❌')
    return reply(`❌ *React nahi bheja ja saka!*\n\n📝 *Wajah:* ${lastErr}\n🔑 Keys try ki gayin: ${pool.length}`)
  }
}
