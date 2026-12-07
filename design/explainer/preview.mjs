// Finite frame review, one browser and one in-process server, both closed.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const require=createRequire(path.resolve(here,'../../package.json'));
const {chromium}=require('playwright');
const root=path.resolve(here,'output/hyperframes');
const out=path.resolve(here,'output/preview');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml','.mp4':'video/mp4','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{
 const filename=path.resolve(root,'.'+decodeURIComponent(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));
 if(!filename.startsWith(root+path.sep)||!fs.existsSync(filename)){res.writeHead(404);res.end();return;}
 const size=fs.statSync(filename).size;const match=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');
 res.setHeader('Content-Type',mime[path.extname(filename)]||'application/octet-stream');res.setHeader('Accept-Ranges','bytes');
 if(match){const start=Number(match[1]),end=Math.min(match[2]?Number(match[2]):size-1,size-1);res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':end-start+1});fs.createReadStream(filename,{start,end}).pipe(res);}
 else{res.writeHead(200,{'Content-Length':size});fs.createReadStream(filename).pipe(res);}
});
let browser;
try{
 await new Promise(r=>server.listen(9015,'127.0.0.1',r));browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1920,height:1080}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:9015/',{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);
 const times=[4,12,23,34,48,58,64,69.8,78,91,103,116,16.6,16.7,28.56,28.66,41.06,41.16,55.63,55.73,70.46,70.56,84.06,84.16,99.3,99.4];
 for(const time of times){
 await page.evaluate(async time=>{window.__timelines.film.seek(time);await Promise.all([...document.querySelectorAll('video')].map(async v=>{const start=Number(v.dataset.start),duration=Number(v.dataset.duration);const active=time>=start&&time<start+duration;v.style.visibility=active?'visible':'hidden';if(active){const t=Math.min(time-start,v.duration-.05);if(Math.abs(v.currentTime-t)>.01){await new Promise((resolve,reject)=>{v.addEventListener('seeked',resolve,{once:true});v.addEventListener('error',reject,{once:true});v.currentTime=t;});}}}));},time);
 await page.screenshot({path:path.join(out,`frame-${time.toFixed(2)}.png`)});
 }
 fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify({times,errors,duration:await page.evaluate(()=>window.__timelines.film.duration())},null,2));if(errors.length)throw Error(errors.join(';'));
 console.log(`Captured ${times.length} frames`);
}finally{try{if(browser)await browser.close();}finally{await new Promise(r=>server.close(r));}}
