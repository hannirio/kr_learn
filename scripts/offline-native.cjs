// Keep the remote app's WebView origin and local records intact. Build a separate
// install target from the same www/ and native sources with no server.url.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const out = path.resolve(root, 'build/offline-native');
const target = name => path.join(out, name);
const marker = target('.kr-generated');
if (fs.existsSync(out)) {
  assert(!fs.lstatSync(out).isSymbolicLink() && fs.readFileSync(marker,'utf8') === 'offline-native',
    'Refusing to replace an unrelated directory');
  fs.rmSync(out, { recursive: true });
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(marker, 'offline-native');
const config = require('../capacitor.config.json');
const id = config.appId + '.offline';
const title = config.appName + ' · 离线';
const server = { ...config.server };
delete server.url;
fs.writeFileSync(target('capacitor.config.json'), JSON.stringify({ ...config, appId:id, appName:title, server },null,2));
fs.copyFileSync(path.join(root, 'package.json'), target('package.json'));
fs.symlinkSync(path.join(root,'node_modules'), target('node_modules'), 'dir');
for (const name of ['www','android','ios']) {
  fs.cpSync(path.join(root,name), target(name), { recursive: true,
    filter: file => !['build','.gradle','.idea','DerivedData','xcuserdata','public','local.properties',
      'google-services.json','GoogleService-Info.plist','.DS_Store'].includes(path.basename(file)) &&
      !/\.(jks|keystore|p12|mobileprovision)$/.test(file) });
}
function replace(file, from, to) {
  const text = fs.readFileSync(target(file),'utf8');
  assert(text.includes(from), file);
  fs.writeFileSync(target(file),text.replaceAll(from,to));
}
replace('android/app/build.gradle', 'applicationId "' + config.appId + '"', 'applicationId "' + id + '"');
replace('android/app/src/main/res/values/strings.xml', config.appId, id);
replace('android/app/src/main/res/values/strings.xml', config.appName, title);
replace('ios/App/App.xcodeproj/project.pbxproj', 'PRODUCT_BUNDLE_IDENTIFIER = ' + config.appId + ';',
  'PRODUCT_BUNDLE_IDENTIFIER = ' + id + ';');
replace('ios/App/App/Info.plist', config.appName, title);
execFileSync(path.join(root,'node_modules/.bin/cap'), ['sync'], { cwd:out, stdio:'inherit' });
const files = fs.globSync('**/*', {cwd:target('www')}).filter(f => fs.statSync(target('www/' + f)).isFile());
for (const folder of ['android/app/src/main/assets', 'ios/App/App']) {
  const copy = JSON.parse(fs.readFileSync(target(folder+'/capacitor.config.json'),'utf8'));
  assert.equal(copy.appId,id);
  assert(!copy.server?.url);
  for (const file of files) {
    assert(fs.readFileSync(target('www/'+file)).equals(fs.readFileSync(target(folder+'/public/'+file))), file);
  }
}
console.log('Verified offline iOS and Android resources (' + files.length + ' files each) in ' + out);
