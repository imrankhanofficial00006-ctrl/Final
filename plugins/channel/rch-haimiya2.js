// cr: Abdul MD
// Haimiya ka .rch2 → yahan .haimirch2
// Tareeqa: api-faa → native → cloud
module.exports = require('../../lib/haimiya-bridge.js').bridge(require('../../lib/haimiya/plugins/tools/rch2.js'), { category: 'channel', name: 'rch-haimiya2' })
