/** Public list labels only. Host-native title metadata wins. No hidden message content is used. */
export const brief=value=>typeof value==="string"?Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim()).slice(0,64).join(""):"";
export const tail=id=>String(id).replace(/^session[-_:]?/i,"").slice(-8)||String(id).slice(-8);
export function sessionLabel(agent,summary={}) {
  const s=agent?.session, end=s?.seq||0;
  let title=brief(summary.projections?.values?.title)||brief(summary.title),preview="",newest=Number(summary.updatedAt)||0;
  // Scan only two small slices when native title projections are unavailable. Unknown is not empty.
  if(s && !title && Number.isSafeInteger(end) && end>0)try{
    const head=s.snapshotEvents(0,Math.min(end,128)),from=Math.max(128,end-128);
    const rows=from<end?head.concat(s.snapshotEvents(from,end)):head;
    for(let i=rows.length-1;i>=0;i--){
      const e=rows[i];newest=Math.max(newest,Number(e.time)||0);
      if(!title&&e.type==="session/title")title=brief(e.data?.title);
      if(!preview&&e.type==="user/message" && e.data?.source?.kind==="user"){
        const v=e.data.content;
        preview=brief(typeof v==="string"?v:Array.isArray(v)?v.filter(x=>x?.type==="text").map(x=>x.text).join(" "):"")
          ||(Array.isArray(v)&&v.some(x=>x?.type==="image")?"图片消息":"");
      }
    }
  }catch{}
  const empty=summary.blank===true||(!summary.sessionId && s && end===0);
  // Native desktop provisional blanks always display a localized New Session
  // title; avoid exposing an internal ID or misreading an old title as history.
  return {label:empty?"新会话":title||preview||"未命名会话",updatedAt:newest||undefined};
}
