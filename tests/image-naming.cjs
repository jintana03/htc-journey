const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function verify(relativePath) {
  let now = Date.parse('2026-12-31T16:59:59Z'); // 23:59:59 in Bangkok
  let blobId = 0;
  let copied;
  let exportedZip;
  const elements = new Map();
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  class Image {
    naturalWidth = 1800;
    naturalHeight = 1200;
    set src(value) { this.url = value; queueMicrotask(() => this.onload()); }
    get src() { return this.url; }
  }
  class Zip {
    constructor() { this.files = new Map(); exportedZip = this; }
    file(name, value) { this.files.set(name, value); }
    folder(name) { return {file: (file, value) => this.file(name + '/' + file, value)}; }
    async generateAsync() { return new Blob(['zip']); }
  }
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, {
        value: '', classList: {add(){}, remove(){}, toggle(){}},
        addEventListener(){}, querySelectorAll(){ return []; }
      });
      return elements.get(selector);
    },
    querySelectorAll() { return []; },
    addEventListener(){},
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        getContext: () => ({fillRect(){}, drawImage(){}}),
        toBlob(callback) {
          now += 1500; // each image finishes in another second, crossing month/year
          callback(new Blob(['image'], {type:'image/webp'}));
        }
      };
    }
  };
  const context = vm.createContext({
    Intl, Date: Clock, Image, Blob, JSZip: Zip, document, queueMicrotask,
    setTimeout: () => {},
    navigator: {clipboard: {writeText: async value => { copied = value; }}},
    URL: {createObjectURL: () => 'blob:' + (++blobId), revokeObjectURL(){}}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8'), context);
  vm.runInContext(`
    state.outputImages=[];
    docToHtml=async file=>file.text();
    htcParseSections=html=>{
      state.canonicalTemplate=html.includes('class="mb-5"')?html:'';
      return [{heading:'Article',body:['<p class="mb-0">Body</p>']}];
    };
    htcNormalizeBody=elements=>elements.join('');
    var saved=[];
    saveBlob=(blob,name)=>saved.push({blob,name});
  `, context);
  const evaluate = expression => vm.runInContext(expression, context);
  assert.equal(evaluate("localStamp('2026-12-31T17:00:00Z')"), '20270101-000000');
  assert.equal(evaluate("localStamp('2026-02-28T17:00:00Z')"), '20260301-000000');
  context.files = [{name:'article.txt', text:async()=>'Body'}, ...['1.jpg','2.jpg','3.jpg'].map(name=>({name}))];
  await evaluate('process(files)');
  const stamp = '20261231-235959';
  const expected = [0,1,2].map(index=>`${stamp}-${index}.webp`);
  assert.deepEqual(Array.from(evaluate('state.outputImages.map(image=>image.name)')), expected,
    relativePath + ': slow conversion must keep one batch timestamp across year rollover');
  assert.equal(evaluate('state.stamp'), stamp);
  assert.equal(evaluate('state.outputImages[0].width'), 1400);
  assert.equal(evaluate('state.outputImages[0].height'), 700);
  assert.equal(evaluate('state.outputImages[1].width'), 1000);
  const html = evaluate('state.fullHtml');
  const sources = [...html.matchAll(/src="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(sources, expected.map(name=>`/storage/newsroom/haadthip-journey/2026/12/${name}`));
  assert.equal(elements.get('#htmlOutput').value, html);
  assert.equal((elements.get('#previewArticle').innerHTML.match(/src="blob:/g)||[]).length, 3);
  await evaluate('copyHtml()');
  assert.equal(copied, html);
  await evaluate('downloadHtml()');
  assert.equal(await evaluate('saved.at(-1).blob').text(), html);
  await evaluate('downloadZip()');
  assert.equal(evaluate('saved.at(-1).name'), `htc-journey-${stamp}.zip`);
  assert.equal(exportedZip.files.get('htc-journey.html'), html);
  for (const name of expected) assert.ok(exportedZip.files.has('images/' + name));
  assert.equal(exportedZip.files.size, 4);

  now = Date.parse('2027-01-01T17:02:03Z'); // a new batch, Jan 2 in Bangkok
  context.files[0] = {name:'article.html', text:async()=>'<div class="mb-5"><img src="old-0.webp" /><img src="old-1.webp" /><img src="old-2.webp" /></div>'};
  await evaluate('process(files)');
  assert.equal(evaluate('state.stamp'), '20270102-000203');
  assert.deepEqual(Array.from(evaluate('state.outputImages.map(image=>image.name)')),
    [0,1,2].map(index=>`20270102-000203-${index}.webp`));
  const templateSources = [...evaluate('state.fullHtml').matchAll(/src="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(templateSources, [0,1,2].map(index=>`/storage/newsroom/haadthip-journey/2027/01/20270102-000203-${index}.webp`));
  await evaluate('downloadZip()');
  for (const src of templateSources) assert.ok(exportedZip.files.has('images/' + src.split('/').pop()));
  console.log(relativePath + ': shared Bangkok timestamp, year/month rollover, new batch, preview, copy, HTML and ZIP filenames passed');
}
(async()=>{await verify('app.js');await verify('dist/app.js');})().catch(error=>{console.error(error);process.exitCode=1;});