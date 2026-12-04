// cr: Abdul MD
// Haimiya ka .rch → yahan .haimirch (+ owner ke liye .haimiaddrch)
// Tareeqa: native (bot ka apna socket) → Kureza API → Cloud API | limit: free 3 / premium 5 per din
module.exports = require('../../lib/haimiya-bridge.js').bridge(require('../../lib/haimiya/plugins/tools/rch.js'), { category: 'channel', name: 'rch-haimiya' })
