import pkg from '../package.json' with { type: 'json' }
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
const assets=(await readdir('dist/assets')).sort()
const files=['index.html','manifest.json','icon.svg','icon-192.png','icon-512.png',...assets.map(n=>'assets/'+n)]
const hash=createHash('sha256')
for (const f of files) hash.update(await readFile('dist/'+f))
const buildHash=hash.digest('hex').slice(0,16)
const sw=await readFile('public/sw-template.txt','utf8')
await writeFile('dist/sw.js',sw.replace('__APP_VERSION__',pkg.version).replace('__BUILD_HASH__',buildHash).replace('__ASSET_LIST__',JSON.stringify(['/',...files.map(f=>'/'+f)])))
await import('node:fs/promises').then(({unlink})=>unlink('dist/sw-template.txt'))
