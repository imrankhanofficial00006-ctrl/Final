// cr: Abdul MD
// Furina ka .reactch (Kaze/Anzz + Supabase flow) → yahan .furirch
// Emoji alag alag ya comma se likh sakte hain: 😂,❤️,🔥  ya  😂❤️🔥 | cooldown 60 second
// Pehle seedhi HTTP se try hota hai; nakaam ho aur puppeteer installed ho to browser se dobara try karta hai.
'use strict'
const axios = require('axios')
const crypto = require('crypto')

const FRONTEND_URL = 'https://kaze-reaction-wa.netlify.app'
const SUPABASE_RPC = 'https://efxbkdfimlyfbuugyykf.supabase.co/rest/v1/rpc/register_username'
const HANDSHAKE_API = 'https://anzzmodsofficial.edgeone.dev/api/v1/handshake'
const REACT_API = 'https://anzzmodsofficial.edgeone.dev/api/v1/react'
const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
const COOLDOWN_MS = 60000
const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\u200D\p{Extended_Pictographic})*/gu
const last = new Map()

const keys = () => ({
  anzz: global.rchKeys?.furinaAnzz || '',
  supa: global.rchKeys?.furinaSupabase || ''
})

function parseEmojis(raw) {
  const found = String(raw || '').match(EMOJI_RE)
  if (found && found.length) return found
  return String(raw || '').replace(/,/g, ' ').split(/\s+/).filter(Boolean)
}

async function viaHttp(url, reactions, clientId, username) {
  const { anzz, supa } = keys()
  const base = { 'User-Agent': UA, Origin: FRONTEND_URL, Referer: FRONTEND_URL + '/', 'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8' }
  const opt = { timeout: 30000 }

  const s1 = await axios.post(SUPABASE_RPC, { p_client_id: clientId, p_username: username }, {
    ...opt, headers: { ...base, Apikey: supa, Authorization: `Bearer ${supa}`, 'Content-Type': 'application/json', 'X-Client-Info': 'supabase-js/2.112.4; runtime=web' }
  })
  if (!s1.data?.success) throw new Error('Pehchaan register nahi ho saki')

  const s2 = await axios.post(HANDSHAKE_API, { client_id: clientId }, {
    ...opt, headers: { ...base, 'X-Api-Key': anzz, 'Content-Type': 'application/json' }
  })
  if (!s2.data?.ok || !s2.data?.token) throw new Error('Handshake token nahi mila')

  const s3 = await axios.post(REACT_API, { url, reactions }, {
    ...opt, headers: { ...base, 'X-Api-Key': anzz, 'X-Handshake-Token': s2.data.token, 'Content-Type': 'application/json' }
  })
  if (!s3.data?.ok || !s3.data?.data?.success) throw new Error('API ne reaction reject kar di')
}

async function viaBrowser(url, reactions, clientId, username) {
  let addExtra, Stealth, puppeteerBase
  try {
    ;({ addExtra } = require('puppeteer-extra'))
    Stealth = require('puppeteer-extra-plugin-stealth')
    puppeteerBase = require('puppeteer')
  } catch { throw new Error('puppeteer installed nahi hai (sirf HTTP try hui)') }
  const { anzz, supa } = keys()
  const puppeteer = addExtra(puppeteerBase)
  puppeteer.use(Stealth())
  let browser
  try {
    browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled', '--disable-gpu', '--disable-dev-shm-usage'] })
    const page = await browser.newPage()
    await page.setViewport({ width: 390, height: 844 })
    await page.setUserAgent(UA)
    await page.goto(FRONTEND_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
    const post = (u, headers, body) => page.evaluate(async (u, headers, body) => {
      const r = await fetch(u, { method: 'POST', headers, body: JSON.stringify(body) })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return r.json()
    }, u, headers, body)
    const s1 = await post(SUPABASE_RPC, { Apikey: supa, Authorization: `Bearer ${supa}`, 'Content-Type': 'application/json', 'X-Client-Info': 'supabase-js/2.112.4; runtime=web' }, { p_client_id: clientId, p_username: username })
    if (!s1.success) throw new Error('Pehchaan register nahi ho saki')
    const s2 = await post(HANDSHAKE_API, { 'X-Api-Key': anzz, 'Content-Type': 'application/json' }, { client_id: clientId })
    if (!s2.ok || !s2.token) throw new Error('Handshake token nahi mila')
    const s3 = await post(REACT_API, { 'X-Api-Key': anzz, 'X-Handshake-Token': s2.token, 'Content-Type': 'application/json' }, { url, reactions })
    if (!s3.ok || !s3.data?.success) throw new Error('API ne reaction reject kar di')
  } finally {
    if (browser) await browser.close().catch(() => {})
  }
}

module.exports = {
  name: 'rch-furina',
  command: ['furirch'],
  category: 'channel',
  emoji: '🎭',
  desc: 'Channel post par VIP reaction bhejein (Furina / Kaze flow)',
  usage: '<channel_url> <emoji1,emoji2,...>',
  run: async ({ reply, react, args, prefix, command, sender, isOwner }) => {
    const p = prefix || '.'
    if (!args || !args[0]) {
      return reply(
        `╭━━━〔 🎭 FURINA REACTION 〕━━━⬣\n┣ 💡 *Istemal:*\n┣ *${p}${command} <URL_Channel> <Emoji>*\n┣\n` +
        `┣ 📌 *Misaal:*\n┣ *${p}${command} https://whatsapp.com/channel/xxx/123 😂,❤️,🔥*\n┣\n┣ _Note: ek se zyada emoji comma se alag karein._\n╰━━━━━━━━━━━━━━━━━━━━━━━⬣`
      )
    }
    const url = args[0]
    if (!/whatsapp\.com\/channel\//i.test(url)) return reply('❌ URL WhatsApp Channel post ka hona chahiye.')
    const reactions = parseEmojis(args.slice(1).join(' ') || '😂')
    if (!reactions.length) return reply('❌ Emoji nahi mila. Misaal: 😂,❤️,🔥')

    if (!isOwner) {
      const wait = COOLDOWN_MS - (Date.now() - (last.get(sender) || 0))
      if (wait > 0) return reply(`⏳ *System masroof hai!*\nNayi reaction se pehle *${Math.ceil(wait / 1000)} second* ruk jayein.`)
      last.set(sender, Date.now())
    }

    react?.('⏳')
    const username = `usr_${crypto.randomBytes(6).toString('hex')}`
    const clientId = `zr_${crypto.randomBytes(10).toString('hex')}`
    try {
      let errHttp = null
      try { await viaHttp(url, reactions, clientId, username) } catch (e) { errHttp = e }
      if (errHttp) {
        try { await viaBrowser(url, reactions, clientId, username) }
        catch (e2) { throw new Error(`HTTP: ${errHttp.response?.status ? 'HTTP ' + errHttp.response.status + ' ' : ''}${errHttp.message} | Browser: ${e2.message}`) }
      }
      react?.('✅')
      return reply(`╭━━━〔 ✅ REACTION KAMYAB 〕━━━⬣\n┣ 🔗 *Target:* ${url.substring(0, 40)}...\n┣ 🎭 *Emoji bheje:* ${reactions.join(' ')}\n┣ 🤖 *ID:* ${username}\n╰━━━━━━━━━━━━━━━━━━━━━━━⬣`)
    } catch (e) {
      react?.('❌')
      last.delete(sender)
      return reply(`❌ *REACTION NAKAAM*\n\n*Log:* ${e.message}`)
    }
  }
}
