#!/usr/bin/env bash
# The upstream tests that inspect the default home get a temporary, synthetic gallery.
set -eu
cd "$(dirname "$0")/../.."
home_dir=$(mktemp -d)
export HOME="$home_dir"
export USERPROFILE="$HOME"
export GALLERY_SAMPLE="$HOME/.dsh/qwen-studio/images/00000000000000000000000000000001/image.png"
export GALLERY_PYTHON=$(command -v python)
node --input-type=module <<'JS'
import {mkdirSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {randomBytes} from "node:crypto";
import {crc32,deflateSync} from "node:zlib";
const file=process.env.GALLERY_SAMPLE;
mkdirSync(dirname(file),{recursive:true});
function u32(n){const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
function chunk(k,data){
  const payload=Buffer.concat([Buffer.from(k),data]);
  return Buffer.concat([u32(data.length),payload,u32(crc32(payload))]);
}
const head=Buffer.concat([u32(1024),u32(1024),Buffer.from([8,2,0,0,0])]);
const rows=Array.from({length:1024},()=>Buffer.concat([Buffer.of(0),randomBytes(3072)]));
writeFileSync(file,Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",head),
  chunk("IDAT",deflateSync(Buffer.concat(rows))),chunk("IEND",Buffer.alloc(0))]));
writeFileSync(join(dirname(file),"job.json"),JSON.stringify({prompt:"synthetic",width:1024,height:1024,seed:0}));
JS
result=0
for suite in bridge delete delete-stress generated render smoke thumb tunnel; do
  echo "---- $suite"
  node "test/$suite.mjs" || result=1
done
exit "$result"
