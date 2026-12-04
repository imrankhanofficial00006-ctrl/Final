// cr: Abdul MD
// lib/tg/index.js — Abdul MD Telegram Control Bot: pairing, menu buttons, admin panel, API manager
'use strict'
const crypto = require('crypto')
const config = require('../../config.js')
const { createStore } = require('../store.js')
const subbot = require('../subbot.js')
const apistore = require('../apistore.js')
const updater = require('../updater.js')
const patcher = require('../patcher.js')
const envstore = require('../envstore.js')
const { createClient, esc } = require('./client.js')

const store = createStore('telegram', { owners: [], admins: [], users: {}, pairs: {}, settings: { publicPair: false, maxPerUser: 1 } })
const db = store.data
const save = () => store.flush()

let tg = null
let offset = 0
let running = false
let claimCode = ''
const pending = new Map() // userId -> { step, data, at }
const busy = new Set() // userId jin ki pairing chal rahi hai
const reserved = new Set() // numbers jin ki pairing chal rahi hai
const cool = new Map()
const lastState = new Map()
const PENDING_MS = 5 * 60000
const PER_PAGE = 8

// ---------- Roles ----------
const envOwners = () => String(process.env.TELEGRAM_OWNER_ID || '').split(/[,\s]+/).filter((x) => /^\d+$/.test(x))
const ownerIds = () => [...new Set([...envOwners(), ...db.owners])]
const isOwner = (id) => ownerIds().includes(String(id))
const isAdmin = (id) => isOwner(id) || db.admins.includes(String(id))
const isBanned = (id) => !isAdmin(id) && !!db.users[id]?.banned

function touch(from) {
  const id = String(from.id)
  const isNew = !db.users[id]
  const u = db.users[id] || (db.users[id] = { joinedAt: Date.now(), banned: false })
  u.name = [from.first_name, from.last_name].filter(Boolean).join(' ').slice(0, 60)
  u.username = from.username || ''
  u.lastSeen = Date.now()
  if (isNew) save()
  else store.save()
  return u
}
const label = (id) => {
  const u = db.users[id]
  return u ? `${esc(u.name || 'User')}${u.username ? ' @' + esc(u.username) : ''} <code>${id}</code>` : `<code>${id}</code>`
}

// ---------- Pairs ----------
const statusOf = (phone) => subbot.listSessions().find((s) => s.phone === phone) || null
const icon = (s) => (!s ? '⚪ offline' : s.status === 'connected' ? '🟢 connected' : s.status === 'logging_in' ? '🟡 reconnecting' : '🟠 ' + s.status)

function prunePairs() {
  if (process.uptime() < 90) return // restart ke baad sessions restore hone ka waqt dein
  let changed = false
  for (const [phone, p] of Object.entries(db.pairs)) {
    if (!statusOf(phone) && !reserved.has(phone) && Date.now() - p.at > PENDING_MS) {
      delete db.pairs[phone]
      changed = true
    }
  }
  if (changed) save()
}
const pairsOf = (id) => Object.keys(db.pairs).filter((p) => db.pairs[p].tgId === String(id))
function forgetPair(phone) {
  const p = config.toDigits(phone)
  if (db.pairs[p]) { delete db.pairs[p]; lastState.delete(p); save() }
}

// ---------- Keyboards ----------
const B = {
  pair: '📲 Pair', unpair: '❌ Unpair', list: '📋 Pair List', status: '📊 Status',
  update: '🔄 Update', restart: '♻️ Restart My Bot', apis: '🧩 APIs', support: '🆘 Support',
  help: 'ℹ️ Help', admin: '👑 Admin Panel'
}
// Button colours (Telegram Bot API 9.4+): success = green, danger = red, primary = blue
const GREEN = 'success'
const RED = 'danger'
const BLUE = 'primary'
const MENU_STYLE = { pair: GREEN, unpair: RED, list: BLUE, status: BLUE, update: GREEN, restart: RED, apis: BLUE, support: GREEN, help: BLUE, admin: RED }
function mainKeyboard(id) {
  const rows = [['pair', 'unpair'], ['list', 'status'], ['update', 'restart'], ['apis', 'support'], isAdmin(id) ? ['help', 'admin'] : ['help']]
  return { keyboard: rows.map((r) => r.map((k) => ({ text: B[k], style: MENU_STYLE[k] }))), resize_keyboard: true, is_persistent: true }
}
const RED_ACTIONS = /^(envdel|envdel!|cancel|un|un!|rs!|reboot!|rbask|rb!|deladm|ban|del|del!)(:|$)|^(confirm:reboot|ask:(ban|deladmin|delapi)|pick:(ban|deladmin|delapi))/
const GREEN_ACTIONS = /^(envsave!|gate|zip!|bc!|addapi|addadm|unban|main!|mainnum|prem!|claim|upinfo)(:|$)|^(ask:(envname|envpaste|pair|unban|addadmin|premium|keyname|epname|support)|pick:(unban|addadmin|premium))/
const colorOf = (data) => (RED_ACTIONS.test(data) ? RED : GREEN_ACTIONS.test(data) ? GREEN : BLUE)
const kb = (...rows) => ({ inline_keyboard: rows.filter((r) => r.length) })
const btn = (text, data, style = colorOf(data)) => ({ text, callback_data: data, style })
const cancelKb = () => kb([btn('✖️ Cancel', 'cancel')])

function adminPanel(id) {
  prunePairs()
  const sessions = subbot.listSessions()
  const online = sessions.filter((s) => s.status === 'connected').length
  const apis = apistore.list()
  const text = [
    '👑 <b>ADMIN PANEL</b>',
    `👥 Users: <b>${Object.keys(db.users).length}</b>   🛡 Admins: <b>${db.admins.length}</b>`,
    `📲 Telegram pairs: <b>${Object.keys(db.pairs).length}</b>   🟢 Online bots: <b>${online}</b>`,
    `🧩 API keys: <b>${apis.keys.length}</b>   🌐 Custom APIs: <b>${apis.endpoints.length}</b>`,
    `🌍 Public pairing: <b>${db.settings.publicPair ? 'ON' : 'OFF'}</b>   🔢 Limit/user: <b>${db.settings.maxPerUser}</b>`
  ].join('\n')
  const rows = [
    [btn('👥 Users', 'users:0'), btn('🛡 Admin List', 'admins')],
    [btn('📋 All Pairs', 'pl:0'), btn('🖥 Servers', 'servers')],
    [btn('📣 Broadcast', 'ask:broadcast'), btn('💎 Premium', 'pick:premium')],
    [btn('🚫 Ban', 'pick:ban'), btn('✅ Unban', 'pick:unban')],
    [btn('🧩 API List', 'apis'), btn('🔄 Update', 'update')]
  ]
  if (isOwner(id)) {
    rows.push(
      [btn('➕ Add API', 'addapi'), btn('🗑 Delete API', 'pick:delapi')],
      [btn('➕ Add Admin', 'pick:addadmin'), btn('➖ Remove Admin', 'pick:deladmin')],
      [btn(`🌍 Public Pair: ${db.settings.publicPair ? 'ON' : 'OFF'}`, 'public'), btn('🔢 Set Limit', 'pick:limit')],
      [btn('📱 Pair Main Bot', 'ask:pairmain'), btn('💾 Backup', 'backup')],
      [btn('⚙️ .env Settings', 'env', GREEN)],
      [btn('📦 Upload Update', 'upinfo'), btn('📜 Update History', 'uphist')],
      [btn('⏪ Rollback Update', 'rbask')],
      [btn('♻️ Restart Server', 'confirm:reboot')]
    )
  }
  return { text, reply_markup: kb(...rows) }
}

