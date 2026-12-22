// Adapt the browser host's ordered field arrays to portable records.
function rt_wireResult(tuple) {
    return tuple[0] ? {ok:true,val:tuple[1]} : {ok:false,err:tuple[1]};
}
function rt_wireInt(text) { return rt_wireResult(ui.int(text)); }
function rt_wirePost(schema,record,path,action) {
    ui.post(schema,schema.map(([name])=>record["m_"+name]),path,action);
}
function rt_wireDecode(schema,model,text) {
    const result=rt_wireResult(ui.decode(schema,model,text));
    if (!result.ok) return result;
    const record={};
    schema.forEach(([name],i)=>{ record["m_"+name]=result.val[i]; });
    return {ok:true,val:record};
}
