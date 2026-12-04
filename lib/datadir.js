// cr: Abdul MD
// lib/datadir.js — Railway Volume persistence: database folders ko DATA_DIR par link karta hai,
// taake redeploy ke baad data (users, premium, telegram, APIs) delete na ho.
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const LINKS = ['database', 'lib/database', 'lib/ext/database', 'lib/ext/src/database', 'lib/haimiya/lib/database']

const lstat = (p) => { try { return fs.lstatSync(p) } catch { return null } }
const copyMissing = (from, to) => fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false })

function linkOne(rel, dataDir, root) {
  const src = path.join(root, rel)
  const seed = src + '.seed'
  const target = rel === 'database' ? path.join(dataDir, 'database') : path.join(dataDir, 'extra', rel)
  const st = lstat(src)
  if (!st && !lstat(seed)) return
  fs.mkdirSync(target, { recursive: true })
  if (st?.isSymbolicLink()) {
    if (path.resolve(path.dirname(src), fs.readlinkSync(src)) === target) return
    fs.unlinkSync(src)
  } else if (st) {
    copyMissing(src, target) // pehle copy, phir hatana — data kabhi zaya nahi hota
    try {
      if (lstat(seed)) fs.rmSync(src, { recursive: true, force: true })
      else fs.renameSync(src, seed)
    } catch {
      fs.rmSync(src, { recursive: true, force: true })
    }
  }
  if (lstat(seed)?.isDirectory()) copyMissing(seed, target)
  fs.symlinkSync(target, src, 'junction')
}

function setup(env = process.env, root = ROOT) {
  const raw = String(env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || '').trim()
  if (!raw) return null
  const dataDir = path.resolve(raw)
  if (dataDir === path.resolve(root)) return null
  env.DATA_DIR = dataDir
  for (const rel of LINKS) {
    try { linkOne(rel, dataDir, root) } catch (e) { console.log(`[DATADIR] ${rel}: ${e.message}`) }
  }
  console.log(`[DATADIR] Persistent data: ${dataDir}`)
  return dataDir
}

module.exports = { setup, LINKS }