const PROMPTS = {
  pair: '📲 WhatsApp number country code ke sath bhejein.\nMisaal: <code>923001234567</code>',
  unpair: '❌ Jis number ko unpair karna hai wo bhejein.',
  broadcast: '📣 Broadcast message likhein (tamam Telegram users ko jayega).',
  premium: '💎 Bhejein: <code>number din</code>\nMisaal: <code>923001234567 30</code>',
  ban: '🚫 User ki Telegram ID bhejein.',
  unban: '✅ User ki Telegram ID bhejein.',
  addadmin: '➕ Naye admin ki Telegram ID bhejein (wo pehle bot ko Start kare; ℹ️ Help → 🆔 Meri ID).',
  deladmin: '➖ Hatane wale admin ki ID bhejein.',
  limit: '🔢 Har user kitne numbers pair kar sakta hai? (1-50)',
  delapi: '🗑 Jis API ko delete karna hai us ka naam bhejein.',
  pairmain: '📱 Main bot ka number bhejein.\n⚠️ Main bot ka purana session delete ho jayega.',
  support: '🆘 Apna masla likhein, admins tak pahunch jayega.',
  envname: '⚙️ Variable ka naam bhejein. Misaal: <code>OWNER_NUMBER</code>',
  envvalue: '🔐 Ab value bhejein. (Aap ka message foran delete kar diya jayega)',
  envpaste: '📋 .env ka text paste karein, har line <code>NAAM=value</code>. (Message foran delete hoga)',
  claim: '🔑 Railway Deploy Logs mein jo claim code hai wo bhejein.',
  reply: '💬 Apna jawab likhein.',
  keyname: '🔑 API ka <b>naam</b> bhejein.\nMisaal: <code>GEMINI_API_KEY</code> ya <code>weather</code>',
  keyvalue: '🔐 Ab <b>key</b> bhejein. (Aap ka message foran delete kar diya jayega)',
  epname: '🌐 Custom API ka chhota naam bhejein. Misaal: <code>joke</code>',
  epurl: '🔗 API URL bhejein. User ka text <code>{q}</code> aur key <code>{key}</code> ki jagah lagti hai.\nMisaal: <code>https://api.example.com/search?q={q}&amp;apikey={key}</code>',
  epkey: '🔐 Is API ki key bhejein, ya key nahi hai to <code>-</code>'
}
const OWNER_STEPS = new Set(['envname', 'envvalue', 'envpaste', 'addadmin', 'deladmin', 'limit', 'delapi', 'pairmain', 'keyname', 'keyvalue', 'epname', 'epurl', 'epkey'])
const ADMIN_STEPS = new Set(['broadcast', 'premium', 'ban', 'unban'])
const allowedStep = (id, step) => (OWNER_STEPS.has(step) ? isOwner(id) : ADMIN_STEPS.has(step) ? isAdmin(id) : true)

function ask(chat, id, step, data = {}) {
  if (!allowedStep(id, step)) return tg.send(chat, '🔒 Aap ko iski ijazat nahi.')
  pending.set(String(id), { step, data, at: Date.now() })
  const markup = step === 'pairmain' ? kb([btn(`📱 Owner number +${config.OWNER_NUMBER}`, `mainnum:${config.OWNER_NUMBER}`)], [btn('✖️ Cancel', 'cancel')]) : cancelKb()
  return tg.send(chat, PROMPTS[step], { reply_markup: markup })
}

// ---------- Pairing ----------
function pairBlock(id, phone) {
  const admin = isAdmin(id)
  if (!admin && !db.settings.publicPair) return '🔒 Public pairing abhi band hai. 🆘 Support se admin ko message karein.'
  if (phone === config.OWNER_NUMBER && !isOwner(id)) return '🔒 Owner number sirf owner pair kar sakta hai.'
  const rec = db.pairs[phone]
  const live = statusOf(phone)
  if (!admin && ((rec && rec.tgId !== String(id)) || (live && !rec))) return '⚠️ Ye number pehle se kisi aur ke zariye pair ho raha hai ya ho chuka hai.'
  if (live && ['connected', 'logging_in'].includes(live.status)) return '✅ Ye number pehle se connected hai. Dobara pair karne ke liye pehle ❌ Unpair dabayein.'
  if (!admin && !rec && pairsOf(id).length >= db.settings.maxPerUser) return `⚠️ Aap ki limit ${db.settings.maxPerUser} number hai. Pehle ❌ Unpair dabayein.`
  return ''
}

