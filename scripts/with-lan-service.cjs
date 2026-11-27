const { withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) => withAndroidManifest(config, (mod) => {
  const application = mod.modResults.manifest.application[0];
  application.$['android:usesCleartextTraffic'] = 'true';
  return mod;
});
