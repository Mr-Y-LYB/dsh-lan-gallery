import {encryptedServer,newKey} from "../lib/remote.js";
import {Agent,request} from "node:http";
import {once} from "node:events";
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
const agent=new Agent({keepAlive:true,maxSockets:1});
const server=encryptedServer(newKey(),()=>assert.fail("invalid request reached handler"));
server.listen(0,"127.0.0.1");
await once(server,"listening");
async function probe(){
  const req=request({hostname:"127.0.0.1",port:server.address().port,agent,method:"POST",path:"/v1"});
  req.end("invalid");
  const [res]=await once(req,"response");
  res.resume();
  await once(res,"end");
  assert.equal(res.statusCode,404);
  return req.reusedSocket;
}
try {
  assert.equal(await probe(),false);
  await delay(12100);
  assert.equal(await probe(),true);
  console.log("PASS loopback reused socket after 12s and rejected both malformed requests");
}finally{agent.destroy();server.close()}