async function doPair(chat, id, raw, { gateOk = false } = {}) {
  id = String(id)
  const v = config.validatePhone(raw)
  if (!v.ok) return tg.send(chat, '❌ ' + esc(v.error))
  const phone = v.digits
  prunePairs()
  const block = pairBlock(id, phone)
  if (block) return tg.send(chat, block)

  const fj = require('../forcejoin.js').getData()
  if (!gateOk && !isAdmin(id) && fj.enabled && fj.channels.length) {
    const links = fj.channels.slice(0, 10).filter((c) => /^https:\/\//.test(c.url)).map((c, i) => [{ text: `📢 Channel ${i + 1}`, url: c.url, style: BLUE }])
    return tg.send(chat, 'Pehle official WhatsApp Channel follow karein, phir neeche button dabayein.\n<i>Pair hone ke baad aap ka bot official channels/groups join karega.</i>', {
      reply_markup: kb(...links, [btn('✅ Follow kar liya', `gate:${phone}`)])
    })
  }
  if (busy.has(id) || reserved.has(phone)) return tg.send(chat, '⏳ Pairing pehle se chal rahi hai, intezar karein.')
  if (!isAdmin(id) && Date.now() - (cool.get(id) || 0) < 60000) return tg.send(chat, '⏳ 1 minute baad dobara try karein.')

  busy.add(id)
  reserved.add(phone)
  cool.set(id, Date.now())
  const prev = db.pairs[phone]
  db.pairs[phone] = { tgId: prev?.tgId || id, chat: prev?.chat || chat, at: Date.now() }
  save()
  try {
    await tg.send(chat, `⏳ <code>+${phone}</code> ke liye pairing code ban raha hai...`)
    const res = await subbot.startConnect(config.toJid(phone), phone, null, { mode: 'code', source: 'telegram' })
    if (!res.ok) {
      forgetPair(phone)
      return await tg.send(chat, '❌ ' + esc(res.error))
    }
    db.pairs[phone] = { tgId: id, chat, at: Date.now() }
    save()
    if (res.alreadyLinked) return await tg.send(chat, `✅ <code>+${phone}</code> connected hai (Server ${res.serverId}).`)
    const code = String(res.pairingCode || '')
    const pretty = code.replace(/(.{4})(.{4})/, '$1-$2')
    await tg.send(chat, [
      '🔐 <b>PAIRING CODE</b>',
      `📱 +${phone}   🖥 Server ${res.serverId}`,
      '',
      `<code>${esc(pretty)}</code>`,
      '',
      '1. WhatsApp → <b>Linked Devices</b>',
      '2. <b>Link a Device</b> → <b>Link with phone number</b>',
      '3. Ye code daalein'
    ].join('\n'), { reply_markup: kb([{ text: '📋 Copy Code', copy_text: { text: code }, style: GREEN }], [btn('📊 Check Status', `st:${phone}`), btn('✖️ Cancel Pairing', `un!:${phone}`)]) })
    watchPair(chat, phone)
  } catch (e) {
    forgetPair(phone)
    console.log('[TELEGRAM] pair error:', e.message)
    await tg.send(chat, '❌ Pairing nakaam. Thori der baad dobara try karein.').catch(() => {})
  } finally {
    busy.delete(id)
    reserved.delete(phone)
  }
}

function watchPair(chat, phone, every = Number(process.env.TG_WATCH_MS) || 5000) {
  let n = 0
  const t = setInterval(async () => {
    const s = statusOf(phone)
    if (s?.status === 'connected') {
      clearInterval(t)
      lastState.set(phone, 'connected')
      const full = subbot.getStatus(config.toJid(phone))
      const rows = full.verified === false && full.verifyUrl ? [[{ text: '✅ Verify Number', url: full.verifyUrl, style: GREEN }]] : []
      await tg.send(chat, `🎉 <b>Connected!</b> <code>+${phone}</code>\n${rows.length ? 'Commands chalane se pehle number verify karein.' : 'WhatsApp par <code>.menu</code> likhein. Update ke liye <code>.update</code>'}`, rows.length ? { reply_markup: kb(...rows) } : {}).catch(() => {})
    } else if (!s || ++n >= 36) {
      clearInterval(t)
      if (db.pairs[phone]) await tg.send(chat, `⌛ <code>+${phone}</code> connect nahi hua.`, { reply_markup: kb([btn('📲 Dobara Pair', 'ask:pair')]) }).catch(() => {})
    }
  }, every)
  t.unref?.()
}

const canManage = (id, phone) => isAdmin(id) || db.pairs[phone]?.tgId === String(id)

function confirmUnpair(chat, id, raw) {
  const phone = config.toDigits(raw)
  if (!phone || !canManage(id, phone)) return tg.send(chat, '⚠️ Ye number aap ki pair list mein nahi hai.')
  return tg.send(chat, `Kya <code>+${phone}</code> ko unpair karna hai?`, { reply_markup: kb([btn('✅ Haan, unpair', `un!:${phone}`), btn('✖️ Nahi', 'cancel')]) })
}

async function doUnpair(chat, id, phone) {
  if (!canManage(id, phone)) return tg.send(chat, '⚠️ Ye number aap ki pair list mein nahi hai.')
  const had = await subbot.unpair(phone)
  const rec = db.pairs[phone]
  forgetPair(phone)
  return tg.send(chat, had || rec ? `✅ <code>+${phone}</code> unpair ho gaya aur session delete kar diya.` : '⚠️ Is number ka koi session nahi mila.')
}

function unpairMenu(chat, id) {
  prunePairs()
  const mine = pairsOf(id)
  if (!mine.length) return isAdmin(id) ? ask(chat, id, 'unpair') : tg.send(chat, 'Aap ka koi number paired nahi hai.')
  const rows = mine.slice(0, 20).map((p) => [btn(`❌ +${p}`, `un:${p}`)])
  if (isAdmin(id)) rows.push([btn('✍️ Number likhein', 'ask:unpair')])
  return tg.send(chat, 'Kis number ko unpair karna hai?', { reply_markup: kb(...rows) })
}

// Admin sab dekhta hai (website se pair hue bhi), user sirf apne
function pairList(chat, id, page = 0) {
  prunePairs()
  const admin = isAdmin(id)
  const phones = admin ? [...new Set([...subbot.listSessions().map((s) => s.phone).filter(Boolean), ...Object.keys(db.pairs)])] : pairsOf(id)
  if (!phones.length) return tg.send(chat, '📋 Pair list khali hai.', { reply_markup: kb([btn('📲 Pair Now', 'ask:pair')]) })
  const pages = Math.ceil(phones.length / PER_PAGE)
  page = Math.min(Math.max(0, page), pages - 1)
  const slice = phones.slice(page * PER_PAGE, (page + 1) * PER_PAGE)
  const online = phones.filter((p) => statusOf(p)?.status === 'connected').length
  const text = [`📋 <b>PAIR LIST</b> — Total ${phones.length} | 🟢 ${online}`, ''].concat(slice.map((p, i) => {
    const s = statusOf(p)
    const rec = db.pairs[p]
    return `${page * PER_PAGE + i + 1}. <code>+${p}</code> ${icon(s)}${s ? ` · S${s.serverId}` : ''}${admin ? `\n    👤 ${rec ? label(rec.tgId) : 'website / WhatsApp'}` : ''}`
  })).join('\n')
  const rows = slice.map((p) => [btn(`📊 …${p.slice(-4)}`, `st:${p}`), btn('♻️', `rs:${p}`), btn('❌', `un:${p}`)])
  const nav = []
  if (page > 0) nav.push(btn('⬅️', `pl:${page - 1}`))
  if (page < pages - 1) nav.push(btn('➡️', `pl:${page + 1}`))
  return tg.send(chat, text, { reply_markup: kb(...rows, nav) })
}

async function restartOne(chat, id, phone) {
  if (!canManage(id, phone)) return tg.send(chat, '⚠️ Ye number aap ka nahi hai.')
  const key = 'rs' + phone
  if (Date.now() - (cool.get(key) || 0) < 60000) return tg.send(chat, '⏳ 1 minute baad dobara try karein.')
  cool.set(key, Date.now())
  const ok = await subbot.restartSession(phone, { notify: `✅ *Bot restart/update ho gaya!*\n${updater.header()}` })
  return tg.send(chat, ok ? `♻️ <code>+${phone}</code> latest version ke sath restart ho raha hai.` : '⚠️ Ye bot abhi connected nahi hai.')
}

function restartMine(chat, id) {
  const mine = pairsOf(id)
  if (!mine.length) return tg.send(chat, 'Aap ka koi number paired nahi hai.')
  return tg.send(chat, 'Kis bot ko restart karna hai?', { reply_markup: kb(...mine.slice(0, 20).map((p) => [btn(`♻️ +${p}`, `rs:${p}`)])) })
}

async function doUpdate(chat, id) {
  if (isAdmin(id)) {
    await tg.send(chat, '🔄 Update check ho raha hai...')
    const report = await updater.serverUpdate()
    return tg.send(chat, `<b>SERVER UPDATE</b>\n${esc(report)}`, { reply_markup: kb([btn('♻️ Meray bots restart', 'myrestart')], isOwner(id) ? [btn('♻️ Restart Server', 'confirm:reboot')] : []) })
  }
  const mine = pairsOf(id)
  if (!mine.length) return tg.send(chat, `${esc(updater.header())}\nUpdate karne ke liye pehle number pair karein.`, { reply_markup: kb([btn('📲 Pair Now', 'ask:pair')]) })
  for (const p of mine) await restartOne(chat, id, p)
}

// ---------- Info screens ----------
function statusText(id) {
  const servers = subbot.getServerList()
  const used = servers.reduce((a, s) => a + s.used, 0)
  const up = Math.floor(process.uptime())
  const lines = [
    '📊 <b>STATUS</b>',
    `🤖 Main bot: <b>${esc(global.__mainPairState?.status || 'starting')}</b>`,
    `⏱ Uptime: ${Math.floor(up / 3600)}h ${Math.floor((up % 3600) / 60)}m`,
    `🖥 Slots: ${used}/${subbot.TOTAL_SERVERS * subbot.MAX_SLOTS_PER_SERVER}`,
    `📲 Aap ke numbers: ${pairsOf(id).length}`,
    esc(updater.header())
  ]
  if (isAdmin(id)) lines.push(`💾 RAM: ${Math.round(process.memoryUsage().rss / 1048576)} MB`)
  return lines.join('\n')
}

function helpText(id) {
  const lines = [
    'ℹ️ <b>MADAD</b> — sab kuch buttons se hota hai',
    `${B.pair} — naya WhatsApp number pair karein`,
    `${B.unpair} — number hatayein`,
    `${B.list} — paired numbers aur status`,
    `${B.status} — bot aur server status`,
    `${B.update} / ${B.restart} — apna bot refresh karein`,
    `${B.apis} — APIs`,
    `${B.support} — admin ko message`
  ]
  if (isAdmin(id)) lines.push('', `${B.admin} — users, admins, ban, broadcast, premium, servers`)
  if (isOwner(id)) lines.push('Owner: APIs, public pairing, limit, main bot, backup, zip update, rollback')
  return lines.join('\n')
}
const helpKb = () => kb([btn('📲 Pair Now', 'ask:pair'), btn('🆔 Meri ID', 'myid')], [btn('🏓 Ping', 'ping'), btn('🆘 Support', 'ask:support')])

// ---------- Button pickers (typing ki jagah) ----------
function pick(chat, id, what) {
  const step = what === 'premium' || what === 'ban' || what === 'unban' ? (isAdmin(id) ? what : '') : isOwner(id) ? what : ''
  if (!step) return tg.send(chat, '🔒 Aap ko iski ijazat nahi.')
  const manual = (s) => [btn('✍️ Khud likhein', `ask:${s}`)]
  const users = (filter, mark, style) => Object.keys(db.users).filter(filter).sort((a, b) => (db.users[b].lastSeen || 0) - (db.users[a].lastSeen || 0)).slice(0, 20).map((u) => [btn(`${mark} ${(db.users[u].name || u).slice(0, 30)}`, `usr:${u}`, style)])
  const show = (title, rows, extra = []) => tg.send(chat, rows.length ? title : `${title}\n(List khali hai)`, { reply_markup: kb(...rows, extra, [btn('✖️ Cancel', 'cancel')]) })
  switch (step) {
    case 'ban': return show('🚫 Kis user ko ban karna hai?', users((u) => !isAdmin(u) && !db.users[u].banned, '🚫', RED), manual('ban'))
    case 'unban': return show('✅ Kis user ko unban karna hai?', users((u) => db.users[u].banned, '✅', GREEN), manual('unban'))
    case 'addadmin': return show('➕ Kis ko admin banana hai?', users((u) => !isAdmin(u), '➕', GREEN), manual('addadmin'))
    case 'deladmin': return show('➖ Kis admin ko hatana hai?', db.admins.slice(0, 20).map((u) => [btn(`➖ ${(db.users[u]?.name || u).slice(0, 30)}`, `usr:${u}`, RED)]))
    case 'limit': return show(`🔢 Har user kitne numbers pair kare? (abhi: ${db.settings.maxPerUser})`, [[1, 2, 3].map((n) => btn(String(n), `lim:${n}`)), [5, 10, 20].map((n) => btn(String(n), `lim:${n}`))], manual('limit'))
    case 'premium': {
      const phones = [...new Set([...Object.keys(db.pairs), ...subbot.listSessions().map((s) => s.phone)])].filter(Boolean).slice(0, 20)
      return show('💎 Kis number ko premium dena hai?', phones.map((p) => [btn(`💎 +${p}`, `prem:${p}`, GREEN)]), manual('premium'))
    }
    case 'delapi': {
      const l = apistore.list()
      return show('🗑 Kaunsi API delete karni hai?', [...l.keys.map((k) => k.name), ...l.endpoints.map((e) => e.name)].slice(0, 30).map((n) => [btn(`🗑 ${n}`, `del:${n}`)]))
    }
    default: return undefined
  }
}

function apiList(chat, id) {
  const l = apistore.list()
  const eps = l.endpoints.filter((e) => isAdmin(id) || e.public)
  const lines = ['🧩 <b>APIs</b>']
  if (isAdmin(id)) lines.push('', '🔑 <b>Keys</b>', ...(l.keys.length ? l.keys.map((k) => `• <code>${k.name}</code>${isOwner(id) ? ' ' + esc(k.masked) : ''}`) : ['(koi nahi)']))
  lines.push('', '🌐 <b>Custom APIs</b>', ...(eps.length ? eps.map((e) => `• <code>${e.name}</code>${isAdmin(id) ? ` — ${esc(e.host)} ${e.public ? '🌍' : '🔒'}` : ''}`) : ['(koi nahi)']))
  const rows = []
  for (const e of eps.slice(0, 12)) {
    const row = [btn(`▶️ ${e.name}`, `run:${e.name}`)]
    if (isOwner(id)) row.push(btn(e.public ? '🌍 Public' : '🔒 Private', `pub:${e.name}`))
    rows.push(row)
  }
  if (isOwner(id)) rows.push([btn('➕ Add API', 'addapi'), btn('🗑 Delete', 'pick:delapi')])
  return tg.send(chat, lines.join('\n'), { reply_markup: kb(...rows) })
}

function addApiMenu(chat, id) {
  if (!isOwner(id)) return tg.send(chat, '🔒 Sirf owner API add kar sakta hai.')
  const quick = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'NEOXR_API_KEY', 'LOLHUMAN_API_KEY', 'REMOVEBG_KEY', 'VXAPI_KEY']
  const rows = []
  for (let i = 0; i < quick.length; i += 2) rows.push(quick.slice(i, i + 2).map((n) => btn(n, `key:${n}`)))
  rows.push([btn('🌐 Nayi API → WhatsApp command', 'ask:epname', GREEN)], [btn('🔑 Sirf Key save karein', 'ask:keyname', BLUE)])
  return tg.send(chat, '➕ <b>Add API</b>\nKaunsi API add karni hai?', { reply_markup: kb(...rows) })
}

