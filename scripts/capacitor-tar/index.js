// Capacitor CLI 6 imports tar as a default export. tar 8 only exposes named exports.
module.exports = { ...require('tar-runtime') };
