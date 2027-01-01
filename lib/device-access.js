const json=(value,status=200)=>({status,type:"application/json",body:Buffer.from(JSON.stringify(value))});
const pin=/^[0-9a-f]{64}$/;
const bad=()=>json({available:false,deviceMode:true,trusted:false,error:"会话授权已变化，请重新选择",message:"设备授权已变化，请重新连接"},409);
export function desktopDecisionAllowed(req,peer) {
  // Host webServer authenticates the request and supplies the actual Peer. Never
  // trust a browser-provided user, forwarded/cookie header or just the local address.
  return peer?.principal?.kind==="owner" && !peer.signal?.aborted &&
    ["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket?.remoteAddress) &&
    (!req.headers["sec-fetch-site"]||["same-origin","none"].includes(req.headers["sec-fetch-site"]));
}
export async function deviceChatRoute(input,{valid,trust,native,legacy}) {
  if(!valid()||!input||typeof input!=="object"||Array.isArray(input))return bad();
  if(!Object.hasOwn(input,"deviceProof")){
    // Old apps can still use an explicit old grant; never return devices, native directory, or a native grant.
    return legacy()?.remote(input)??json({available:false,message:"电脑尚未授权单个会话"});
  }
  const {deviceProof,...request}=input;
  if(typeof deviceProof!=="string"||!pin.test(deviceProof))return bad(); // must not fall through to legacy
  const engine=native();
  if(!engine?.supported)return json({available:false,deviceMode:true,trusted:false,message:"当前 DSH 未启用原生设备远控，未使用其他通道"});
  const device=trust.observe(deviceProof);
  if(!device)return bad();
  if(!device.trusted)return json({deviceMode:true,available:false,trusted:false,deviceFingerprint:device.fingerprint,message:"请在电脑插件里核对设备指纹并允许远控"},["ping","directory"].includes(request.op)?200:403);
  let reply;
  try{reply=await engine.remote(request,device.id);}catch{return json({error:"原生 DSH 未完成请求，请检查电脑状态；不会自动重试"},503)}
  // A late read or acknowledgement must not cross host replacement, pair rotation, or revocation.
  if(!valid()||native()!==engine||!trust.allowed(device.id))return bad();
  if(reply?.status===200&&reply.type==="application/json"){
    const payload=JSON.parse(reply.body);
    // Public display fingerprint, not the bearer credential or its full digest.
    return json({...payload,deviceFingerprint:device.fingerprint});
  }
  return reply;
}