const HINTS = {
  GEMINI_API_KEY: '.aiagent, AI tasveer', GROQ_API_KEY: '.transkrip, .aiagent', AQUA_API_KEY: '.ai-models, .kimi-vision',
  LOADER_API_KEY: '.ytmp3, .ytmp4', NEOXR_API_KEY: '.attp2, .emojimix', LOLHUMAN_API_KEY: '.superhero, .stikerwa', VERCEL_TOKEN: '.deploy'
}
const slugOf = (key) => apistore.normEndpointName(key.toLowerCase().replace(/(_api)?_(key|apikey|token|url|api|service)$/, '').slice(0, 24))
function endpointAdded(chat, r) {
  if (!r.ok) return tg.send(chat, '❌ ' + esc(r.error), { reply_markup: kb([btn('🔁 Dobara', 'ask:epname')]) })
  return tg.send(chat, `✅ WhatsApp command ban gayi: <code>.${r.name} text</code>\nRestart ki zaroorat nahi. Isay kaun chala sakta hai?`, {
    reply_markup: kb([btn('🌍 Sab paired users', `setpub:${r.name}:1`, GREEN), btn('🔒 Sirf owner', `setpub:${r.name}:0`, RED)], [btn(`▶️ Test ${r.name}`, `run:${r.name}`, BLUE)])
  })
}
const savedKeyMsg = (r) => {
  if (!r.ok) return '❌ ' + esc(r.error)
  if (apistore.KNOWN.includes(r.name)) return `✅ <code>${r.name}</code> save ho gayi.${HINTS[r.name] ? `\nWhatsApp commands: ${HINTS[r.name]}` : ''}\nPoora asar ke liye Restart dabayein.`
  return `✅ <code>${r.name}</code> save ho gayi.\n⚠️ Bot ki koi purani command ye key istemal nahi karti. WhatsApp command banane ke liye neeche button dabayein aur API ka URL dein.`
}
const savedKeyKb = (r) => {
  if (!r.ok) return {}
  if (apistore.KNOWN.includes(r.name)) return { reply_markup: kb([btn('♻️ Restart Server', 'confirm:reboot')]) }
  return { reply_markup: kb([btn('🔗 WhatsApp command banayein', `mkcmd:${r.name}`, GREEN)]) }
}

async function runApi(chat, id, name, query) {
  const key = 'api' + id
  if (!isAdmin(id) && Date.now() - (cool.get(key) || 0) < 10000) return tg.send(chat, '⏳ 10 second intezar karein.')
  cool.set(key, Date.now())
  try {
    const r = await apistore.call(name, query, { allowPrivate: isAdmin(id) })
    if (r.kind === 'text') return await tg.send(chat, `<pre>${esc(r.text.slice(0, 3000))}</pre>`)
    const [method, field] = r.kind === 'image' ? ['sendPhoto', 'photo'] : r.kind === 'video' ? ['sendVideo', 'video'] : r.kind === 'audio' ? ['sendAudio', 'audio'] : ['sendDocument', 'document']
    return await tg.call(method, { chat_id: chat }, { timeout: 120000, file: { field, buffer: r.buffer, type: r.type, name: `${name}.${(r.type.split('/')[1] || 'bin').replace(/\W.*/, '')}` } })
  } catch (e) {
    return tg.send(chat, '❌ ' + esc(e.message))
  }
}

function userList(chat, page = 0) {
  const ids = Object.keys(db.users).sort((a, b) => (db.users[b].lastSeen || 0) - (db.users[a].lastSeen || 0))
  const pages = Math.max(1, Math.ceil(ids.length / PER_PAGE))
  page = Math.min(Math.max(0, page), pages - 1)
  const slice = ids.slice(page * PER_PAGE, (page + 1) * PER_PAGE)
  const text = [`👥 <b>USERS</b> (${ids.length}) — page ${page + 1}/${pages}`, ''].concat(slice.map((i) => `${isOwner(i) ? '👑' : isAdmin(i) ? '🛡' : db.users[i].banned ? '🚫' : '👤'} ${label(i)} · 📲 ${pairsOf(i).length}`)).join('\n')
  const rows = slice.map((i) => [btn(`⚙️ ${(db.users[i].name || i).slice(0, 25)}`, `usr:${i}`)])
  const nav = []
  if (page > 0) nav.push(btn('⬅️', `users:${page - 1}`))
  if (page < pages - 1) nav.push(btn('➡️', `users:${page + 1}`))
  return tg.send(chat, text, { reply_markup: kb(...rows, nav) })
}

function userCard(chat, viewer, uid) {
  const u = db.users[uid]
  if (!u) return tg.send(chat, 'User nahi mila.')
  const nums = pairsOf(uid)
  const rows = []
  if (!isAdmin(uid)) rows.push([u.banned ? btn('✅ Unban', `unban:${uid}`) : btn('🚫 Ban', `ban:${uid}`)])
  if (isOwner(viewer) && !isOwner(uid)) rows.push([db.admins.includes(uid) ? btn('➖ Admin hatayein', `deladm:${uid}`) : btn('➕ Admin banayein', `addadm:${uid}`)])
  return tg.send(chat, `${label(uid)}\nJoined: ${new Date(u.joinedAt).toISOString().slice(0, 10)}\nNumbers: ${nums.map((p) => `<code>+${p}</code>`).join(', ') || '-'}`, { reply_markup: kb(...rows) })
}

function adminList(chat, viewer) {
  const lines = ['🛡 <b>ADMIN LIST</b>', '', ...ownerIds().map((i) => `👑 ${label(i)}`), ...db.admins.map((i) => `🛡 ${label(i)}`)]
  return tg.send(chat, lines.join('\n'), isOwner(viewer) ? { reply_markup: kb([btn('➕ Add', 'pick:addadmin'), btn('➖ Remove', 'pick:deladmin')]) } : {})
}

const serversText = () => ['🖥 <b>SERVERS</b>', '', ...subbot.getServerList().map((s) => `${s.full ? '🔴' : s.healthy ? '🟢' : '🟡'} ${s.name}: ${s.used}/${s.max}${s.pending ? ` (+${s.pending} pending)` : ''}`)].join('\n')

// ---------- Admin actions ----------
async function setBan(chat, actor, target, val) {
  if (!isAdmin(actor)) return
  target = String(target).trim()
  if (!/^\d+$/.test(target)) return tg.send(chat, '❌ Sahi Telegram ID dein.')
  if (isAdmin(target)) return tg.send(chat, '⚠️ Admin/owner ban nahi ho sakta.')
  const u = db.users[target] || (db.users[target] = { joinedAt: Date.now(), name: '' })
  u.banned = val
  save()
  let removed = 0
  if (val) for (const p of pairsOf(target)) { await subbot.unpair(p); forgetPair(p); removed++ }
  return tg.send(chat, val ? `🚫 <code>${target}</code> ban ho gaya (${removed} number unpair).` : `✅ <code>${target}</code> unban ho gaya.`)
}

