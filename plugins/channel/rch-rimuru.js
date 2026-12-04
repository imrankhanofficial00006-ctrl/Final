// cr: Abdul MD
// Rimuru MD ka react channel (.rch/.reactch/.frch/.fakerch/.fakereactch — paanchon files ek jaisi thin) → yahan sirf .rimurch
// Premium only | 10 second cooldown | API: api-faa.my.id (key ki zaroorat nahi)
'use strict'
const axios = require('axios')

const COOLDOWN_MS = 10000
const last = new Map()

module.exports = {
  name: 'rch-rimuru',
  command: ['rimurch'],
  category: 'channel',
  emoji: '👑',
  desc: 'Channel post par react bhejein (Rimuru, premium)',
  usage: '<link_post> <emoji>',
  run: async ({ reply, react, args, prefix, command, sender, isOwner, isPremium }) => {
    const p = prefix || '.'
    if (!isOwner && !isPremium) return reply('👑 Ye feature sirf *Premium* users ke liye hai.')

    if (!args || args.length < 2) {
      return reply(
        `⚠️ *Format ghalat!*\n\n📋 *Istemal:*\n\`${p}${command} <link_post> <emoji>\`\n\n📌 *Misaal:*\n` +
        `\`${p}${command} https://whatsapp.com/channel/XXXX/123 😂\`\n\`${p}${command} https://whatsapp.com/channel/XXXX/123 😂😱🔥\``
      )
    }
    const link = args[0]
    const emoji = args.slice(1).join('')
    if (!link.includes('whatsapp.com/channel')) return reply('❌ *Link valid nahi*\n\n> Link WhatsApp channel ka hona chahiye!')
    if (!emoji) return reply('❌ *Emoji khali hai*\n\n> React ke liye emoji likhein!')

    if (!isOwner) {
      const wait = COOLDOWN_MS - (Date.now() - (last.get(sender) || 0))
      if (wait > 0) return reply(`⏳ ${Math.ceil(wait / 1000)} second ruk kar dobara try karein.`)
      last.set(sender, Date.now())
    }

    react?.('⏳')
    try {
      const { data } = await axios.get('https://api-faa.my.id/faa/react-channel', {
        params: { url: link, react: emoji }, timeout: 30000
      })
      if (!data?.status) throw new Error(data?.message || 'Reaction nahi bheji ja saki')
      react?.('✅')
      return reply(
        `✅ *React bhej diya!*\n\n╭┈┈⬡「 📋 *Tafseel* 」\n` +
        `┃ 🔗 Target: \`${data.info?.destination || link}\`\n` +
        `┃ 🎭 Emoji: ${data.info?.reaction_used?.replace(/,/g, ' ') || emoji.replace(/,/g, ' ')}\n╰┈┈⬡`
      )
    } catch (e) {
      react?.('❌')
      last.delete(sender)
      const why = String(e?.response?.data?.message || e?.message || e)
      return reply(`❌ *React nahi bheja ja saka*\n\n> ${/limit/i.test(why) ? 'Limit RCH khatam, kal dobara try karein.' : why}`)
    }
  }
}