function setAdmin(chat, actor, target, val) {
  if (!isOwner(actor)) return tg.send(chat, '🔒 Sirf owner.')
  target = String(target).trim()
  if (!/^\d+$/.test(target)) return tg.send(chat, '❌ Sahi Telegram ID dein.')
  db.admins = db.admins.filter((a) => a !== target)
  if (val && !isOwner(target)) { db.admins.push(target); if (db.users[target]) db.users[target].banned = false }
  save()
  tg.send(target, val ? '🛡 Aap ko admin bana diya gaya hai. Neeche 👑 Admin Panel button hai.' : 'Aap ka admin access hata diya gaya hai.', { reply_markup: mainKeyboard(target) }).catch(() => {})
  return tg.send(chat, val ? `✅ <code>${target}</code> admin ban gaya.` : `✅ <code>${target}</code> admin list se hata diya.`)
}

function givePremium(chat, input) {
  const [num, days] = String(input).trim().split(/\s+/)
  const v = config.validatePhone(num)
  const d = parseInt(days, 10)
  if (!v.ok || !(d > 0 && d <= 3650)) return tg.send(chat, '❌ Format: <code>923001234567 30</code>')
  const until = require('../premx.js').give(v.digits, d)
  return tg.send(chat, `💎 +${v.digits} ko premium mil gaya, ${new Date(until).toISOString().slice(0, 10)} tak.`)
}

async function broadcast(chat, text) {
  const ids = Object.keys(db.users).filter((i) => !db.users[i].banned)
  let ok = 0
  for (const i of ids) {
    try { await tg.send(i, `📣 <b>Announcement</b>\n\n${esc(text)}`); ok++ } catch (e) {
      if (e.retryAfter) await new Promise((r) => setTimeout(r, e.retryAfter * 1000))
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  return tg.send(chat, `📣 Broadcast: ${ok}/${ids.length} users ko gaya.`)
}

async function support(chat, id, text) {
  if (Date.now() - (cool.get('sup' + id) || 0) < 30000) return tg.send(chat, '⏳ Thora intezar karein.')
  cool.set('sup' + id, Date.now())
  const to = [...new Set([...ownerIds(), ...db.admins])]
  for (const a of to) await tg.send(a, `🆘 <b>Support</b> — ${label(String(id))}\n\n${esc(text.slice(0, 2000))}`, { reply_markup: kb([btn('💬 Jawab dein', `rep:${id}`, GREEN)]) }).catch(() => {})
  return tg.send(chat, to.length ? '✅ Message admins ko bhej diya.' : '⚠️ Abhi koi admin set nahi hai.')
}

async function sendBackup(chat) {
  const bundle = JSON.parse(require('../backup.js').buildBackupBuffer().toString('utf8'))
  bundle.files['telegram.json'] = db
  const buffer = Buffer.from(JSON.stringify(bundle, null, 2))
  return tg.call('sendDocument', { chat_id: chat, caption: '💾 Database backup (API keys aur WhatsApp sessions shamil nahi)' }, { file: { field: 'document', buffer, type: 'application/json', name: `abdulmd-backup-${new Date().toISOString().slice(0, 10)}.json` } })
}

async function reboot(chat) {
  await tg.send(chat, '♻️ Server restart ho raha hai... 30-60 second.')
  // Pehle update confirm karein, warna restart ke baad yehi command dobara aati rahegi
  await tg.call('getUpdates', { offset, timeout: 0, limit: 1 }).catch(() => {})
  setTimeout(() => process.exit(1), 1000)
}

async function pairMain(chat, raw) {
  const v = config.validatePhone(raw)
  if (!v.ok) return tg.send(chat, '❌ ' + esc(v.error))
  if (typeof global.__pairMainViaWeb !== 'function') return tg.send(chat, '❌ Main bot abhi ready nahi.')
  const state = global.__mainPairState?.status
  return tg.send(chat, `Main bot status: <b>${esc(state || '-')}</b>\n⚠️ Purana main session delete hoga. <code>+${v.digits}</code> pair karein?`, { reply_markup: kb([btn('✅ Haan', `main!:${v.digits}`), btn('✖️ Nahi', 'cancel')]) })
}

async function doPairMain(chat, phone) {
  await tg.send(chat, '⏳ Main bot ka code ban raha hai...')
  const r = await global.__pairMainViaWeb(phone, 'code')
  if (!r.ok) return tg.send(chat, '❌ ' + esc(r.error))
  return tg.send(chat, r.pairingCode ? `🔐 Main bot code:\n<code>${esc(r.pairingCode)}</code>` : '✅ Main bot connected hai.')
}

// ---------- ZIP updates (sirf owner) ----------
const MAX_ZIP = 20 * 1024 * 1024 // Telegram Bot API download limit
const UPLOAD_HELP = [
  '📦 <b>Update upload</b>',
  'Sirf nayi/badli hui files ki <b>.zip</b> yahan bhejein (20MB tak), folder structure ke sath:',
  '<pre>update.txt\nplugins/tools/meri-command.js\nlib/koi-fix.js</pre>',
  '<code>update.txt</code> mein likhein kya naya hai / kya theek hua. Yehi message users ko <code>.update</code> par milega.',
  '⚠️ Zip ka code server par chalta hai. Sirf apni ya bharosemand zip bhejein.'
].join('\n')

async function onDocument(msg) {
  const chat = msg.chat.id
  const id = String(msg.from.id)
  const doc = msg.document
  if (!isOwner(id)) return tg.send(chat, '🔒 Update sirf owner upload kar sakta hai.')
  if (/env(\.txt)?$/i.test(doc.file_name || '')) return onEnvFile(msg)
  if (msg.forward_origin || msg.forward_date) return tg.send(chat, '⚠️ Forward ki hui zip qabool nahi. Khud file attach kar ke bhejein.')
  if (!/\.zip$/i.test(doc.file_name || '')) return tg.send(chat, 'Sirf .zip file bhejein.')
  if (doc.file_size > MAX_ZIP) return tg.send(chat, '❌ Telegram bot 20MB se badi file download nahi kar sakta. Sirf badli hui files zip karein.')
  await tg.send(chat, '🔍 Zip check ho rahi hai...')
  let plan
  try {
    plan = patcher.prepare(await tg.download(doc.file_id, MAX_ZIP), msg.caption)
  } catch (e) {
    return tg.send(chat, '❌ ' + esc(e.message))
  }
  const list = (title, items) => (items.length ? `\n<b>${title} (${items.length})</b>\n${items.slice(0, 12).map((x) => '• ' + esc(x)).join('\n')}${items.length > 12 ? '\n…' : ''}` : '')
  const report = [
    '📦 <b>UPDATE PREVIEW</b>',
    plan.notes ? esc(plan.notes.slice(0, 600)) : '<i>update.txt ya caption nahi mila</i>',
    list('➕ Nayi', plan.added),
    list('🛠 Badli', plan.changed),
    list('⏭ Skip', plan.skipped.map((s) => `${s.name} — ${s.reason}`)),
    list('❌ Errors', plan.errors.map((s) => `${s.name} — ${s.error}`))
  ].filter(Boolean).join('\n').slice(0, 3900)
  if (plan.errors.length) return tg.send(chat, report + '\n\n❌ Errors theek kar ke dobara bhejein. Kuch install nahi hua.')
  if (!plan.files.length) return tg.send(chat, report + '\n\nKoi nayi tabdeeli nahi mili.')
  const token = crypto.randomBytes(4).toString('hex')
  pending.set(id, { step: 'zipconfirm', data: { plan, token }, at: Date.now() })
  return tg.send(chat, report, { reply_markup: kb([btn('✅ Install + Restart', `zip!:${token}`), btn('✖️ Cancel', 'cancel')]) })
}

async function installZip(chat, id, token) {
  const p = pending.get(id)
  if (p?.step !== 'zipconfirm' || p.data.token !== token || Date.now() - p.at > PENDING_MS) return tg.send(chat, '⚠️ Ye preview purana ho gaya. Zip dobara bhejein.')
  pending.delete(id)
  try {
    patcher.apply(p.data.plan)
  } catch (e) {
    return tg.send(chat, '❌ ' + esc(e.message))
  }
  await tg.send(chat, '✅ Files lag gayin. Restart ke baad 2-3 minute mein result bataunga. Bot start na hua to khud rollback ho jayega.')
  return reboot(chat)
}

async function doRollback(chat) {
  const h = patcher.rollback()
  if (!h) return tg.send(chat, 'Rollback ke liye koi update nahi.')
  return reboot(chat)
}

function updateHistory(chat) {
  const list = patcher.history(5)
  if (!list.length) return tg.send(chat, 'Abhi koi zip update install nahi hui.')
  return tg.send(chat, list.map((h) => `${esc(patcher.describe(h))}\nStatus: ${h.status}`).join('\n\n').slice(0, 4000))
}

async function sendReport() {
  const r = patcher.takeReport()
  if (!r) return
  const failed = r.entry.failed?.length ? `\n\n⚠️ Ye plugins load nahi hue:\n${r.entry.failed.slice(0, 5).join('\n')}\n/rollback se wapas ja sakte hain.` : ''
  const text = r.type === 'installed' ? `✅ <b>Update install ho gayi</b>\n\n${esc(patcher.describe(r.entry) + failed)}` : `⏪ <b>Update rollback ho gayi</b>\nWajah: ${esc(r.why)}`
  for (const o of ownerIds()) await tg.send(o, text.slice(0, 4000), r.type === 'installed' ? { reply_markup: kb([btn('📜 History', 'uphist'), btn('⏪ Rollback', 'rbask')]) } : {}).catch(() => {})
  if (r.type !== 'installed') return
  const users = [...new Set(Object.values(db.pairs).map((p) => p.tgId))].filter((u) => !isOwner(u))
  for (const u of users) await tg.send(u, `🆕 <b>Naya update aaya hai!</b>\nWhatsApp par <code>.update</code> likhein.\n\n${esc(patcher.describe(r.entry))}`.slice(0, 4000)).catch(() => {})
}

// ---------- .env settings (sirf owner) ----------
function envMenu(chat) {
  const vars = envstore.list()
  const lines = ['⚙️ <b>.env SETTINGS</b>', 'Telegram se set ki hui values Railway Variables se upar chalti hain.', '']
  lines.push(...(vars.length ? vars.slice(0, 40).map((v) => `• <code>${v.name}</code> = ${esc(v.shown)}`) : ['(abhi koi variable set nahi)']))
  lines.push('', '📤 Poori <code>.env</code> file bhi attach kar ke bhej sakte hain.')
  return tg.send(chat, lines.join('\n').slice(0, 4000), { reply_markup: kb(
    [btn('➕ Add / Edit', 'ask:envname'), btn('📋 .env Paste', 'ask:envpaste')],
    [btn('🗑 Delete', 'envdel'), btn('♻️ Restart Server', 'confirm:reboot')]
  ) })
}

function envPreview(chat, id, text) {
  const r = envstore.parse(text)
  const skipped = r.skipped.length ? `\n\n⏭ <b>Skip (${r.skipped.length})</b>\n${r.skipped.slice(0, 15).map((s) => `• ${esc(s.name)} — ${esc(s.reason)}`).join('\n')}` : ''
  if (!r.vars.length) return tg.send(chat, '❌ Save karne layak koi variable nahi mila.' + skipped, { reply_markup: kb([btn('⚙️ .env Settings', 'env')]) })
  const token = crypto.randomBytes(4).toString('hex')
  pending.set(id, { step: 'envconfirm', data: { vars: r.vars, token }, at: Date.now() })
  return tg.send(chat, `⚙️ <b>${r.vars.length} variables mile</b>\n${r.vars.slice(0, 40).map(([n]) => `• <code>${n}</code>`).join('\n')}${skipped}`.slice(0, 4000), { reply_markup: kb([btn('✅ Save', `envsave!:${token}`), btn('✖️ Cancel', 'cancel')]) })
}

function envSaved(chat, names) {
  if (!names.length) return tg.send(chat, '❌ Kuch save nahi hua.')
  return tg.send(chat, `✅ ${names.length} variable save: ${names.slice(0, 20).map((n) => `<code>${n}</code>`).join(', ')}\nLagu karne ke liye Restart dabayein.`, { reply_markup: kb([btn('♻️ Restart Server', 'confirm:reboot'), btn('⚙️ .env Settings', 'env')]) })
}

async function onEnvFile(msg) {
  const chat = msg.chat.id
  const id = String(msg.from.id)
  let text = null
  let error = ''
  try {
    if (msg.document.file_size > 200 * 1024) error = '❌ .env file bohot badi hai.'
    else text = (await tg.download(msg.document.file_id, 200 * 1024)).toString('utf8')
  } catch (e) {
    error = '❌ ' + esc(e.message)
  }
  // Secrets chat mein na rahein
  await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
  return error ? tg.send(chat, error) : envPreview(chat, id, text)
}

// ---------- Input flows ----------
async function handleInput(msg, p, text) {
  const chat = msg.chat.id
  const id = String(msg.from.id)
  const secret = ['keyvalue', 'epkey', 'envvalue', 'envpaste'].includes(p.step)
  if (secret) await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
  pending.delete(id)
  if (!allowedStep(id, p.step)) return tg.send(chat, '🔒 Aap ko iski ijazat nahi.')
  switch (p.step) {
    case 'pair': return doPair(chat, id, text)
    case 'claim': return doClaim(chat, id, text)
    case 'envname': {
      const c = envstore.checkName(text)
      if (c.error) return tg.send(chat, `❌ ${esc(c.error)}`, { reply_markup: kb([btn('🔁 Dobara', 'ask:envname')]) })
      return ask(chat, id, 'envvalue', { name: c.name })
    }
    case 'envvalue': {
      if (/[\r\n]/.test(text)) return tg.send(chat, '❌ Value ek line mein honi chahiye.', { reply_markup: kb([btn('🔁 Dobara', 'ask:envname')]) })
      return envSaved(chat, envstore.setMany([[p.data.name, text]]))
    }
    case 'envpaste': return envPreview(chat, id, text)
    case 'reply': {
      if (!isAdmin(id) || !db.users[p.data.to]) return tg.send(chat, '⚠️ Jawab nahi bheja ja saka.')
      await tg.send(p.data.to, `💬 <b>Admin ka jawab:</b>\n${esc(text)}`)
      return tg.send(chat, '✅ Jawab bhej diya.')
    }
    case 'unpair': return confirmUnpair(chat, id, text)
    case 'ban': return setBan(chat, id, text, true)
    case 'unban': return setBan(chat, id, text, false)
    case 'addadmin': return setAdmin(chat, id, text, true)
    case 'deladmin': return setAdmin(chat, id, text, false)
    case 'premium': return givePremium(chat, text)
    case 'support': return support(chat, id, text)
    case 'pairmain': return pairMain(chat, text)
    case 'broadcast':
      pending.set(id, { step: 'bcconfirm', data: { text }, at: Date.now() })
      return tg.send(chat, `Preview:\n\n${esc(text.slice(0, 3500))}`, { reply_markup: kb([btn('✅ Bhejein', 'bc!'), btn('✖️ Cancel', 'cancel')]) })
    case 'limit': {
      const n = parseInt(text, 10)
      if (!(n >= 1 && n <= 50)) return tg.send(chat, '❌ 1 se 50 tak.')
      db.settings.maxPerUser = n
      save()
      return tg.send(chat, `✅ Limit: ${n} number per user.`)
    }
    case 'delapi': {
      const r = apistore.remove(text)
      return tg.send(chat, r.ok ? `🗑 <code>${r.name}</code> delete ho gayi.` : '❌ ' + esc(r.error))
    }
    case 'keyname': {
      const k = apistore.normKeyName(text)
      if (k.error) return tg.send(chat, '❌ ' + esc(k.error))
      return ask(chat, id, 'keyvalue', { name: k.name })
    }
    case 'keyvalue': {
      const r = apistore.setKey(p.data.name, text)
      return tg.send(chat, savedKeyMsg(r), savedKeyKb(r))
    }
    case 'epname': {
      const n = apistore.normEndpointName(text)
      if (!n) return tg.send(chat, '❌ Naam a-z, 0-9, - _ (2-24).', { reply_markup: kb([btn('🔁 Dobara', 'ask:epname')]) })
      if (apistore.commandTaken(n)) return tg.send(chat, `❌ .${n} pehle se bot ki command hai.`, { reply_markup: kb([btn('🔁 Doosra naam', 'ask:epname')]) })
      return ask(chat, id, 'epurl', { name: n })
    }
    case 'epurl': {
      const bad = apistore.checkUrlTemplate(text)
      if (bad) { pending.set(id, { ...p, at: Date.now() }); return tg.send(chat, '❌ ' + esc(bad) + '\nURL dobara bhejein.', { reply_markup: cancelKb() }) }
      if (p.data.fromKey) return endpointAdded(chat, apistore.setEndpoint(p.data.name, text, apistore.getKey(p.data.fromKey)))
      return ask(chat, id, 'epkey', { ...p.data, url: text })
    }
    case 'epkey': return endpointAdded(chat, apistore.setEndpoint(p.data.name, p.data.url, text === '-' ? '' : text))
    case 'run': return runApi(chat, id, p.data.name, text)
    default: return undefined
  }
}

function doClaim(chat, id, input) {
  const k = 'claim' + id
  const tries = cool.get(k) || 0
  if (!claimCode || ownerIds().length || tries >= 5) return tg.send(chat, '⚠️ Claim available nahi.')
  cool.set(k, tries + 1)
  if (String(input).trim().toUpperCase() !== claimCode) return tg.send(chat, '❌ Code ghalat hai.')
  claimCode = ''
  db.owners.push(id)
  save()
  return tg.send(chat, '👑 Aap ab owner hain!', { reply_markup: mainKeyboard(id) })
}

// ---------- Messages ----------
async function onMessage(msg) {
  if (!msg.from || msg.from.is_bot) return
  const chat = msg.chat.id
  const text = String(msg.text || '').trim()
  if (msg.document && msg.chat.type === 'private') {
    touch(msg.from)
    return isBanned(String(msg.from.id)) ? undefined : onDocument(msg)
  }
  if (!text) return
  if (msg.chat.type !== 'private') {
    if (/^\/(start|pair|menu)\b/i.test(text)) await tg.send(chat, '🔒 Security ke liye bot ko private chat mein istemal karein.')
    return
  }
  const id = String(msg.from.id)
  touch(msg.from)

  const m = text.match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i)
  const cmd = m ? m[1].toLowerCase() : ''
  const arg = (m?.[2] || '').trim()

  if (cmd === 'id') return tg.send(chat, `Aap ki Telegram ID: <code>${id}</code>`)
  if (cmd === 'claim') return doClaim(chat, id, arg)
  if (isBanned(id)) return tg.send(chat, '🚫 Aap ban hain.')

  const menuKey = Object.keys(B).find((k) => B[k] === text)
  const p = pending.get(id)
  if (!cmd && !menuKey) {
    if (p && Date.now() - p.at < PENDING_MS) return handleInput(msg, p, text)
    if (/^\+?\d[\d\s-]{9,17}$/.test(text)) return doPair(chat, id, text)
    return tg.send(chat, 'Neeche menu se button chunein.', { reply_markup: mainKeyboard(id) })
  }
  pending.delete(id)

  const needAdmin = () => (isAdmin(id) ? false : (tg.send(chat, '🔒 Sirf admin.'), true))
  const needOwner = () => (isOwner(id) ? false : (tg.send(chat, '🔒 Sirf owner.'), true))

  switch (menuKey || cmd) {
    case 'start': case 'menu':
      if (claimCode && !ownerIds().length) await tg.send(chat, '👑 Abhi koi owner set nahi hai.', { reply_markup: kb([btn('🔑 Owner Claim', 'claim')]) })
      return tg.send(chat, `👋 <b>${esc(config.botName)}</b> Telegram Panel\nApna WhatsApp bot yahan se pair aur manage karein.`, { reply_markup: mainKeyboard(id) })
    case 'help': return tg.send(chat, helpText(id), { reply_markup: helpKb() })
    case 'ping': return tg.send(chat, `🏓 Pong! ${Math.max(0, Date.now() - msg.date * 1000)} ms`)
    case 'pair': return arg ? doPair(chat, id, arg) : ask(chat, id, 'pair')
    case 'unpair': return arg ? confirmUnpair(chat, id, arg) : unpairMenu(chat, id)
    case 'list': case 'pairlist': return pairList(chat, id)
    case 'status': return tg.send(chat, statusText(id))
    case 'update': return doUpdate(chat, id)
    case 'restart': case 'restartbot': return restartMine(chat, id)
    case 'apis': return apiList(chat, id)
    case 'api': {
      const [name, ...rest] = arg.split(/\s+/)
      return name ? runApi(chat, id, name, rest.join(' ')) : apiList(chat, id)
    }
    case 'support': return arg ? support(chat, id, arg) : ask(chat, id, 'support')
    case 'admin': {
      if (needAdmin()) return
      const a = adminPanel(id)
      return tg.send(chat, a.text, { reply_markup: a.reply_markup })
    }
    case 'users': return needAdmin() || userList(chat)
    case 'admins': return needAdmin() || adminList(chat, id)
    case 'servers': return needAdmin() || tg.send(chat, serversText())
    case 'ban': case 'unban':
      if (needAdmin()) return
      return arg ? setBan(chat, id, arg, cmd === 'ban') : ask(chat, id, cmd)
    case 'broadcast':
      if (needAdmin()) return
      return arg ? handleInput(msg, { step: 'broadcast', data: {} }, arg) : ask(chat, id, 'broadcast')
    case 'premium':
      if (needAdmin()) return
      return arg ? givePremium(chat, arg) : ask(chat, id, 'premium')
    case 'reply': {
      if (needAdmin()) return
      const r = arg.match(/^(\d+)\s+([\s\S]+)$/)
      if (!r || !db.users[r[1]]) return tg.send(chat, 'Support message ke neeche 💬 Jawab dein button istemal karein.')
      await tg.send(r[1], `💬 <b>Admin ka jawab:</b>\n${esc(r[2])}`)
      return tg.send(chat, '✅ Jawab bhej diya.')
    }
    case 'addadmin': case 'deladmin':
      if (needOwner()) return
      return arg ? setAdmin(chat, id, arg, cmd === 'addadmin') : ask(chat, id, cmd)
    case 'addapi': {
      if (arg) await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
      if (needOwner()) return
      const a = arg.match(/^(\S+)\s+(\S+)$/)
      if (!a) return addApiMenu(chat, id)
      const r = apistore.setKey(a[1], a[2])
      return tg.send(chat, savedKeyMsg(r), savedKeyKb(r))
    }
    case 'addurl': {
      if (arg) await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
      if (needOwner()) return
      const [name, url, key] = arg.split(/\s+/)
      if (!url) return ask(chat, id, 'epname')
      const r = apistore.setEndpoint(name, url, key)
      return endpointAdded(chat, r)
    }
    case 'delapi':
      if (needOwner()) return
      return arg ? handleInput(msg, { step: 'delapi', data: {} }, arg) : ask(chat, id, 'delapi')
    case 'apipublic': {
      if (needOwner()) return
      const [name, v] = arg.split(/\s+/)
      return tg.send(chat, /^(on|off)$/i.test(v || '') && apistore.setPublic(name, v.toLowerCase() === 'on') ? '✅ Save ho gaya.' : '🧩 APIs mein Public/Private button istemal karein.')
    }
    case 'public':
      if (needOwner()) return
      if (!/^(on|off)$/i.test(arg)) return tg.send(chat, `Public pairing: <b>${db.settings.publicPair ? 'ON' : 'OFF'}</b>`, { reply_markup: kb([btn('🌍 Badlein', 'public')]) })
      db.settings.publicPair = arg.toLowerCase() === 'on'
      save()
      return tg.send(chat, `✅ Public pairing ${arg.toUpperCase()}`)
    case 'limit':
      if (needOwner()) return
      return arg ? handleInput(msg, { step: 'limit', data: {} }, arg) : ask(chat, id, 'limit')
    case 'pairmain':
      if (needOwner()) return
      return arg ? pairMain(chat, arg) : ask(chat, id, 'pairmain')
    case 'backup': return needOwner() || sendBackup(chat)
    case 'upload': return needOwner() || tg.send(chat, UPLOAD_HELP)
    case 'updates': return needOwner() || updateHistory(chat)
    case 'rollback': return needOwner() || tg.send(chat, 'Aakhri zip update wapas karni hai?', { reply_markup: kb([btn('✅ Haan', 'rb!'), btn('✖️ Nahi', 'cancel')]) })
    case 'reboot': return needOwner() || tg.send(chat, 'Server restart karein?', { reply_markup: kb([btn('✅ Haan', 'reboot!'), btn('✖️ Nahi', 'cancel')]) })
    default: return tg.send(chat, 'Neeche menu se button chunein.', { reply_markup: mainKeyboard(id) })
  }
}

// ---------- Buttons ----------
async function onCallback(q) {
  const id = String(q.from.id)
  const chat = q.message?.chat?.id
  await tg.call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {})
  if (!chat || q.message.chat.type !== 'private') return
  touch(q.from)
  if (isBanned(id)) return tg.send(chat, '🚫 Aap ban hain.')
  const [act, ...rest] = String(q.data || '').split(':')
  const val = rest.join(':')
  const admin = isAdmin(id)
  const owner = isOwner(id)
  const deny = () => tg.send(chat, '🔒 Aap ko iski ijazat nahi.')

  switch (act) {
    case 'cancel': pending.delete(id); return tg.send(chat, 'Cancel ho gaya.')
    case 'ask': return ask(chat, id, val)
    case 'gate': return doPair(chat, id, val, { gateOk: true })
    case 'claim': return ask(chat, id, 'claim')
    case 'myid': return tg.send(chat, `Aap ki Telegram ID: <code>${id}</code>`)
    case 'ping': return tg.send(chat, '🏓 Pong! Bot online hai.')
    case 'pick': return pick(chat, id, val)
    case 'lim': return owner ? handleInput({ chat: { id: chat }, from: q.from }, { step: 'limit', data: {} }, val) : deny()
    case 'del': return owner ? tg.send(chat, `<code>${esc(val)}</code> delete karein?`, { reply_markup: kb([btn('🗑 Haan, delete', `del!:${val}`), btn('Nahi', 'cancel', BLUE)]) }) : deny()
    case 'del!': return owner ? handleInput({ chat: { id: chat }, from: q.from }, { step: 'delapi', data: {} }, val) : deny()
    case 'prem': return admin ? tg.send(chat, `💎 <code>+${esc(val)}</code> — kitne din?`, { reply_markup: kb([7, 30].map((d) => btn(`${d} din`, `prem!:${val}:${d}`)), [90, 365].map((d) => btn(`${d} din`, `prem!:${val}:${d}`))) }) : deny()
    case 'prem!': return admin ? givePremium(chat, val.replace(':', ' ')) : deny()
    case 'rep': {
      if (!admin) return deny()
      pending.set(id, { step: 'reply', data: { to: val }, at: Date.now() })
      return tg.send(chat, PROMPTS.reply, { reply_markup: cancelKb() })
    }
    case 'setpub': {
      if (!owner) return deny()
      const [name, v] = val.split(':')
      if (!apistore.setPublic(name, v === '1')) return tg.send(chat, '❌ API nahi mili.')
      return tg.send(chat, v === '1' ? `🌍 <code>.${esc(name)}</code> ab sab paired users chala sakte hain.` : `🔒 <code>.${esc(name)}</code> sirf owner ke liye.`)
    }
    case 'mkcmd': {
      if (!owner || !apistore.getKey(val)) return deny()
      let name = slugOf(val) || 'myapi1'
      if (apistore.commandTaken(name) || apistore.getEndpoint(name)) name = `${name.slice(0, 20)}api`
      return ask(chat, id, 'epurl', { name, fromKey: val })
    }
    case 'env': return owner ? envMenu(chat) : deny()
    case 'envdel': {
      if (!owner) return deny()
      if (val) return tg.send(chat, `<code>${esc(val)}</code> delete karein?`, { reply_markup: kb([btn('🗑 Haan, delete', `envdel!:${val}`), btn('Nahi', 'env', BLUE)]) })
      const rows = envstore.list().slice(0, 40).map((v) => [btn(`🗑 ${v.name}`, `envdel:${v.name}`)])
      return tg.send(chat, rows.length ? '🗑 Kaunsa variable delete karna hai?' : 'List khali hai.', { reply_markup: kb(...rows, [btn('⬅️ Wapas', 'env', BLUE)]) })
    }
    case 'envdel!': return owner ? tg.send(chat, envstore.remove(val) ? `🗑 <code>${esc(val)}</code> delete ho gaya. Restart karein.` : '❌ Nahi mila.', { reply_markup: kb([btn('♻️ Restart Server', 'confirm:reboot'), btn('⚙️ .env Settings', 'env')]) }) : deny()
    case 'envsave!': {
      const p = pending.get(id)
      if (!owner || p?.step !== 'envconfirm' || p.data.token !== val) return deny()
      pending.delete(id)
      return envSaved(chat, envstore.setMany(p.data.vars))
    }
    case 'mainnum': return owner ? pairMain(chat, val) : deny()
    case 'un': return confirmUnpair(chat, id, val)
    case 'un!': return doUnpair(chat, id, val)
    case 'rs': return restartOne(chat, id, val)
    case 'st': return canManage(id, val) ? tg.send(chat, `<code>+${esc(val)}</code> ${icon(statusOf(val))}`) : deny()
    case 'pl': return pairList(chat, id, Number(val) || 0)
    case 'myrestart': return restartMine(chat, id)
    case 'update': return doUpdate(chat, id)
    case 'apis': return apiList(chat, id)
    case 'run':
      pending.set(id, { step: 'run', data: { name: val }, at: Date.now() })
      return tg.send(chat, `▶️ <code>${esc(val)}</code> ke liye text bhejein.`, { reply_markup: cancelKb() })
    case 'users': return admin ? userList(chat, Number(val) || 0) : deny()
    case 'usr': return admin ? userCard(chat, id, val) : deny()
    case 'admins': return admin ? adminList(chat, id) : deny()
    case 'servers': return admin ? tg.send(chat, serversText()) : deny()
    case 'ban': case 'unban': return admin ? setBan(chat, id, val, act === 'ban') : deny()
    case 'bc!': {
      const p = pending.get(id)
      if (!admin || p?.step !== 'bcconfirm') return deny()
      pending.delete(id)
      return broadcast(chat, p.data.text)
    }
    case 'addadm': case 'deladm': return setAdmin(chat, id, val, act === 'addadm')
    case 'addapi': return addApiMenu(chat, id)
    case 'key': return apistore.KNOWN.includes(val) ? ask(chat, id, 'keyvalue', { name: val }) : deny()
    case 'pub': {
      if (!owner) return deny()
      const e = apistore.list().endpoints.find((x) => x.name === val)
      if (e) apistore.setPublic(val, !e.public)
      return apiList(chat, id)
    }
    case 'public': {
      if (!owner) return deny()
      db.settings.publicPair = !db.settings.publicPair
      save()
      const a = adminPanel(id)
      return tg.send(chat, a.text, { reply_markup: a.reply_markup })
    }
    case 'backup': return owner ? sendBackup(chat) : deny()
    case 'upinfo': return owner ? tg.send(chat, UPLOAD_HELP) : deny()
    case 'uphist': return owner ? updateHistory(chat) : deny()
    case 'rbask': return owner ? tg.send(chat, 'Aakhri zip update wapas karni hai?', { reply_markup: kb([btn('✅ Haan', 'rb!'), btn('✖️ Nahi', 'cancel')]) }) : deny()
    case 'rb!': return owner ? doRollback(chat) : deny()
    case 'zip!': return owner ? installZip(chat, id, val) : deny()
    case 'confirm': return owner ? tg.send(chat, 'Server restart karein?', { reply_markup: kb([btn('✅ Haan', 'reboot!'), btn('✖️ Nahi', 'cancel')]) }) : deny()
    case 'reboot!': return owner ? reboot(chat) : deny()
    case 'main!': return owner ? doPairMain(chat, val) : deny()
    default: return undefined
  }
}

async function handleUpdateObj(u) {
  if (u.message) return onMessage(u.message)
  if (u.callback_query) return onCallback(u.callback_query)
}

// Disconnect alerts
async function monitor() {
  for (const [phone, p] of Object.entries(db.pairs)) {
    const s = statusOf(phone)
    const was = lastState.get(phone)
    if (s?.status === 'connected') lastState.set(phone, 'connected')
    else if (!s && was === 'connected') {
      forgetPair(phone)
      const text = `⚠️ <code>+${phone}</code> logout/disconnect ho gaya. 📲 Pair button se dobara jorein.`
      for (const to of new Set([String(p.chat), ...ownerIds()])) await tg.send(to, text).catch(() => {})
    }
  }
  for (const [k, v] of pending) if (Date.now() - v.at > PENDING_MS) pending.delete(k)
}

async function poll() {
  while (running) {
    try {
      const updates = await tg.call('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, { timeout: 65000 })
      for (const u of updates) {
        offset = u.update_id + 1
        // await nahi: ek user ki pairing baqi users ko block na kare
        Promise.resolve(handleUpdateObj(u)).catch((e) => console.log('[TELEGRAM] handler:', e.message))
      }
    } catch (e) {
      if (e.code === 401 || e.code === 404) { console.log('[TELEGRAM] ❌ TELEGRAM_BOT_TOKEN ghalat hai. Bot band.'); running = false; break }
      console.log('[TELEGRAM]', e.code === 409 ? 'Ye token kisi aur jagah bhi chal raha hai (409).' : e.message)
      await new Promise((r) => setTimeout(r, e.retryAfter ? e.retryAfter * 1000 : 5000))
    }
  }
}

function start() {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim()
  if (!token) { console.log('[TELEGRAM] Off (TELEGRAM_BOT_TOKEN set nahi hai).'); return false }
  if (running) return true
  running = true
  tg = createClient(token)
  if (!ownerIds().length) {
    claimCode = crypto.randomBytes(4).toString('hex').toUpperCase()
    console.log(`[TELEGRAM] Owner banne ke liye bot ko private mein Start dabayein, phir 🔑 Owner Claim button aur ye code bhejein: ${claimCode}`)
  }
  tg.call('setMyCommands', { commands: [{ command: 'start', description: 'Menu kholein' }] }).catch((e) => console.log('[TELEGRAM]', e.message))
  const t = setInterval(() => monitor().catch(() => {}), 30000)
  t.unref?.()
  // Telegram se rabta ho gaya = bot sahi start hua; update ka result bhejein
  const ready = () => tg.call('getMe').then(async () => {
    global.__abdulTgOk = true
    setTimeout(() => { patcher.confirm(); sendReport().catch((e) => console.log('[TELEGRAM]', e.message)) }, Number(process.env.UPDATE_CONFIRM_MS) || 45000).unref?.()
  }).catch(() => { if (running) setTimeout(ready, 10000).unref?.() })
  ready()
  poll()
  console.log('[TELEGRAM] ✅ Control bot chal raha hai.')
  return true
}

const stop = () => { running = false }

module.exports = { start, stop, forgetPair, _store: store, _monitor: monitor }
